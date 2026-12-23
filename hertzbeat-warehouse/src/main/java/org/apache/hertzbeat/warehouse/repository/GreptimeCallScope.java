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

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Function;
import java.util.stream.Collectors;

/** Keeps historical span identifiers out of the wide parent, producer and peer joins. */
record GreptimeCallScope(String workspace, Long start, Long end, Set<String> outsideTraces, Long scanStart, Long scanEnd) {
    private static final int MAX_OUTSIDE_TRACES = 256;

    static GreptimeCallScope general(String workspace, Long start, Long end) {
        return new GreptimeCallScope(workspace, start, end, null, start, end);
    }

    static <T> T read(String workspace, long start, long end, Function<String, List<Map<String, Object>>> query,
                      Function<GreptimeCallScope, T> load) {
        if (workspace == null || workspace.isBlank()) {
            throw new IllegalArgumentException("Missing service map workspace");
        }
        var general = general(workspace, start, end);
        String discovery = general.discoverOutsideTraces();
        var scope = general.withHistory(query.apply(discovery));
        // New producers and backfilled parents of an existing trace can both widen the scan.
        for (int attempt = 0; attempt < 2 && scope.outsideTraces.size() <= MAX_OUTSIDE_TRACES; attempt++) {
            if (scope.outsideTraces.stream().anyMatch(id -> id.length() > 64)) {
                break;
            }
            T result = load.apply(scope);
            var current = general.withHistory(query.apply(discovery));
            if (scope.scanStart <= current.scanStart && scope.scanEnd >= current.scanEnd
                    && scope.outsideTraces.containsAll(current.outsideTraces)) {
                return result;
            }
            scope = current;
        }
        return load.apply(general);
    }

    private String discoverOutsideTraces() {
        String tenant = GreptimeServiceSpans.tenant(workspace);
        String window = GreptimeServiceSpans.inWindow("timestamp", start, end);
        String raw = "WITH RECURSIVE scoped AS (SELECT trace_id,span_id,parent_span_id,span_kind,span_links,timestamp,"
                + GreptimePeerCalls.literal(workspace) + " AS workspace FROM " + TRACE_TABLE_NAME
                + " WHERE " + tenant + " AND " + window + ")";
        // Bound the expensive JSON scan with just the timestamps and IDs of possible matches.
        // Empty bounds exclude all rows. A collision in another workspace can only widen the
        // bound. Both the reference set and every returned ID still require the exact tenant.
        String outside = "NOT (" + window + ") AND trace_id <> '' AND trace_id IN (SELECT trace_id FROM referenced)";
        return raw + GreptimeServiceSpans.messageRefs(GreptimeServiceSpans.inWindow("c.timestamp", start, end))
                + ", referenced AS (SELECT trace_id FROM scoped UNION ALL SELECT producer_trace FROM message_refs)"
                + ", candidates AS (SELECT timestamp FROM " + TRACE_TABLE_NAME + " WHERE " + outside + ")"
                + " SELECT trace_id AS outside_trace_id,CAST(MIN(timestamp) AS TIMESTAMP(3)) AS outside_first_ms,"
                + "CAST(MAX(timestamp) AS TIMESTAMP(3)) AS outside_last_ms FROM " + TRACE_TABLE_NAME
                + " WHERE " + tenant + " AND " + outside + " AND timestamp BETWEEN (SELECT MIN(timestamp) FROM candidates)"
                + " AND (SELECT MAX(timestamp) FROM candidates) GROUP BY trace_id LIMIT " + (MAX_OUTSIDE_TRACES + 1);
    }

    private GreptimeCallScope withHistory(List<Map<String, Object>> rows) {
        var ids = new TreeSet<String>();
        long lower = start;
        long upper = end;
        for (var row : rows) {
            if (!(row.get("outside_trace_id") instanceof String id) || id.isEmpty()
                    || !(row.get("outside_first_ms") instanceof Number first)
                    || !(row.get("outside_last_ms") instanceof Number last) || first.longValue() > last.longValue()) {
                throw new IllegalStateException("Invalid trace or time range in service map discovery");
            }
            ids.add(id);
            // Include the full boundary millisecond when the stored timestamps have nanosecond precision.
            lower = Math.min(lower, Math.subtractExact(first.longValue(), 1));
            upper = Math.max(upper, Math.addExact(last.longValue(), 1));
        }
        return new GreptimeCallScope(workspace, start, end, ids, lower, upper);
    }

    String spans() {
        return spans(List.of());
    }

    String spans(Collection<String> measuredServices) {
        if (outsideTraces == null) {
            return GreptimeServiceSpans.scope(workspace, start, end, measuredServices);
        }
        String window = GreptimeServiceSpans.inWindow("timestamp", start, end);
        String range = outsideTraces.isEmpty() ? window : GreptimeServiceSpans.inWindow("timestamp", scanStart, scanEnd)
                + " AND (" + window + " OR trace_id IN ("
                + outsideTraces.stream().map(GreptimePeerCalls::literal).collect(Collectors.joining(",")) + "))";
        return "WITH RECURSIVE scoped AS " + GreptimeServiceSpans.observations(workspace, range);
    }

    String reported() {
        return GreptimeServiceSpans.reported(workspace, start, end, outsideTraces != null);
    }
}
