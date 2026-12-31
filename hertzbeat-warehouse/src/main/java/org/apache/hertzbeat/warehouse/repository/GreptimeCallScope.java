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
        var scope = general.discoverOutsideTraces(query);
        // New producers and backfilled parents of an existing trace can both widen the scan.
        for (int attempt = 0; attempt < 2 && scope.outsideTraces.size() <= MAX_OUTSIDE_TRACES; attempt++) {
            if (scope.outsideTraces.stream().anyMatch(id -> id.length() > 64)) {
                break;
            }
            T result = load.apply(scope);
            var current = general.discoverOutsideTraces(query);
            if (scope.scanStart <= current.scanStart && scope.scanEnd >= current.scanEnd
                    && scope.outsideTraces.containsAll(current.outsideTraces)) {
                return result;
            }
            scope = current;
        }
        return load.apply(general);
    }

    GreptimeCallScope discoverOutsideTraces(Function<String, List<Map<String, Object>>> query) {
        // A candidate can be in another workspace. Only use its time range to bound the
        // workspace-qualified read, never to select an ID or attribute a call.
        String probe = historyQuery("CAST(MIN(h.timestamp) AS TIMESTAMP(3)) AS history_first_ms,"
                + "CAST(MAX(h.timestamp) AS TIMESTAMP(3)) AS history_last_ms", "");
        var bounds = query.apply(probe + " HAVING COUNT(*) > 0");
        if (bounds.isEmpty()) {
            return withHistory(List.of());
        }
        if (bounds.size() != 1 || !(bounds.getFirst().get("history_first_ms") instanceof Number first)
                || !(bounds.getFirst().get("history_last_ms") instanceof Number last) || first.longValue() > last.longValue()) {
            throw new IllegalStateException("Invalid service map history bounds");
        }
        // Casting the native timestamps to milliseconds can lose a fraction at either edge.
        String range = GreptimeServiceSpans.inWindow("timestamp", Math.subtractExact(first.longValue(), 1),
                Math.addExact(last.longValue(), 1));
        String verified = historyQuery("h.trace_id AS outside_trace_id,CAST(MIN(h.timestamp) AS TIMESTAMP(3)) AS outside_first_ms,"
                + "CAST(MAX(h.timestamp) AS TIMESTAMP(3)) AS outside_last_ms", GreptimeServiceSpans.tenant(workspace) + " AND " + range + " AND ");
        return withHistory(query.apply(verified + " GROUP BY h.trace_id LIMIT " + (MAX_OUTSIDE_TRACES + 1)));
    }

    private String historyQuery(String projection, String filter) {
        String window = GreptimeServiceSpans.inWindow("timestamp", start, end);
        String raw = "WITH RECURSIVE scoped AS (SELECT trace_id,span_id,parent_span_id,span_kind,span_links,timestamp,"
                + GreptimePeerCalls.literal(workspace) + " AS workspace FROM " + TRACE_TABLE_NAME
                + " WHERE " + GreptimeServiceSpans.tenant(workspace) + " AND " + window + ")";
        // Greptime builds the hash table on the left when cardinality estimates are absent.
        // Keep only window references there. IN (SELECT ...) builds on the whole history,
        // and repeating a candidate CTE in scalar MIN/MAX subqueries duplicates that build.
        return raw + GreptimeServiceSpans.messageRefs(GreptimeServiceSpans.inWindow("c.timestamp", start, end))
                + ", referenced AS (SELECT trace_id FROM scoped UNION ALL SELECT producer_trace FROM message_refs)"
                + " SELECT " + projection + " FROM (SELECT DISTINCT trace_id FROM referenced WHERE trace_id <> '') r"
                + " RIGHT SEMI JOIN (SELECT trace_id,timestamp FROM " + TRACE_TABLE_NAME + " WHERE " + filter
                + "NOT (" + window + ") AND trace_id <> '') h ON r.trace_id = h.trace_id";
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
        return "WITH RECURSIVE scoped AS " + GreptimeServiceSpans.mapObservations(workspace, scanRange());
    }

    private String scanRange() {
        String window = GreptimeServiceSpans.inWindow("timestamp", start, end);
        return outsideTraces == null || outsideTraces.isEmpty() ? window : GreptimeServiceSpans.inWindow("timestamp", scanStart, scanEnd)
                + " AND (" + window + " OR trace_id IN ("
                + outsideTraces.stream().map(GreptimePeerCalls::literal).collect(Collectors.joining(",")) + "))";
    }

    void checkExpandedBudget(Function<String, List<Map<String, Object>>> query) {
        if ((outsideTraces != null && outsideTraces.isEmpty()) || (start == null && end == null)) {
            return; // The original admission probe already covered this input.
        }
        // For a complete fallback the IDs cannot be inlined. Count referenced parents and
        // linked producers outside the window once, alongside the physical window rows.
        String history = outsideTraces == null ? historyQuery("1 AS over_budget", "") : null;
        GreptimeMapWindow.checkInputBudget(query, scanRange(), history);
    }

    String reported() {
        return GreptimeServiceSpans.reported(workspace, start, end, outsideTraces != null);
    }
}
