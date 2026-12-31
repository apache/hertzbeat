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

package org.apache.hertzbeat.observability.metrics.rollup;

import java.math.BigInteger;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricField;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;

/** Converts measured variations on physical streams before applying the requested spatial aggregation. */
public final class MetricTypeBuckets {
    public static final String SUBMISSION = "hertzbeat_metric_submission";
    public static final String LAST_OBSERVATION = "lastMeasurementAt";
    private static final int MAX_POINTS = 1200;

    private MetricTypeBuckets() { }

    /** Resolves an ordinary resolution or an explicitly fixed source interval. */
    public static int seconds(String temporal, String step) {
        if ("raw".equals(temporal) && step != null && step.matches("[1-9][0-9]{0,4}")) {
            int seconds = Integer.parseInt(step);
            if (seconds <= 86400) { return seconds; }
        }
        if (temporal.matches("rollup_(avg|sum|min|max|count)_[1-9][0-9]{0,4}")) {
            int seconds = Integer.parseInt(temporal.substring(temporal.lastIndexOf('_') + 1));
            if (seconds <= 86400) { return seconds; }
        }
        var plan = MetricRollupPlan.forRead(temporal);
        if (temporal.startsWith(MetricRollupPlan.PREFIX) && plan != null && "fixed".equals(plan.mode()) && plan.layers().isEmpty()) {
            return plan.intervalSeconds();
        }
        throw new ObservabilityQueryRequestException();
    }

    /** An interval of zero denotes a source without a declared cadence. */
    record Submission(boolean rate, int seconds) {
        static Submission from(Map<String, String> labels) {
            String value = labels.get(SUBMISSION);
            if (value == null) { return new Submission(false, 0); }
            if (!value.matches("(count|rate)(/[1-9][0-9]{0,4})?")) { throw unavailable(); }
            int separator = value.indexOf('/');
            int seconds = separator < 0 ? 0 : Integer.parseInt(value.substring(separator + 1));
            if (seconds > 86400) { throw unavailable(); }
            return new Submission(value.startsWith("rate"), seconds);
        }
    }

    /** A fixed Unix-aligned graph bucket. Endpoints filter native observations inclusively. */
    public record Window(long end, int seconds, boolean rate, String space) {
        private long bucket(long tick) {
            long width = 1000L * seconds;
            return Math.floorDiv(tick, width) * width;
        }
    }

    private static final class Group {
        private final Map<Long, MetricTypeReduction> buckets = new TreeMap<>();
        private long newest;
    }

    private static final class Sum {
        private BigInteger units = BigInteger.ZERO;
        private int count;

        void add(BigInteger value) {
            units = units.add(value);
            count++;
        }
    }

    /** Reduces native delta sums, or the differences of successive cumulative measurements. */
    public static DatasourceQueryData evaluate(String name, String unit, List<SchemaData> frames, Window requested,
                                               MetricCounterHistory history, int limit) {
        record Operand(SchemaData frame, Submission submission) { }

        Map<Map<String, String>, List<Operand>> operands = new LinkedHashMap<>();
        for (var frame : frames) {
            var labels = new LinkedHashMap<>(frame.getSchema().getLabels());
            var submission = Submission.from(labels);
            labels.remove(SUBMISSION);
            operands.computeIfAbsent(labels, ignored -> new ArrayList<>()).add(new Operand(frame, submission));
        }
        String sourceUnit = history != null && history.histogramCount() ? "1" : unit;
        String resultUnit = "count".equals(requested.space()) ? "1" : requested.rate() && sourceUnit != null ? sourceUnit + "/s" : sourceUnit;
        var fields = List.of(new MetricField("__ts__", "time", null), new MetricField(name, "number", resultUnit));
        List<SchemaData> output = new ArrayList<>();
        for (var entry : operands.entrySet()) {
            // A rate from another displayed group must not change this group's effective resolution.
            int floor = requested.rate() ? entry.getValue().stream().map(Operand::submission).filter(Submission::rate)
                    .mapToInt(Submission::seconds).max().orElse(0) : 0;
            var window = new Window(requested.end(), Math.max(floor, requested.seconds()), requested.rate(), requested.space());
            var group = new Group();
            for (var operand : entry.getValue()) {
                accumulate(operand.frame(), group, window, operand.submission(), history);
            }
            if (!group.buckets.isEmpty() && output.size() < limit) {
                output.add(frame(group, entry.getKey(), fields, window));
            }
        }
        return new DatasourceQueryData("otlp-metric-type", 200, null, output);
    }

    private static void accumulate(SchemaData frame, Group group, Window window, Submission submission,
                                   MetricCounterHistory history) {
        var sums = new TreeMap<Long, Sum>();
        String stream = frame.getSchema().getMeta().get("metricStreamId");
        var previous = history == null ? null : history.predecessors().get(stream);
        for (var row : frame.getData()) {
            if (row[1] == null) {
                previous = null;
                continue;
            }
            double current = ((Number) row[1]).doubleValue();
            long tick = ((Number) row[0]).longValue();
            BigInteger value;
            if (history == null) {
                value = MetricBinary64.units(current);
            } else {
                var sample = new MetricCounterHistory.Sample(stream, tick, current);
                value = history.delta(previous, sample);
                previous = sample;
                if (value == null) {
                    continue;
                }
            }
            sums.computeIfAbsent(window.bucket(tick), ignored -> new Sum()).add(value);
            group.newest = Math.max(group.newest, tick);
        }
        sums.forEach((bucket, sum) -> {
            long divisor = denominator(sum.count, submission, window, bucket);
            group.buckets.computeIfAbsent(bucket, ignored -> new MetricTypeReduction(window.space())).accept(sum.units, divisor);
        });
    }

    private static long denominator(int samples, Submission submission, Window window, long bucket) {
        if (!window.rate()) {
            if (submission.rate() && submission.seconds() == 0) { throw unavailable(); }
            return 1;
        }
        if (submission.rate() && submission.seconds() == 0) { return samples; }
        if (!submission.rate() && window.seconds() <= submission.seconds()) { return 1; }
        boolean partial = submission.rate() && bucket == window.bucket(window.end()) && window.end() > bucket;
        return partial ? (long) samples * submission.seconds() : window.seconds();
    }

    private static SchemaData frame(Group group, Map<String, String> labels, List<MetricField> fields, Window window) {
        if (group.buckets.size() > MAX_POINTS) { throw unavailable(); }
        List<Object[]> rows = new ArrayList<>();
        List<String> gaps = new ArrayList<>();
        for (var entry : group.buckets.entrySet()) {
            if (!rows.isEmpty()) {
                long next = (long) rows.getLast()[0] + 1000L * window.seconds();
                if (next < entry.getKey()) { gaps.add(Long.toString(next)); }
            }
            rows.add(new Object[]{entry.getKey(), entry.getValue().value()});
        }
        var meta = new LinkedHashMap<String, String>();
        meta.put(LAST_OBSERVATION, Long.toString(group.newest));
        if (!gaps.isEmpty()) { meta.put("rollupGapStarts", String.join(",", gaps)); }
        return new SchemaData(new MetricSchema(fields, labels, meta), rows);
    }

    private static TelemetryStorageUnavailableException unavailable() {
        return new TelemetryStorageUnavailableException();
    }
}
