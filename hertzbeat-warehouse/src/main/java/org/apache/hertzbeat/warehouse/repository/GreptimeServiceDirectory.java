/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.warehouse.repository;

import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Row;

/** Exact directory counts and ordering across all native signal identities in a workspace. */
public final class GreptimeServiceDirectory {
    private static final Set<String> METRICS = Set.of("name", "errorCount", "requestCount", "errorRate", "latencyP95Ms");

    private GreptimeServiceDirectory() {
    }

    /** All interpolated ordering and signal identifiers are validated at construction. */
    public record Query(String sort, String order, String group, String signal, int page, int size) {
        public Query {
            if (sort == null || !METRICS.contains(sort) || !("asc".equals(order) || "desc".equals(order))
                    || group != null && !Set.of("team", "application").contains(group)
                    || signal != null && !Set.of("traces", "logs", "metrics").contains(signal)
                    || page < 0 || !Set.of(10, 20, 50).contains(size)) {
                throw new IllegalArgumentException("Invalid service directory query");
            }
        }

        private String ordering() {
            String prefix = (signal == null ? "" : signal + " DESC,") + (group == null ? "" : group + " ASC NULLS LAST,");
            String direction = "asc".equals(order) ? " ASC" : " DESC";
            if ("name".equals(sort) && "desc".equals(order)) {
                return prefix + "name DESC,ns DESC NULLS LAST,env DESC NULLS LAST";
            }
            String identity = "name ASC,ns ASC NULLS FIRST,env ASC NULLS FIRST";
            if ("name".equals(sort)) {
                return prefix + identity;
            }
            String metric = switch (sort) {
                case "errorCount" -> "errors";
                case "requestCount" -> "requests";
                case "errorRate" -> "CAST(errors AS DOUBLE)/NULLIF(requests,0)";
                case "latencyP95Ms" -> "p95_ms";
                default -> throw new IllegalStateException("Unknown directory sort");
            };
            return prefix + "CASE WHEN requests>0 THEN " + metric + " END" + direction + " NULLS LAST," + identity;
        }
    }

    /** Counts include the active search and environment, with a separate count for each signal. */
    public record Page(List<Row> rows, Map<String, Long> counts, long total) {
    }

    static Page read(GreptimeSqlQueryExecutor executor, String groups, Query q) {
        if (groups == null) {
            return empty();
        }
        long offset = (long) q.page() * q.size();
        // The first ranked row carries facet counts even when the requested page or signal is empty.
        String sql = "WITH directory AS (" + groups + "), ranked AS (SELECT directory.*,COUNT(*) OVER () AS total_all,"
                + " SUM(metrics) OVER () AS total_metrics,SUM(logs) OVER () AS total_logs,SUM(traces) OVER () AS total_traces,"
                + " ROW_NUMBER() OVER (ORDER BY " + q.ordering() + ") AS ordinal FROM directory)"
                + " SELECT * FROM ranked WHERE ordinal=1 OR ordinal BETWEEN " + (offset + 1) + " AND " + (offset + q.size()) + " ORDER BY ordinal";
        var rows = executor.executeStrict(sql);
        if (rows.isEmpty()) {
            return empty();
        }
        var first = rows.getFirst();
        var counts = Map.of("all", number(first, "total_all"), "metrics", number(first, "total_metrics"),
                "logs", number(first, "total_logs"), "traces", number(first, "total_traces"));
        var selected = rows.stream().filter(row -> number(row, "ordinal") > offset)
                .filter(row -> q.signal() == null || number(row, q.signal()) > 0)
                .map(GreptimeServiceObservationRepository::row).toList();
        return new Page(selected, counts, counts.get(q.signal() == null ? "all" : q.signal()));
    }

    private static Page empty() {
        return new Page(List.of(), Map.of("all", 0L, "metrics", 0L, "logs", 0L, "traces", 0L), 0);
    }

    private static long number(Map<String, Object> row, String key) {
        return ((Number) row.get(key)).longValue();
    }
}
