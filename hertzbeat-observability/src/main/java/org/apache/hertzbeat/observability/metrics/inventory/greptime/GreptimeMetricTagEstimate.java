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
import java.util.List;
import java.util.Map;
import java.util.function.IntPredicate;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.apache.hertzbeat.observability.metrics.inventory.MetricTagPolicy;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;

/** Measures distinct complete and projected tuples of real workspace samples, including absent tag values. */
public final class GreptimeMetricTagEstimate {
    private static final String WORKSPACE = "hertzbeat_workspace_id";

    private GreptimeMetricTagEstimate() {
    }

    /** Counts in the inclusive observation window and the visible tags actually present. */
    public record Measurement(String state, Long samples, Long reported, Long current, Long proposed, List<String> reportedTags) {
        static Measurement empty() {
            return new Measurement("empty", 0L, 0L, 0L, 0L, List.of());
        }
    }

    public static Measurement read(GreptimeSqlQueryExecutor executor, String workspace, String name, long start, long end,
                                   MetricTagPolicy current, MetricTagPolicy proposed) {
        if (workspace == null || workspace.isBlank() || !name.matches("[A-Za-z_:][A-Za-z0-9_:]{0,254}")
                || start <= 0 || end <= start || end > 9_007_199_254_740_991L || end - start > 86_400_000L) {
            throw new IllegalArgumentException("metric_tag_estimate_scope");
        }
        var tags = GreptimeMetricCardinality.tagColumns(executor, name, List.of(WORKSPACE));
        if (!tags.contains(WORKSPACE)) {
            return Measurement.empty();
        }
        String scope = " FROM \"" + name + "\" WHERE hertzbeat_workspace_id='" + workspace.replace("'", "''")
                + "' AND greptime_timestamp >= to_timestamp_millis(" + start + ") AND greptime_timestamp <= to_timestamp_millis(" + end + ")";
        if (tags.size() > GreptimeMetricCardinality.MAX_TAGS) {
            return executor.executeStrict("SELECT 1" + scope + " LIMIT 1").isEmpty() ? Measurement.empty()
                    : new Measurement("scope_too_large", null, null, null, null, List.of());
        }
        var totals = executor.executeStrict(query(tags, scope, current, proposed)).getFirst();
        long samples = count(totals, "samples");
        if (samples == 0) {
            return Measurement.empty();
        }
        List<String> observed = new ArrayList<>();
        for (int i = 0; i < tags.size(); i++) {
            if (GreptimeMetricLabels.visibleTag(tags.get(i)) && count(totals, "v" + i) > 0) {
                observed.add(tags.get(i));
            }
        }
        return new Measurement("ready", samples, count(totals, "raw_series"), count(totals, "current_series"),
                count(totals, "proposed_series"), List.copyOf(observed));
    }

    private static String query(List<String> tags, String scope, MetricTagPolicy current, MetricTagPolicy proposed) {
        String columns = IntStream.range(0, tags.size()).mapToObj(i -> "\"" + tags.get(i).replace("\"", "\"\"") + "\" AS k" + i)
                .collect(Collectors.joining(","));
        String all = keys(tags.size(), i -> true);
        String before = keys(tags.size(), i -> current.allows(tags.get(i)));
        String after = keys(tags.size(), i -> proposed.allows(tags.get(i)));
        var totals = new StringBuilder("SELECT COUNT(*) AS raw_series, COALESCE(CAST(SUM(points) AS BIGINT),0) AS samples,")
                .append(distinct(before, all)).append(" AS current_series,").append(distinct(after, all)).append(" AS proposed_series");
        for (int i = 0; i < tags.size(); i++) {
            if (GreptimeMetricLabels.visibleTag(tags.get(i))) {
                totals.append(",COUNT(k").append(i).append(") AS v").append(i);
            }
        }
        return "WITH scoped AS (SELECT " + columns + scope + "), reported AS (SELECT " + all
                + ",COUNT(*) AS points FROM scoped GROUP BY " + all + ") " + totals + " FROM reported";
    }

    private static String keys(int size, IntPredicate include) {
        return IntStream.range(0, size).filter(include).mapToObj(i -> "k" + i).collect(Collectors.joining(","));
    }

    private static String distinct(String projection, String all) {
        return projection.equals(all) ? "COUNT(*)"
                : "(SELECT COUNT(*) FROM (SELECT DISTINCT " + projection + " FROM reported) AS projected)";
    }

    private static long count(Map<String, Object> result, String key) {
        if (result.get(key) instanceof Number n && n.longValue() >= 0) {
            return n.longValue();
        }
        throw new IllegalStateException("Invalid metric tag estimate");
    }
}
