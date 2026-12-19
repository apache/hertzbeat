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

import java.util.ArrayList;
import java.util.HashMap;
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

/** Time-weights measured physical gauges in each fixed bucket before summing across tags. */
public final class MetricWeightedGauge {
    public static final String PREFIX = "rollup_weighted_v1:";
    private static final String AUTOMATIC = "rollup_auto_weighted_v1:";

    /** Explicit formulas and newly authored sources share the reduction but have different eligibility contracts. */
    public record Request(String temporal, boolean automatic) { }

    public static Request read(String control) {
        if (control == null) { return null; }
        if (control.startsWith(AUTOMATIC)) { return new Request(control.substring(AUTOMATIC.length()), true); }
        return control.startsWith(PREFIX) ? new Request(control.substring(PREFIX.length()), false) : null;
    }

    private MetricWeightedGauge() { }

    /** Only a spatial sum of per-stream time averages has the weighted gauge interpretation. */
    public static int seconds(String temporal, String step, String space) {
        if (!"sum".equalsIgnoreCase(space)) { throw new ObservabilityQueryRequestException(); }
        if ("raw".equals(temporal) || temporal.startsWith("rollup_avg_")) {
            return MetricTypeBuckets.seconds(temporal, step);
        }
        if (temporal.startsWith(MetricRollupPlan.PREFIX)) {
            var plan = MetricRollupPlan.parse(temporal);
            if ("fixed".equals(plan.mode()) && "avg".equals(plan.aggregation()) && plan.layers().isEmpty()) {
                return plan.intervalSeconds();
            }
        }
        throw new ObservabilityQueryRequestException();
    }

    private static final class Group {
        final TreeMap<Long, MetricTypeReduction> buckets = new TreeMap<>();
        long cadence;
        long last;
    }

    /** Receives bounded, ordered observations from complete physical streams, including stored missing values. */
    public static DatasourceQueryData evaluate(String metric, String unit, List<SchemaData> frames, int seconds,
                                               boolean groupBySubmission, int limit) {
        long width = seconds * 1000L;
        var groups = new LinkedHashMap<Map<String, String>, Group>();
        for (var frame : frames) {
            var labels = new LinkedHashMap<>(frame.getSchema().getLabels());
            String declaration = labels.get(MetricTypeBuckets.SUBMISSION);
            if (!groupBySubmission) { labels.remove(MetricTypeBuckets.SUBMISSION); }
            var group = groups.computeIfAbsent(labels, ignored -> new Group());
            addStream(group, frame, declaration, width);
        }
        List<MetricField> fields = List.of(new MetricField("__ts__", "time", null), new MetricField(metric, "number", unit));
        List<SchemaData> result = new ArrayList<>();
        for (var entry : groups.entrySet()) {
            if (!entry.getValue().buckets.isEmpty() && result.size() < limit) {
                result.add(frame(fields, entry.getKey(), entry.getValue(), width));
            }
        }
        return new DatasourceQueryData("otlp-weighted-gauge", 200, null, result);
    }

    private static void addStream(Group group, SchemaData frame, String declaration, long width) {
        if (frame.getData().stream().noneMatch(point -> point[1] != null)) { return; }
        long interval = MetricGaugeCadence.intervalMillis(declaration);
        // The declaration is a native tag. Redeclaring a measurement can create a second physical row.
        if (interval == 0 || group.cadence != 0 && group.cadence != interval) {
            throw new TelemetryStorageUnavailableException();
        }
        group.cadence = interval;
        long phase = -1;
        for (var point : frame.getData()) {
            if (point[1] == null) { continue; }
            long tick = ((Number) point[0]).longValue();
            long offset = Math.floorMod(tick, interval);
            if (phase >= 0 && offset != phase) { throw new TelemetryStorageUnavailableException(); }
            phase = offset;
            long bucket = tick - Math.floorMod(tick, width);
            // Count the stream's scheduled slots in this full graph bucket, including for non-divisible widths.
            long firstOffset = Math.floorMod(phase - bucket, interval);
            long slots = 1 + (width - 1 - firstOffset) / interval;
            var sum = group.buckets.computeIfAbsent(bucket, ignored -> new MetricTypeReduction("sum"));
            sum.accept(MetricBinary64.units(((Number) point[1]).doubleValue()), slots);
            group.last = Math.max(group.last, tick);
        }
    }

    private static SchemaData frame(List<MetricField> fields, Map<String, String> labels, Group group, long width) {
        if (group.buckets.size() > 1200) { throw new TelemetryStorageUnavailableException(); }
        List<Object[]> rows = new ArrayList<>();
        List<String> gaps = new ArrayList<>();
        for (var bucket : group.buckets.entrySet()) {
            if (!rows.isEmpty()) {
                long next = (long) rows.getLast()[0] + width;
                if (bucket.getKey() > next) { gaps.add(Long.toString(next)); }
            }
            rows.add(new Object[]{bucket.getKey(), bucket.getValue().value()});
        }
        Map<String, String> meta = new HashMap<>();
        meta.put(MetricTypeBuckets.LAST_OBSERVATION, Long.toString(group.last));
        if (!gaps.isEmpty()) { meta.put("rollupGapStarts", String.join(",", gaps)); }
        return new SchemaData(new MetricSchema(fields, labels, meta), rows);
    }
}
