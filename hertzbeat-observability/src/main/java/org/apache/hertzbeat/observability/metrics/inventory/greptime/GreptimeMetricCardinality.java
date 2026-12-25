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

package org.apache.hertzbeat.observability.metrics.inventory.greptime;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpMetricSemanticLabels;
import org.apache.hertzbeat.observability.metrics.inventory.MetricCardinality;
import org.apache.hertzbeat.observability.metrics.inventory.MetricCardinality.Bucket;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;

/** Counts complete native tag tuples before measuring distinct values of each visible tag. */
public final class GreptimeMetricCardinality {
    static final int MAX_TAGS = 128;
    private static final int INTERVALS = 4;

    private GreptimeMetricCardinality() {
    }

    public static MetricCardinality read(GreptimeSqlQueryExecutor executor, String metric, List<List<String>> alternatives,
                                         long start, long end) {
        if (!metric.matches("[A-Za-z_:][A-Za-z0-9_:]*") || start <= 0 || end <= start
                || end > 9_007_199_254_740_991L || end - start > 86_400_000L || !GreptimeMetricLabels.hasWorkspace(alternatives)) {
            throw new IllegalArgumentException("Invalid metric cardinality scope");
        }
        List<String> tags = tagColumns(executor, metric, GreptimeMetricLabels.matcherColumns(alternatives));
        long length = end - start + 1;
        int count = (int) Math.min(INTERVALS, length);
        List<Long> edges = IntStream.rangeClosed(0, count).mapToObj(i -> start + Math.ceilDiv(i * length, count)).toList();
        var buckets = new ArrayList<Bucket>();
        for (int i = 0; i < count; i++) {
            buckets.add(new Bucket(edges.get(i), edges.get(i + 1) - 1, 0, 0, Map.of()));
        }
        if (!tags.isEmpty()) {
            if (!tags.contains(OtlpMetricSemanticLabels.HERTZBEAT_WORKSPACE_ID)) {
                return new MetricCardinality(metric, start, end, "unavailable", List.of());
            }
            String scopedRows = " FROM " + quoted(metric) + " WHERE greptime_timestamp >= to_timestamp_millis(" + start
                    + ") AND greptime_timestamp <= to_timestamp_millis(" + end + ") AND ("
                    + GreptimeMetricLabels.predicates(alternatives, Set.copyOf(tags)) + ")";
            if (tags.size() <= MAX_TAGS) {
                readBuckets(executor, scopedRows, tags, edges, buckets);
            } else if (!executor.executeStrict("SELECT 1 AS present" + scopedRows + " LIMIT 1").isEmpty()) {
                return new MetricCardinality(metric, start, end, "scope_too_large", List.of());
            }
        }
        return new MetricCardinality(metric, start, end, "ready", List.copyOf(buckets));
    }

    static List<String> tagColumns(GreptimeSqlQueryExecutor executor, String metric, List<String> columns) {
        // Keep every scope predicate evaluable even when the logical table exceeds the comparison limit.
        String matchers = columns.stream().map(name -> "'" + name + "'").collect(Collectors.joining(","));
        return executor.executeStrict("SELECT c.column_name FROM information_schema.columns c JOIN information_schema.tables t"
                + " ON c.table_catalog=t.table_catalog AND c.table_schema=t.table_schema AND c.table_name=t.table_name"
                + " WHERE c.table_catalog='greptime' AND c.table_schema=current_schema() AND c.table_name='" + metric + "'"
                + " AND t.engine='metric' AND regexp_like(t.create_options,'(^| )on_physical_table=')"
                + " AND c.semantic_type='TAG' ORDER BY CASE WHEN c.column_name IN (" + matchers + ") THEN 0 ELSE 1 END,"
                + " c.column_name LIMIT " + Math.max(columns.size(), MAX_TAGS + 1))
                .stream().map(row -> (String) row.get("column_name")).toList();
    }

    private static void readBuckets(GreptimeSqlQueryExecutor executor, String scopedRows, List<String> tags,
                                    List<Long> edges, List<Bucket> buckets) {
        var period = new StringBuilder("CASE");
        for (int i = 1; i < buckets.size(); i++) {
            period.append(" WHEN greptime_timestamp < to_timestamp_millis(").append(edges.get(i)).append(") THEN ").append(i - 1);
        }
        period.append(" ELSE ").append(buckets.size() - 1).append(" END");
        String columns = IntStream.range(0, tags.size()).mapToObj(i -> quoted(tags.get(i)) + " AS k" + i).collect(Collectors.joining(","));
        String keys = IntStream.range(0, tags.size()).mapToObj(i -> "k" + i).collect(Collectors.joining(","));
        var totals = new StringBuilder("SELECT period, COUNT(*) AS series, CAST(SUM(points) AS BIGINT) AS samples");
        for (int i = 0; i < tags.size(); i++) {
            if (GreptimeMetricLabels.visibleTag(tags.get(i))) {
                totals.append(",COUNT(DISTINCT k").append(i).append(") AS v").append(i);
            }
        }
        String sql = "WITH observed AS (SELECT " + period + " AS period," + columns + scopedRows + "),"
                + " series_points AS (SELECT period," + keys + ",COUNT(*) AS points FROM observed GROUP BY period," + keys + ") "
                + totals + " FROM series_points GROUP BY period ORDER BY period";
        var seen = new HashSet<Integer>();
        for (var row : executor.executeStrict(sql)) {
            int periodIndex = Math.toIntExact(number(row, "period"));
            if (!seen.add(periodIndex)) {
                throw new IllegalStateException("Duplicate cardinality interval");
            }
            var interval = buckets.get(periodIndex);
            Map<String, Long> values = new LinkedHashMap<>();
            for (int i = 0; i < tags.size(); i++) {
                if (GreptimeMetricLabels.visibleTag(tags.get(i))) {
                    long distinct = number(row, "v" + i);
                    if (distinct > 0) {
                        values.put(tags.get(i), distinct);
                    }
                }
            }
            buckets.set(periodIndex, new Bucket(interval.start(), interval.end(), number(row, "series"), number(row, "samples"), values));
        }
    }

    private static long number(Map<String, Object> row, String column) {
        if (row.get(column) instanceof Number n) {
            return n.longValue();
        }
        throw new IllegalStateException("Missing cardinality count");
    }

    private static String quoted(String name) {
        return "\"" + name.replace("\"", "\"\"") + "\"";
    }
}
