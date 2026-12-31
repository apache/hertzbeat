/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.warehouse.store.history.tsdb.greptime;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.time.format.ResolverStyle;
import java.time.temporal.ChronoField;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.StringJoiner;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.springframework.core.io.ClassPathResource;

/** Native Trace V2 storage and JSON2 dimension expressions. */
public final class GreptimeNativeTraces {
    public static final String MODEL = "greptime_trace_v2";
    private static final String TABLE = WarehouseConstants.TRACE_TABLE_NAME;
    private static final String STABLE_COLUMNS = "timestamp,timestamp_end,duration_nano,parent_span_id,trace_id,span_id,span_kind,"
            + "span_name,span_status_code,span_status_message,trace_state,scope_name,scope_version,service_name,"
            + "scope_attributes,resource_attributes,span_events,span_links";
    private static final String NATIVE_COLUMNS = STABLE_COLUMNS + ",span_attributes";

    /**
     * Resolves re-deliveries before policy-dependent predicates. The caller supplies only immutable scope
     * (workspace, trace/span IDs, event time). Distinct input hashes and conflicting historical payloads survive.
     */
    public static String acceptedRows(String immutablePredicate) {
        return acceptedRows(TABLE, immutablePredicate);
    }

    /** Probe historical rows with a set of referenced traces, without hashing the history itself. */
    public static String acceptedTraceRows(String traceSelection, String immutablePredicate) {
        String source = "(SELECT DISTINCT trace_id FROM (" + traceSelection + ") selected) refs"
                + " RIGHT SEMI JOIN " + TABLE + " history ON refs.trace_id=history.trace_id";
        return acceptedRows(source, immutablePredicate);
    }

    private static String acceptedRows(String source, String immutablePredicate) {
        String hash = span(WarehouseConstants.APM_INTEGRATION_INPUT_HASH);
        String observed = span(WarehouseConstants.APM_INTEGRATION_OBSERVED_AT);
        String revision = span("hertzbeat.normalization.revision");
        // Independent managers can observe the same input at the same instant.
        String ranked = "SELECT *,ROW_NUMBER() OVER (PARTITION BY " + resource(null, "hertzbeat.workspace_id")
                + ",trace_id,span_id," + hash + " ORDER BY TRY_CAST(" + observed + " AS BIGINT) ASC NULLS LAST,"
                + "TRY_CAST(" + revision + " AS BIGINT) ASC NULLS LAST,service_name,"
                + "json_get(resource_attributes,'$'),json_get(span_attributes,'$')) AS arrival"
                + " FROM " + source + " WHERE " + immutablePredicate;
        String accepted = "SELECT DISTINCT " + NATIVE_COLUMNS + "," + hash + " AS sdk_hash,"
                + "COALESCE(" + span(WarehouseConstants.APM_INTEGRATION_ORIGINAL) + "," + span("service.name") + ") AS reported_alias"
                + " FROM (" + ranked + ") ranked WHERE arrival=1 OR " + hash + " IS NULL";
        String sdkAttributes = "CASE WHEN " + legacyCandidate() + " THEN ";
        String attributes = "SELECT *,"
                + sdkAttributes + "json_object_keys(CAST(json_get(span_attributes,'$') AS BYTEA)) END AS attribute_keys,"
                + sdkAttributes + "CAST(json_get(span_attributes,'$.*') AS ARRAY<BYTEA>) END AS attribute_values"
                + " FROM (" + accepted + ") accepted";
        String compared = "SELECT *," + legacyBusinessAttributes() + " AS business_attributes FROM (" + attributes + ") attributes";
        // Only bridge a single historical payload to a single matching stamped input. Ambiguity remains visible.
        return "SELECT " + NATIVE_COLUMNS + " FROM (SELECT *,COUNT(*) OVER compatible AS versions,"
                + "COUNT(sdk_hash) OVER compatible AS stamped FROM (" + compared + ") compared WINDOW compatible AS (PARTITION BY "
                + STABLE_COLUMNS + ",reported_alias,business_attributes)) checked"
                + " WHERE sdk_hash IS NULL OR business_attributes IS NULL OR versions<>2 OR stamped<>1";
    }

    /** Only stamped inputs and their possible legacy counterparts participate in integration resolution. */
    public static String integrationCandidate() {
        return "(" + span(WarehouseConstants.APM_INTEGRATION_INPUT_HASH) + " IS NOT NULL OR (" + legacyCandidate() + "))";
    }

    private static String legacyCandidate() {
        return span("_dd.base_service") + " IS NOT NULL AND " + span("_dd.svc_src") + " IS NOT NULL";
    }

    /** Legacy installation-wide reads only rank trace IDs with stamped SDK inputs. */
    public static String allRows() {
        String sdkTraces = "SELECT DISTINCT trace_id FROM " + TABLE + " WHERE trace_id IS NOT NULL AND "
                + span(WarehouseConstants.APM_INTEGRATION_INPUT_HASH) + " IS NOT NULL";
        return "SELECT DISTINCT " + NATIVE_COLUMNS + " FROM " + TABLE + " WHERE trace_id IS NULL OR trace_id NOT IN ("
                + sdkTraces + ") UNION ALL " + acceptedRows("trace_id IN (" + sdkTraces + ")");
    }

    private static String legacyBusinessAttributes() {
        // JSONB keys and $.* values follow the same canonical object order. Keep each complete typed value with its key.
        var keys = new StringJoiner(",", "[", "]");
        var values = new StringJoiner(",", "[", "]");
        for (String key : List.of("service.name", "hertzbeat.normalization.revision", WarehouseConstants.APM_INTEGRATION_ORIGINAL,
                WarehouseConstants.APM_INTEGRATION_INPUT_HASH, WarehouseConstants.APM_INTEGRATION_OBSERVED_AT)) {
            String value = "attribute_values[CAST(array_position(attribute_keys,'" + key + "') AS BIGINT)]";
            keys.add("CASE WHEN json_is_string(" + value + ") THEN '" + key + "' END");
            values.add(value);
        }
        return "CASE WHEN array_length(attribute_keys)>1 AND array_length(attribute_keys)=array_length(attribute_values)"
                + " THEN array_except(arrays_zip(attribute_keys,attribute_values),arrays_zip(" + keys + "," + values + ")) END";
    }

    private static final DateTimeFormatter EVENT_TIME = new DateTimeFormatterBuilder()
            .appendPattern("uuuu-MM-dd HH:mm:ss")
            .optionalStart().appendFraction(ChronoField.NANO_OF_SECOND, 1, 9, true).optionalEnd()
            .appendOffset("+HHMM", "+0000")
            .toFormatter(Locale.ROOT).withResolverStyle(ResolverStyle.STRICT);

    public static long eventTimeNanos(String timestamp) {
        var instant = OffsetDateTime.parse(timestamp, EVENT_TIME).toInstant();
        return Math.addExact(Math.multiplyExact(instant.getEpochSecond(), 1_000_000_000L), instant.getNano());
    }

    private GreptimeNativeTraces() { }

    public static void initialize(GreptimeSqlQueryExecutor executor, List<Map<String, Object>> tables) throws IOException {
        if (tables.stream().noneMatch(row -> row.containsValue(TABLE))) {
            // The RED flow needs its source before the first span arrives.
            String ddl = new ClassPathResource("greptime/tables/hertzbeat_otlp_traces.sql").getContentAsString(StandardCharsets.UTF_8);
            executor.executeMutationStrict(ddl.strip());
        }
        var schema = executor.executeStrict("SHOW CREATE TABLE " + TABLE);
        if (schema.size() != 1 || !(schema.getFirst().get("Create Table") instanceof String ddl)
                || !ddl.contains("table_data_model = '" + MODEL + "'")) {
            throw new IllegalStateException("Expected native Greptime Trace V2 table " + TABLE);
        }
        executor.executeStrict("SELECT span_events, span_links, " + resource(null, "hertzbeat.workspace_id")
                + ", " + span("http.route") + " FROM " + TABLE + " LIMIT 0");
    }

    public static String resource(String alias, String key) {
        return attribute((alias == null ? "" : alias + ".") + "resource_attributes", key);
    }

    public static String span(String key) {
        return attribute("span_attributes", key);
    }

    private static String attribute(String column, String key) {
        if (!key.matches("[\\p{L}\\p{N}_.:-]+")) throw new IllegalArgumentException("Invalid trace attribute name");
        return "json_get_string(" + column + ", '$[\"" + key + "\"]')";
    }
}
