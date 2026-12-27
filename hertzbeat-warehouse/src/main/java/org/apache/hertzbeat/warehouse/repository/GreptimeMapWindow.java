/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

package org.apache.hertzbeat.warehouse.repository;

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.TRACE_TABLE_NAME;

import java.util.List;
import java.util.Map;
import java.util.function.Function;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeNativeTraces;

/** Bounded input and ownership checks for Greptime's database-wide computed relationships. */
record GreptimeMapWindow(String workspace, long start, long end) {
    private static final long MINUTE = 60_000L;
    // A bound on input to joins, not a LIMIT on the result. Never consume the first N rows as a graph.
    private static final int MAX_INPUT_ROWS = 250_000;
    private static final String DECLARED_RELATIONSHIPS_SQL = "SELECT table_name FROM information_schema.tables "
            + "WHERE table_schema = 'greptime_private' AND table_name = 'semantic_relationships_declared' LIMIT 1";
    private static final String TABLE_SQL = "SELECT table_name,table_schema,current_schema() AS active_schema,"
            + "json_get_string(parse_json(semantic_options),'$[\"entity.service.id\"]') AS service_id"
            + " FROM information_schema.table_semantics WHERE signal_type='trace'";

    GreptimeMapWindow {
        if (workspace == null || workspace.isBlank() || start < 0 || end <= start
                || end - start > GreptimeServiceObservationRepository.MAX_WINDOW_MILLIS) {
            throw new IllegalArgumentException("Invalid service overview");
        }
        var route = TelemetrySourceContext.capture();
        if (route != null && route.workspaceId() != null && !workspace.equals(route.workspaceId())) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    long firstBucket() {
        return start % MINUTE == 0 ? start : Math.addExact(start - start % MINUTE, MINUTE);
    }

    long afterBuckets() {
        long exclusive = Math.addExact(end, 1);
        return exclusive - exclusive % MINUTE;
    }

    String window() {
        return GreptimeServiceSpans.inWindow("timestamp", start, end);
    }

    boolean singleTraceSource(Function<String, List<Map<String, Object>>> query) {
        return singleTraceSource(query, false);
    }

    private boolean singleTraceSource(Function<String, List<Map<String, Object>>> query, boolean allRelationships) {
        // The optional entity overlay includes co-declarations and user-declared edges. Neither
        // can be scoped by endpoint name, even if both endpoints occur in the local catalogue.
        String others = allRelationships ? " OR (entity_declarations IS NOT NULL AND entity_declarations <> '[]')" : "";
        var tables = query.apply(TABLE_SQL + others + " LIMIT 2");
        if (tables.size() != 1) {
            return false;
        }
        var table = tables.getFirst();
        return TRACE_TABLE_NAME.equals(table.get("table_name")) && "service_name".equals(table.get("service_id"))
                && table.get("table_schema") instanceof String schema && schema.equals(table.get("active_schema"));
    }

    // The optional overlay has no per-span evidence to validate individual edges. Require the
    // whole input, including every possible child kind and entity declaration, to be local.
    long ownedRelationshipRows(Function<String, List<Map<String, Object>>> query) {
        // GreptimeDB unions hand-declared edges even when the TTL-only physical table is
        // absent from table_semantics. Check its existence before and after each overlay read.
        if (!singleTraceSource(query, true) || !query.apply(DECLARED_RELATIONSHIPS_SQL).isEmpty()) {
            return -1;
        }
        String sql = "SELECT COUNT(*) AS scan_count,COUNT(CASE WHEN local_span THEN 1 END) AS owned_count FROM ("
                + "SELECT " + GreptimeServiceSpans.tenant(workspace) + " AS local_span FROM " + TRACE_TABLE_NAME
                + " WHERE timestamp >= to_timestamp_millis(" + (firstBucket() - 5 * MINUTE) + ")"
                + " AND timestamp < to_timestamp_millis(" + Math.addExact(afterBuckets(), 60 * MINUTE) + ")"
                + " LIMIT " + (MAX_INPUT_ROWS + 1) + ") inputs";
        var row = bounded(query.apply(sql));
        long scanned = number(row, "scan_count");
        return scanned == number(row, "owned_count") ? scanned : -1;
    }

    void checkBudget(Function<String, List<Map<String, Object>>> query) {
        checkBudget(query, start, end);
    }

    static void checkBudget(Function<String, List<Map<String, Object>>> query, Long start, Long end) {
        checkInputBudget(query, GreptimeServiceSpans.inWindow("timestamp", start, end), null);
    }

    static void checkInputBudget(Function<String, List<Map<String, Object>>> query, String range, String historicalRows) {
        String rows = "SELECT 1 AS over_budget FROM " + TRACE_TABLE_NAME + " WHERE " + range;
        if (historicalRows != null) {
            rows = historicalRows + " UNION ALL " + rows;
        }
        if (!query.apply(rows + " LIMIT 1 OFFSET " + MAX_INPUT_ROWS).isEmpty()) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    /** A unique trace/span ID needs neither conflict resolution nor a sort of its JSON documents. */
    long uniqueNodes(Function<String, List<Map<String, Object>>> query, boolean verify) {
        String count = verify ? "" : ",COUNT(local_id) AS local_count,COUNT(DISTINCT local_id) AS unique_count";
        String id = verify ? "1" : "CASE WHEN " + GreptimeServiceSpans.tenant(workspace)
                + " THEN concat(trace_id,span_id) END AS local_id";
        var row = bounded(query.apply("SELECT COUNT(*) AS scan_count" + count + " FROM (SELECT " + id + " FROM "
                + TRACE_TABLE_NAME + " WHERE " + window() + " LIMIT " + (MAX_INPUT_ROWS + 1) + ") inputs"));
        long scanned = number(row, "scan_count");
        return verify || number(row, "local_count") == number(row, "unique_count") ? scanned : -1;
    }

    /**
     * Greptime pairs every trace table before grouping by service name. Prove ownership across
     * the entire client interval and the server lookaround (-5 minutes, +1 hour). The source is
     * append-only. Check ownership and cardinality again after reading the scoped evidence.
     */
    long eligibleCalls(Function<String, List<Map<String, Object>>> query, boolean hideInternal, boolean verify) {
        String tenant = GreptimeServiceSpans.tenant(workspace);
        String local = tenant + " AND " + window();
        String internal = hideInternal ? " AND lower(COALESCE(service_name,'')) NOT IN ('hertzbeat','apache-hertzbeat')" : "";
        String complex = "span_kind IN ('PRODUCER','SPAN_KIND_PRODUCER','CONSUMER','SPAN_KIND_CONSUMER') OR "
                + GreptimeNativeTraces.integrationCandidate();
        String check = verify ? "" : "COUNT(DISTINCT local_id) AS unique_count,"
                + "COUNT(CASE WHEN local_id IS NOT NULL AND special THEN 1 END) AS complex_count,";
        String id = verify ? "1" : "concat(trace_id,span_id)";
        String sql = "SELECT COUNT(*) AS scan_count,COUNT(local_id) AS scoped_count," + check
                + "COUNT(CASE WHEN foreign_span THEN 1 END) AS foreign_count FROM ("
                + "SELECT CASE WHEN " + local + " THEN " + id + " END AS local_id,"
                + (verify ? "" : "(" + complex + ") AS special,")
                + "(NOT COALESCE(" + tenant + ",false)" + internal + ") AS foreign_span FROM " + TRACE_TABLE_NAME
                + " WHERE timestamp >= to_timestamp_millis(" + (firstBucket() - 5 * MINUTE) + ")"
                + " AND timestamp < to_timestamp_millis(" + Math.addExact(afterBuckets(), 60 * MINUTE) + ")"
                + " AND (span_kind='SPAN_KIND_SERVER' OR " + window() + ")"
                + " LIMIT " + (MAX_INPUT_ROWS + 1) + ") inputs";
        var row = bounded(query.apply(sql));
        long count = number(row, "scoped_count");
        if (number(row, "foreign_count") != 0
                || !verify && (number(row, "unique_count") != count || number(row, "complex_count") != 0)) {
            return -1;
        }
        return count;
    }

    private static Map<String, Object> bounded(List<Map<String, Object>> rows) {
        if (rows.size() != 1 || number(rows.getFirst(), "scan_count") > MAX_INPUT_ROWS) {
            throw new TelemetryStorageUnavailableException();
        }
        return rows.getFirst();
    }

    static long number(Map<String, Object> row, String field) {
        if (!(row.get(field) instanceof Number n) || !Double.isFinite(n.doubleValue())
                || n.longValue() < 0 || n.doubleValue() != n.longValue()) {
            throw new TelemetryStorageUnavailableException();
        }
        return n.longValue();
    }
}
