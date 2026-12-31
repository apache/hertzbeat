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

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricField;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageSchemaIncompatibleException;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.metrics.rank.MetricRankPopulation;
import org.apache.hertzbeat.observability.metrics.rollup.MetricCounterHistory.Sample;
import org.apache.hertzbeat.observability.metrics.rollup.MetricRollupPlan;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;

/** Evaluates bounded scalar rollups from native observations in the authorized source database. */
public final class GreptimeMetricRollups {
    private static final int MAX_TAGS = 128;
    private static final int MAX_POINTS = MetricRollupPlan.MAX_BUCKETS;
    private static final String REF = "otlp-metrics-console";

    private GreptimeMetricRollups() {
    }

    /** Groups the raw samples by their complete native series before applying any spatial layer. */
    public static DatasourceQueryData query(GreptimeSqlQueryExecutor executor, MetricRollupPlan plan, String metric,
                               List<List<String>> alternatives, String groupBy, String aggregation,
                               long start, long end, int step, int limit) {
        return query(executor, plan, metric, alternatives, groupBy, aggregation, start, end, step, limit, false);
    }

    /** Reads either final groups or the bounded physical operands of a series function. */
    public static DatasourceQueryData query(GreptimeSqlQueryExecutor executor, MetricRollupPlan plan, String metric,
                               List<List<String>> alternatives, String groupBy, String aggregation,
                               long start, long end, int step, int limit, boolean observations) {
        return query(executor, plan, metric, alternatives, groupBy, aggregation, start, end, step, limit, observations, false);
    }

    /** Reads complete final groups for a rank, or the existing limited console/observation view. */
    public static DatasourceQueryData query(GreptimeSqlQueryExecutor executor, MetricRollupPlan plan, String metric,
                               List<List<String>> alternatives, String groupBy, String aggregation,
                               long start, long end, int step, int limit, boolean observations, boolean complete) {
        return query(executor, plan, metric, alternatives, groupBy, aggregation, start, end, step, limit, observations, complete, false);
    }

    /** Physical scalar inputs for interpolation retain a stored null as a barrier to carrying a value. */
    public static DatasourceQueryData interpolationInputs(GreptimeSqlQueryExecutor executor, String metric, List<List<String>> alternatives,
                                                          String groupBy, long start, long end) {
        var raw = MetricRollupPlan.forRead(MetricRollupPlan.OBSERVATIONS + "raw");
        return query(executor, raw, metric, alternatives, groupBy, "sum", start, end, 0, 32, true, false, true);
    }

    /** Loads the last observation before a cumulative query for each physical stream present in its window. */
    static Map<String, Sample> predecessors(GreptimeSqlQueryExecutor executor, String metric, List<List<String>> alternatives,
                                                    long start, Set<String> streams) {
        if (streams.isEmpty()) { return Map.of(); }
        if (!metric.matches("[A-Za-z_:][A-Za-z0-9_:]*") || !GreptimeMetricLabels.hasWorkspace(alternatives) || streams.size() > 32
                || streams.stream().anyMatch(id -> id == null || !id.matches("[a-f0-9]{64}"))) { throw new ObservabilityQueryRequestException(); }
        var tags = metricTags(executor, metric);
        if (tags.isEmpty()) { throw new TelemetryStorageUnavailableException(); }
        String ids = streams.stream().sorted().collect(Collectors.joining("','", "'", "'"));
        String sql = "WITH scoped AS (SELECT greptime_timestamp AS tick, greptime_value AS value" + tagProjection(tags, true)
                + " FROM \"" + metric + "\" WHERE greptime_timestamp < to_timestamp_millis(" + start + ") AND ("
                + GreptimeMetricLabels.predicates(alternatives, Set.copyOf(tags)) + ")), identified AS (SELECT tick,value,"
                + streamIdentity(tags) + " AS id FROM scoped) SELECT DISTINCT ON (id) id,CAST(tick AS BIGINT) AS millis,value FROM identified WHERE id IN ("
                + ids + ") ORDER BY id,tick DESC LIMIT " + (streams.size() + 1);
        var result = new LinkedHashMap<String, Sample>();
        for (var row : executor.executeStrict(sql)) {
            if (!(row.get("id") instanceof String id) || !streams.contains(id) || result.containsKey(id) || !row.containsKey("value")) {
                throw new TelemetryStorageUnavailableException();
            }
            if (!(row.get("millis") instanceof Number millis) || millis.longValue() >= start) {
                throw new TelemetryStorageUnavailableException();
            }
            if (row.get("value") instanceof Number n && Double.isFinite(n.doubleValue())) {
                result.put(id, new Sample(id, millis.longValue(), n.doubleValue()));
            }
        }
        return result;
    }

    private static DatasourceQueryData query(GreptimeSqlQueryExecutor executor, MetricRollupPlan plan, String metric,
                                List<List<String>> alternatives, String groupBy, String aggregation, long start, long end, int step,
                                int limit, boolean observations, boolean complete, boolean preserveNull) {
        if (!metric.matches("[A-Za-z_:][A-Za-z0-9_:]*") || !GreptimeMetricLabels.hasWorkspace(alternatives)
                || limit < 1 || limit > (complete ? MetricRankPopulation.MAX_GROUPS : 100) || start <= 0 || end <= start || end > 9_007_199_254_740_991L
                || end - start > plan.maximumWindowMillis()) {
            throw new ObservabilityQueryRequestException();
        }
        boolean moving = "moving".equals(plan.mode());
        int resolution = moving ? step : plan.outputSeconds();
        if (plan.calendar() == null && !"raw".equals(plan.mode())) {
            if (resolution < 1) { throw new ObservabilityQueryRequestException(); }
            long stride = 1000L * resolution;
            long firstBucket = moving ? Math.ceilDiv(start, stride) : fixedBucketStart(plan, start) / stride;
            long lastBucket = moving ? end / stride : fixedBucketStart(plan, end) / stride;
            if (lastBucket - firstBucket >= MAX_POINTS) { throw new ObservabilityQueryRequestException(); }
        }
        List<String> tags = metricTags(executor, metric);
        if (tags.isEmpty()) { return new DatasourceQueryData(REF, 200, null, List.of()); }
        List<String> groups = Arrays.stream(groupBy.split(",")).map(String::trim).filter(tags::contains).distinct().toList();
        long first = "moving".equals(plan.mode()) ? Math.max(0, start - 1000L * plan.intervalSeconds() + 1) : start;
        String raw = "SELECT CAST(greptime_timestamp AS BIGINT) AS tick, greptime_value AS value" + tagProjection(tags, observations)
                + " FROM \"" + metric + "\" WHERE greptime_timestamp >= to_timestamp_millis(" + first
                + ") AND greptime_timestamp <= to_timestamp_millis(" + end + ")" + (preserveNull ? "" : " AND greptime_value IS NOT NULL") + " AND ("
                + GreptimeMetricLabels.predicates(alternatives, Set.copyOf(tags)) + ")";
        List<Long> edges = plan.calendar() == null ? List.of() : plan.calendar().boundaries(start, end);
        StringBuilder sql = new StringBuilder("WITH samples AS (").append(raw).append("), ");
        if (observations) {
            return observations(executor, sql, plan, start, end, step, edges, tags, groups, metric, limit, preserveNull);
        }
        sql.append("buckets AS (").append(buckets(plan, start, end, step, edges)).append("), ");
        String all = keys(tags, tags);
        sql.append("per_series AS (SELECT bucket").append(all).append(", ").append(reduce(plan.aggregation()))
                .append(" AS value FROM buckets GROUP BY bucket").append(all).append("), ");
        String grouped = keys(tags, groups);
        sql.append("stage0 AS (SELECT bucket").append(grouped).append(", ").append(reduce(aggregation))
                .append(" AS value FROM per_series GROUP BY bucket").append(grouped).append(")");
        int index = 0;
        for (var layer : plan.layers()) {
            String bucket = "bucket";
            if ("space".equals(layer.kind())) {
                groups = layer.groupBy().stream().filter(tags::contains).toList();
                grouped = keys(tags, groups);
            } else {
                bucket = floor("bucket", layer.intervalSeconds() * 1000L);
            }
            sql.append(", stage").append(index + 1).append(" AS (SELECT ").append(bucket).append(" AS bucket")
                    .append(grouped).append(", ").append(reduce(layer.aggregation())).append(" AS value FROM stage")
                    .append(index++).append(" GROUP BY ").append(bucket).append(grouped).append(")");
        }
        int groupLimit = complete ? MetricRankPopulation.MAX_GROUPS + 1 : limit;
        int pointLimit = complete ? MetricRankPopulation.MAX_POINTS : limit * MAX_POINTS;
        sql.append(", ranked AS (SELECT *, DENSE_RANK() OVER (")
                .append(grouped.isEmpty() ? "" : "ORDER BY " + grouped.substring(2)).append(") AS series_rank FROM stage")
                .append(index).append(") SELECT * FROM ranked WHERE series_rank <= ").append(groupLimit)
                .append(" ORDER BY series_rank, bucket LIMIT ").append(pointLimit + 1);
        var rows = executor.executeStrict(sql.toString());
        if (rows.size() > pointLimit || complete && rows.stream().anyMatch(row ->
                !(row.get("series_rank") instanceof Number r) || r.longValue() >= groupLimit)) {
            throw new TelemetryStorageUnavailableException();
        }
        return frames(rows, groups, tags, edges, 1000L * resolution, metric, false, false);
    }

    private static DatasourceQueryData observations(GreptimeSqlQueryExecutor executor, StringBuilder sql, MetricRollupPlan plan,
            long start, long end, int step, List<Long> edges, List<String> tags, List<String> groups, String metric, int limit, boolean preserveNull) {
        String all = keys(tags, tags);
        boolean raw = "raw".equals(plan.mode());
        if (raw) {
            sql.append("physical AS (SELECT tick AS bucket, value").append(all).append(" FROM samples)");
        } else {
            sql.append("buckets AS (").append(buckets(plan, start, end, step, edges)).append("), ")
                    .append("physical AS (SELECT bucket").append(all).append(", ").append(reduce(plan.aggregation()))
                    .append(" AS value FROM buckets GROUP BY bucket").append(all).append(")");
        }
        // Fetch a sentinel row so a partial set of physical streams can never become an apparent sum or dt.
        sql.append(" SELECT bucket, value").append(keys(tags, groups))
                .append(", ").append(streamIdentity(tags)).append(" AS stream_id")
                .append(", DENSE_RANK() OVER (ORDER BY ").append(all.substring(2)).append(") AS series_rank")
                .append(" FROM physical ORDER BY series_rank, bucket LIMIT ").append(limit * MAX_POINTS + 1);
        var rows = executor.executeStrict(sql.toString());
        if (rows.size() > limit * MAX_POINTS || rows.stream().anyMatch(row ->
                !(row.get("series_rank") instanceof Number rank) || rank.longValue() > limit)) {
            throw new TelemetryStorageUnavailableException();
        }
        long stride = 1000L * ("moving".equals(plan.mode()) ? step : plan.intervalSeconds());
        return frames(rows, groups, tags, edges, stride, metric, true, preserveNull);
    }

    static List<String> metricTags(GreptimeSqlQueryExecutor executor, String metric) {
        return metricTags(executor::executeStrict, metric, Set.of("timestamp(3)"));
    }

    static List<String> metricTags(Function<String, List<Map<String, Object>>> read, String metric, Set<String> timeTypes) {
        String schema = "SELECT column_name, semantic_type, data_type FROM information_schema.columns"
                + " WHERE table_catalog = 'greptime' AND table_schema = current_schema() AND table_name = '" + metric
                + "' ORDER BY column_name LIMIT " + (MAX_TAGS + 3);
        var columns = read.apply(schema);
        if (columns.isEmpty()) { return List.of(); }
        if (columns.size() > MAX_TAGS + 2 || timeTypes.stream().noneMatch(type -> has(columns, "greptime_timestamp", "TIMESTAMP", type))
                || !has(columns, "greptime_value", "FIELD", "double") || !has(columns, "hertzbeat_workspace_id", "TAG", "string")) {
            throw new TelemetryStorageSchemaIncompatibleException();
        }
        return columns.stream().filter(c -> "TAG".equals(c.get("semantic_type"))).map(c -> (String) c.get("column_name")).toList();
    }

    private static boolean has(List<Map<String, Object>> columns, String name, String semantic, String type) {
        return columns.stream().anyMatch(c -> name.equals(c.get("column_name")) && semantic.equals(c.get("semantic_type"))
                && type.equals(c.get("data_type")));
    }

    private static String buckets(MetricRollupPlan plan, long start, long end, int step, List<Long> edges) {
        long width = plan.intervalSeconds() * 1000L;
        if ("moving".equals(plan.mode())) {
            long stride = step * 1000L;
            String lower = "greatest((tick + " + (stride - 1) + ") / " + stride + ", " + Math.ceilDiv(start, stride) + ")";
            String upper = "least((tick + " + (width - 1) + ") / " + stride + ", " + end / stride + ")";
            return "SELECT *, unnest(generate_series(" + lower + ", " + upper + ")) * " + stride + " AS bucket FROM samples";
        }
        if (!edges.isEmpty()) {
            List<String> windows = new ArrayList<>();
            for (int i = 1; i < edges.size(); i++) { windows.add("(" + edges.get(i - 1) + "," + edges.get(i) + ")"); }
            return "SELECT samples.*, lo AS bucket FROM samples JOIN (VALUES " + String.join(",", windows)
                    + ") AS windows(lo, hi) ON tick >= lo AND tick < hi";
        }
        return "SELECT *, " + floor("tick", width) + " AS bucket FROM samples";
    }

    // Each outer time layer receives the preceding bucket start, even when the widths are not multiples.
    private static long fixedBucketStart(MetricRollupPlan plan, long tick) {
        long bucket = tick - tick % (1000L * plan.intervalSeconds());
        for (var layer : plan.layers()) {
            if ("time".equals(layer.kind())) {
                bucket -= bucket % (1000L * layer.intervalSeconds());
            }
        }
        return bucket;
    }

    private static String floor(String name, long width) {
        return "(" + name + " / " + width + ") * " + width;
    }

    private static String reduce(String aggregation) {
        if (aggregation.startsWith("p")) {
            var fraction = new java.math.BigDecimal(aggregation.substring(1)).movePointLeft(2);
            return "percentile_cont(" + fraction.toPlainString() + ") WITHIN GROUP (ORDER BY value)";
        }
        return ("stddev".equals(aggregation) ? "stddev_pop" : aggregation) + "(value)";
    }

    private static String tagProjection(List<String> tags, boolean observations) {
        StringBuilder result = new StringBuilder();
        for (int i = 0; i < tags.size(); i++) {
            // Normalize absent/empty labels as in PromQL. Alias physical tag names away from SQL intermediates.
            String identifier = "\"" + tags.get(i).replace("\"", "\"\"") + "\"";
            result.append(", ").append(observations ? identifier : "NULLIF(" + identifier + ", '')").append(" AS k").append(i);
        }
        return result.toString();
    }

    private static String keys(List<String> tags, List<String> groups) {
        return groups.stream().map(tag -> ", k" + tags.indexOf(tag)).collect(Collectors.joining());
    }

    // Ranks change between windows. Hash the non-null physical tags in schema order, including empty values.
    static String streamIdentity(List<String> tags) {
        var parts = new ArrayList<String>();
        for (int i = 0; i < tags.size(); i++) {
            String name = HexFormat.of().formatHex(tags.get(i).getBytes(StandardCharsets.UTF_8));
            parts.add("CASE WHEN k" + i + " IS NOT NULL THEN concat('" + name + "=', encode(k" + i + ", 'hex')) END");
        }
        return "encode(sha256(concat_ws(';', " + String.join(", ", parts) + ")), 'hex')";
    }

    static DatasourceQueryData frames(List<Map<String, Object>> rows, List<String> groups, List<String> tags,
                                              List<Long> edges, long stride, String metric, boolean observations, boolean preserveNull) {
        record Stream(Map<String, String> labels, String id) { }

        Map<Stream, List<Object[]>> series = new LinkedHashMap<>();
        Map<Long, String> identities = new LinkedHashMap<>();
        for (var row : rows) {
            Map<String, String> labels = new LinkedHashMap<>();
            for (String group : groups) {
                String column = "k" + tags.indexOf(group);
                Object value = row.get(column);
                if (!row.containsKey(column) || value != null && !(value instanceof String)) {
                    throw new TelemetryStorageUnavailableException();
                }
                if (value instanceof String label && !label.isEmpty()) { labels.put(group, label); }
            }
            Object sample = row.get("value");
            if (preserveNull && sample instanceof Number number && Double.isNaN(number.doubleValue())) { sample = null; }
            if (!(row.get("bucket") instanceof Number bucket) || bucket.doubleValue() != bucket.longValue()
                    || !(preserveNull && row.containsKey("value") && sample == null)
                    && !(sample instanceof Number number && Double.isFinite(number.doubleValue()))) {
                throw new TelemetryStorageUnavailableException();
            }
            String id = observations ? identities.computeIfAbsent(((Number) row.get("series_rank")).longValue(), ignored -> {
                if (row.get("stream_id") instanceof String value && value.matches("[a-f0-9]{64}")) { return value; }
                throw new TelemetryStorageUnavailableException();
            }) : null;
            var stream = new Stream(labels, id);
            var points = series.computeIfAbsent(stream, ignored -> new ArrayList<>());
            if (points.size() >= MAX_POINTS || !points.isEmpty() && bucket.longValue() <= (long) points.getLast()[0]) {
                throw new TelemetryStorageUnavailableException();
            }
            points.add(new Object[]{bucket.longValue(), sample});
        }
        List<MetricField> fields = List.of(new MetricField("__ts__", "time", null), new MetricField(metric, "number", null));
        List<SchemaData> frames = series.entrySet().stream()
                .map(entry -> {
                    var meta = new LinkedHashMap<>(gaps(entry.getValue(), edges, stride));
                    if (entry.getKey().id() != null) { meta.put("metricStreamId", entry.getKey().id()); }
                    return new SchemaData(new MetricSchema(fields, entry.getKey().labels(), meta), entry.getValue());
                }).toList();
        return new DatasourceQueryData(REF, 200, null, frames);
    }

    // Keep public point counts tied to observations. A chart needs just one break per interior gap.
    private static Map<String, String> gaps(List<Object[]> points, List<Long> edges, long stride) {
        if (edges.isEmpty() && stride == 0) { return Map.of(); }
        List<String> missing = new ArrayList<>();
        for (int i = 1; i < points.size(); i++) {
            long previous = (long) points.get(i - 1)[0];
            long current = (long) points.get(i)[0];
            long next = previous + stride;
            if (!edges.isEmpty()) {
                int index = Collections.binarySearch(edges, previous);
                if (index < 0 || index + 1 >= edges.size()) { throw new TelemetryStorageUnavailableException(); }
                next = edges.get(index + 1);
            }
            if (current < next) { throw new TelemetryStorageUnavailableException(); }
            if (current > next) { missing.add(Long.toString(next)); }
        }
        Map<String, String> meta = new LinkedHashMap<>();
        if (!missing.isEmpty()) { meta.put("rollupGapStarts", String.join(",", missing)); }
        if (!edges.isEmpty()) { meta.put("bucketEdges", edges.stream().map(String::valueOf).collect(Collectors.joining(","))); }
        return meta;
    }
}
