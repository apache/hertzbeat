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

import static org.apache.hertzbeat.observability.metrics.inventory.greptime.DistributionBuckets.unavailable;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricField;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.observability.metrics.governance.MetricGovernance;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;

/** Validates and reduces the same bounded set of physical delta buckets for an evaluation window. */
public final class GreptimeDistributionWindow {
    private static final int MAX_ROWS = 38_400;
    private static final List<String> NATIVE_ARRAYS = List.of("custom_values", "positive_span_offsets", "positive_span_lengths", "negative_span_offsets", "negative_span_lengths",
            "positive_buckets_i64", "negative_buckets_i64", "positive_buckets_f64", "negative_buckets_f64");
    private static final String TEMPORALITY = "otlp_aggregation_temporality";

    private GreptimeDistributionWindow() {
    }

    /** Reads one window with an open left edge, including sub-millisecond reports. */
    public static DatasourceQueryData read(GreptimeSqlQueryExecutor db, String name, List<List<String>> matchers, String grouping,
                                           long start, long end, int limit, double quantile, String unit) {
        if (!name.matches("[a-zA-Z_:][a-zA-Z0-9_:]*") || !GreptimeMetricLabels.hasWorkspace(matchers)
                || GreptimeMetricLabels.matcherColumns(matchers).contains("le") || start <= 0 || end <= start
                || !MetricGovernance.validDistributionWindowMillis(end - start) || limit < 1 || limit > 32) {
            throw new ObservabilityQueryRequestException();
        }
        var schema = db.executeStrict("SELECT column_name,semantic_type FROM information_schema.columns WHERE table_catalog='greptime'"
                + " AND table_schema=current_schema() AND table_name='" + name + "' LIMIT 131");
        var tags = schema.stream().filter(row -> "TAG".equals(row.get("semantic_type"))).map(row -> (String) row.get("column_name")).collect(Collectors.toSet());
        boolean classic = name.endsWith("_bucket") && tags.contains("le");
        String field = classic ? "greptime_value" : "greptime_native_histogram";
        if (schema.size() > 130 || !tags.containsAll(Set.of("hertzbeat_workspace_id", TEMPORALITY))
                || schema.stream().noneMatch(row -> field.equals(row.get("column_name")) && "FIELD".equals(row.get("semantic_type")))) {
            throw unavailable();
        }
        var groups = Arrays.stream(grouping.split(",")).map(String::trim).filter(tags::contains).filter(s -> !"le".equals(s)).distinct().toList();
        // Alias group columns so tags named "mass", "temporality" or "histogram" keep their own identities.
        var columns = new ArrayList<String>();
        var keys = new ArrayList<String>();
        for (String group : groups) {
            String key = "g" + keys.size();
            columns.add("\"" + group.replace("\"", "\"\"") + "\" AS " + key);
            keys.add(key);
        }
        var ownerKeys = new ArrayList<String>();
        for (String tag : tags.stream().filter(t -> !"le".equals(t)).sorted().toList()) {
            String key = "s" + ownerKeys.size();
            columns.add("\"" + tag.replace("\"", "\"\"") + "\" AS " + key);
            ownerKeys.add(key);
        }
        columns.add("CAST(greptime_timestamp AS BIGINT) AS tick");
        columns.add(TEMPORALITY + " AS temporality");
        columns.add(classic ? "le AS bound,greptime_value AS mass" : field + " AS h");
        String bounded = "SELECT " + String.join(",", columns) + " FROM \"" + name + "\" WHERE greptime_timestamp > to_timestamp_millis(" + start
                + ") AND greptime_timestamp <= to_timestamp_millis(" + end + ") AND (" + GreptimeMetricLabels.predicates(matchers, tags) + ") LIMIT " + (MAX_ROWS + 1);
        keys.add("DENSE_RANK() OVER (ORDER BY " + String.join(",", ownerKeys) + ") AS stream");
        keys.add("tick");
        keys.add("temporality");
        String sql = "WITH scoped AS (" + bounded + ") SELECT " + String.join(",", keys) + "," + (classic ? "bound,mass" : boundedNative())
                + " FROM scoped ORDER BY stream,tick";
        try {
            return reduce(db.executeStrict(sql), groups, classic, limit, name, unit, end, quantile);
        } catch (ArithmeticException | NumberFormatException malformed) {
            throw unavailable();
        }
    }

    private static String boundedNative() {
        // Suppress the payload at the provider when the total span/bucket cells exceed the same bounded window budget.
        String cells = NATIVE_ARRAYS.stream().map(key -> "COALESCE(array_length(h['" + key + "']),0)").collect(Collectors.joining("+"));
        return "CASE WHEN SUM(1+" + cells + ") OVER () <= " + MAX_ROWS + " THEN h END AS histogram";
    }

    static DatasourceQueryData reduce(List<Map<String, Object>> rows, List<String> groups, boolean classic, int limit, String name, String unit, long end, double quantile) {
        if (rows.size() > MAX_ROWS) {
            throw unavailable();
        }
        var populations = new LinkedHashMap<Map<String, String>, Population>();
        // Fold each physical stream over time before reducing streams into the requested label group.
        var streams = rows.stream().collect(Collectors.groupingBy(row -> key(row, "stream"), LinkedHashMap::new, Collectors.toList()));
        for (var stream : streams.values()) {
            var row = stream.getFirst();
            var labels = new LinkedHashMap<String, String>();
            for (int i = 0; i < groups.size(); i++) {
                if (row.get("g" + i) instanceof String value && !value.isEmpty()) {
                    labels.put(groups.get(i), value);
                }
            }
            var population = populations.computeIfAbsent(labels, ignored -> new Population());
            if (populations.size() > limit) {
                throw unavailable();
            }
            population.addStream(stream, classic);
        }
        var fields = List.of(new MetricField("__ts__", "time", null), new MetricField(name, "number", unit));
        var frames = new ArrayList<SchemaData>();
        populations.forEach((labels, population) -> {
            Double value = classic ? DistributionBuckets.classic(population.counts, quantile) : DistributionBuckets.Exponential.pool(population.streams).percentile(quantile);
            if (value != null) {
                frames.add(new SchemaData(new MetricSchema(fields, labels, null), List.<Object[]>of(new Object[]{end, value})));
            }
        });
        return new DatasourceQueryData("otlp-metrics-console", 200, null, frames);
    }

    private static long key(Map<String, Object> row, String name) {
        if (!(row.get(name) instanceof Number value) || !"delta".equals(row.get("temporality"))) {
            throw unavailable();
        }
        return value.longValue();
    }

    private static final class Population {
        private final NavigableMap<Double, Long> counts = new TreeMap<>();
        private final List<DistributionBuckets.Exponential> streams = new ArrayList<>();

        private void addStream(List<Map<String, Object>> rows, boolean classic) {
            if (classic) {
                var reports = rows.stream().collect(Collectors.groupingBy(row -> key(row, "tick")));
                for (var report : reports.values()) {
                    var bounds = new TreeMap<Double, Long>();
                    for (var row : report) {
                        addBound(bounds, row.get("bound"), row.get("mass"));
                    }
                    DistributionBuckets.validateClassic(bounds);
                    if (!counts.isEmpty() && !counts.keySet().equals(bounds.keySet())) {
                        throw unavailable();
                    }
                    bounds.forEach((bound, mass) -> counts.merge(bound, mass, Math::addExact));
                }
            } else {
                var series = new DistributionBuckets.Exponential();
                long previous = Long.MIN_VALUE;
                for (var row : rows) {
                    long tick = key(row, "tick");
                    if (tick <= previous) {
                        throw unavailable();
                    }
                    GreptimeHistogramReport.add(row.get("histogram"), series);
                    previous = tick;
                }
                streams.add(series);
            }
        }

        private static void addBound(Map<Double, Long> bounds, Object boundary, Object mass) {
            if (!(boundary instanceof String bound) || !(mass instanceof Number count)) {
                throw unavailable();
            }
            double upper = "inf".equals(bound) || "+Inf".equals(bound) ? Double.POSITIVE_INFINITY : Double.parseDouble(bound);
            double value = count.doubleValue();
            // Classic counts are stored as Float64. Above this range individual observations are no longer distinguishable.
            if (Double.isNaN(upper) || upper == Double.NEGATIVE_INFINITY || !(value >= 0 && value < 0x1.0p53) || value != Math.rint(value)) {
                throw unavailable();
            }
            if (bounds.putIfAbsent(upper, (long) value) != null) {
                throw unavailable();
            }
        }
    }
}
