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

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.db.GreptimeDbVersion;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;

/** Column aliases consumed by the existing log queries, scoped to the native OTLP resource. */
public final class GreptimeNativeLogs {
    public static final String WORKSPACE = "json_get_string(resource_attributes, '$[\"hertzbeat.workspace_id\"]')";
    public static final String SOURCE = "(SELECT *, " + WORKSPACE + " AS hertzbeat_workspace_id, "
            + "json_get_string(resource_attributes, '$[\"hertzbeat.entity_id\"]') AS hertzbeat_entity_id, "
            + "json_get_string(log_attributes, '$[\"log.record.uid\"]') AS log_record_uid, "
            + "json_get_string(log_attributes, '$[\"hertzbeat.event_id\"]') AS hertzbeat_event_id, "
            + "json_get_string(log_attributes, '$[\"hertzbeat.ingest_id\"]') AS hertzbeat_ingest_id "
            + "FROM " + WarehouseConstants.LOG_TABLE_NAME + ")";

    private static final String INGEST_FIELD = "\"hertzbeat[.]ingest_id\":\"(?:[^\"\\\\]|\\\\.)*\"";
    // Rows with the same timestamp and UID still represent individual deliveries in Explore.
    static final String DELIVERY_TIES = ", observed_timestamp, hertzbeat_ingest_id, body, log_attributes, resource_attributes,"
            + " service_name, scope_name, scope_version, scope_attributes, scope_schema_url, resource_schema_url,"
            + " trace_id, span_id, trace_flags, severity_number, severity_text, event_name";
    private static final String ENVELOPE = "timestamp,trace_id,span_id,trace_flags,severity_text,severity_number,"
            + "service_name,scope_name,scope_version,scope_attributes,scope_schema_url,resource_attributes,resource_schema_url,event_name";
    private static final String LOG_COLUMNS = ENVELOPE + ",body,observed_timestamp,log_attributes,hertzbeat_workspace_id,hertzbeat_entity_id,"
            + "log_record_uid,hertzbeat_event_id,hertzbeat_ingest_id";

    private GreptimeNativeLogs() {
    }

    /**
     * Selects logical native records within a trusted SQL predicate on SOURCE s. Every stored field except the top-level
     * per-delivery ingest ID participates in equality. Missing record UIDs retain their physical multiplicity.
     */
    public static String acceptedRows(String predicate) {
        return rankedRows(predicate, false);
    }

    /** One actual delivery per byte-distinct source representation of the selected workspace/UID. */
    public static String sourceVariants(String predicate) {
        return rankedRows(predicate, true);
    }

    private static String rankedRows(String predicate, boolean sourceVariants) {
        String partition = ENVELOPE + ",body,log_record_uid,COALESCE(v.payload,r.doc)"
                + (sourceVariants ? "" : ",observed_timestamp");
        String evidence = sourceVariants ? ",MAX(observed_timestamp) OVER (PARTITION BY " + partition + ") AS last_observed,"
                + "DENSE_RANK() OVER (ORDER BY " + ENVELOPE + ") AS envelope_rank" : "";
        String output = LOG_COLUMNS + (sourceVariants ? ",CAST(last_observed AS BIGINT) AS last_observed_ns,envelope_rank" : "");
        // greptime_log_v1 stores JSONB. Work with its canonical JSON only for colliding UIDs. A root string
        // property can also occur inside a nested object: the JSON path verifies which removal actually removed it.
        return """
                WITH log_deliveries AS (
                    SELECT s.*,COUNT(*) OVER (PARTITION BY hertzbeat_workspace_id,log_record_uid,timestamp) AS copies FROM %s s WHERE %s
                ), log_documents AS (
                    SELECT *,CASE WHEN copies>1 AND NULLIF(trim(log_record_uid),'') IS NOT NULL THEN json_to_string(log_attributes) END AS doc
                    FROM log_deliveries
                ), log_markers AS (
                    SELECT DISTINCT doc FROM log_documents WHERE doc IS NOT NULL AND hertzbeat_ingest_id IS NOT NULL
                ), log_occurrences AS (
                    SELECT doc,unnest(range(1,regexp_count(doc,'%s')+1)) AS occurrence FROM log_markers
                ), log_offsets AS (
                    SELECT doc,regexp_instr(doc,'%s',1,occurrence) AS pos FROM log_occurrences
                ), log_parts AS (
                    SELECT doc,left(doc,pos-1) AS prefix,regexp_replace(substr(doc,pos),'^%s','') AS suffix FROM log_offsets
                ), log_payloads AS (
                    SELECT doc,CASE WHEN left(suffix,1)=',' THEN prefix || substr(suffix,2)
                        WHEN right(prefix,1)=',' THEN left(prefix,length(prefix)-1) || suffix ELSE prefix || suffix END AS payload FROM log_parts
                ), log_verified AS (
                    SELECT doc,payload FROM log_payloads WHERE NOT json_path_exists(parse_json(payload),'$["hertzbeat.ingest_id"]')
                ), log_copies AS (
                    SELECT r.*,ROW_NUMBER() OVER (PARTITION BY %s
                        ORDER BY observed_timestamp NULLS FIRST,hertzbeat_ingest_id NULLS FIRST) AS copy_no%s
                    FROM log_documents r LEFT JOIN log_verified v ON r.doc=v.doc
                )
                SELECT %s FROM log_copies WHERE copy_no=1 OR NULLIF(trim(log_record_uid),'') IS NULL
                """.formatted(SOURCE, predicate, INGEST_FIELD, INGEST_FIELD, INGEST_FIELD, partition, evidence, output);
    }

    /** Empty databases acquire the native log table on their first real OTLP write. */
    public static List<Map<String, Object>> validateStorage(GreptimeSqlQueryExecutor executor) {
        var tables = executor.discoverTables();
        var version = executor.executeStrict(GreptimeDbVersion.QUERY);
        if (version.size() != 1 || !(version.getFirst().get("server_version") instanceof String value)
                || !GreptimeDbVersion.supported(value)) {
            throw new IllegalStateException("GreptimeDB 1.3.1 or later is required for native signals");
        }
        if (tables.stream().anyMatch(row -> row.containsValue(WarehouseConstants.LOG_TABLE_NAME))) {
            String table = WarehouseConstants.LOG_TABLE_NAME;
            var ddl = executor.executeStrict("SHOW CREATE TABLE " + table);
            if (ddl.size() != 1 || !(ddl.getFirst().get("Create Table") instanceof String create)
                    || !create.contains("table_data_model = 'greptime_log_v1'")) {
                throw new IllegalStateException("Expected greptime_log_v1 native table " + table);
            }
            executor.executeStrict("SELECT " + GreptimeDbDataStorage.NATIVE_LOG_SELECT_COLUMNS + " FROM " + SOURCE + " LIMIT 0");
        }
        return tables;
    }

    /** Before the first OTLP record creates the table, aggregates still need their normal empty-input semantics. */
    public static String beforeFirstRecord(String query) {
        return "WITH " + WarehouseConstants.LOG_TABLE_NAME + " AS (SELECT CAST(NULL AS TIMESTAMP(9)) AS timestamp, "
                + "CAST(NULL AS STRING) AS trace_id, CAST(NULL AS STRING) AS span_id, CAST(NULL AS INT) AS severity_number, "
                + "CAST(NULL AS STRING) AS severity_text, CAST(NULL AS STRING) AS body, CAST(NULL AS STRING) AS service_name, "
                + "CAST(NULL AS TIMESTAMP(9)) AS observed_timestamp, CAST(NULL AS STRING) AS event_name, CAST(NULL AS INT) AS trace_flags, "
                + "CAST(NULL AS STRING) AS scope_name, CAST(NULL AS STRING) AS scope_version, CAST(NULL AS STRING) AS scope_schema_url, "
                + "CAST(NULL AS STRING) AS resource_schema_url, parse_json('{}') AS scope_attributes, "
                + "parse_json('{}') AS log_attributes, parse_json('{}') AS resource_attributes WHERE FALSE) "
                + "SELECT * FROM (" + query + ") AS initial_logs";
    }
}
