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

package org.apache.hertzbeat.observability.metrics.interpolation;

import java.math.BigInteger;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricField;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.metrics.rollup.MetricBinary64;

/** Computes changes between actual submissions before applying the graph's spatial aggregation. */
public final class ObservedMetricDifferences {
    private static final long MAX_SAFE_INTEGER = (1L << 53) - 1;

    private static final Pattern STREAM_ID = Pattern.compile("[a-f0-9]{64}");

    private static final Set<String> CHANGES = Set.of("diff", "monotonic_diff", "abs_diff", "per_second", "per_minute", "per_hour", "derivative", "dt");

    private ObservedMetricDifferences() { }

    public static boolean supports(String change) {
        return change != null && CHANGES.contains(change);
    }

    /** Existing difference callers retain their original two operations. */
    public static List<SchemaData> group(List<SchemaData> frames, String metric, String sourceUnit, String aggregation, boolean monotonic) {
        return group(frames, metric, sourceUnit, aggregation, monotonic ? "monotonic_diff" : "diff");
    }

    /** Uses one timeline per physical stream for rates and one union of measured timestamps for dt. */
    public static List<SchemaData> group(List<SchemaData> frames, String metric, String sourceUnit, String aggregation, String change) {
        if (!supports(change)) {
            throw new TelemetryStorageUnavailableException();
        }
        var groups = new LinkedHashMap<Map<String, String>, TreeMap<Long, InterpolationReducer>>();
        var streams = new HashSet<String>();
        var times = new TreeSet<Long>();
        for (var frame : frames) {
            var schema = frame.getSchema();
            var fields = schema.getFields();
            String stream = schema.getMeta().get("metricStreamId");
            if (stream == null || !STREAM_ID.matcher(stream).matches() || !streams.add(stream) || fields.size() != 2
                    || !"time".equals(fields.getFirst().getType()) || !"number".equals(fields.getLast().getType())
                    || !metric.equals(fields.getLast().getName()) || !Objects.equals(sourceUnit, outputUnit(change, aggregation, fields.getLast().getUnit()))) {
                throw new TelemetryStorageUnavailableException();
            }
            if ("dt".equals(change)) {
                long previous = Long.MIN_VALUE;
                for (Object[] point : frame.getData()) {
                    previous = measuredTime(point, previous);
                    times.add(previous);
                }
                continue;
            }
            var labels = new HashMap<>(schema.getLabels());
            labels.remove("__name__");
            addStream(groups.computeIfAbsent(labels, ignored -> new TreeMap<>()), frame, aggregation, change);
        }

        var fields = List.of(new MetricField("__ts__", "time", null), new MetricField(metric, "number", sourceUnit));
        if ("dt".equals(change)) {
            return elapsedFrame(fields, times);
        }
        var result = new ArrayList<SchemaData>();
        groups.forEach((labels, ticks) -> {
            var points = new ArrayList<Object[]>();
            ticks.forEach((time, bucket) -> {
                double value = bucket.graphValue();
                if (Double.isFinite(value)) {
                    points.add(new Object[]{time, value});
                }
            });
            if (!points.isEmpty()) {
                result.add(new SchemaData(new MetricSchema(fields, labels, Map.of()), points));
            }
        });
        return result;
    }

    private static String outputUnit(String change, String aggregation, String unit) {
        if ("dt".equals(change)) {
            return "s";
        }
        if ("count".equals(aggregation)) {
            return "1";
        }
        String period = switch (change) {
            case "per_second", "derivative" -> "s";
            case "per_minute" -> "min";
            case "per_hour" -> "h";
            default -> null;
        };
        if (unit == null || unit.isEmpty() || period == null) {
            return unit;
        }
        return (unit.contains("/") ? "(" + unit + ")" : unit) + "/" + period;
    }

    private static List<SchemaData> elapsedFrame(List<MetricField> fields, TreeSet<Long> times) {
        if (times.size() < 2) {
            return List.of();
        }
        var rows = new ArrayList<Object[]>(times.size() - 1);
        var iterator = times.iterator();
        long previous = iterator.next();
        while (iterator.hasNext()) {
            long time = iterator.next();
            rows.add(new Object[]{time, (time - previous) / 1000D});
            previous = time;
        }
        return List.of(new SchemaData(new MetricSchema(fields, Map.of(), Map.of()), rows));
    }

    private static long measuredTime(Object[] point, long previous) {
        if (point.length != 2 || !(point[0] instanceof Long time) || time <= previous
                || !(point[1] instanceof Number value) || !Double.isFinite(value.doubleValue())) {
            throw new TelemetryStorageUnavailableException();
        }
        return time;
    }

    private static void addStream(Map<Long, InterpolationReducer> ticks, SchemaData frame, String aggregation, String change) {
        long previousTime = Long.MIN_VALUE;
        double previous = Double.NaN;
        for (Object[] point : frame.getData()) {
            long time = measuredTime(point, previousTime);
            double current = ((Number) point[1]).doubleValue();
            if (previousTime != Long.MIN_VALUE) {
                double sample = change(change, current, previous, time - previousTime);
                if (Double.isFinite(sample)) {
                    ticks.computeIfAbsent(time, ignored -> new InterpolationReducer(aggregation)).accept(sample);
                }
            }
            previousTime = time;
            previous = current;
        }
    }

    private static double change(String operation, double current, double previous, long elapsedMillis) {
        double delta = current - previous;
        if ("diff".equals(operation) || "abs_diff".equals(operation)) {
            return delta;
        }
        if ("monotonic_diff".equals(operation)) {
            return delta > 0 ? delta : Double.NaN;
        }
        if (elapsedMillis <= 0 || elapsedMillis > MAX_SAFE_INTEGER) {
            return Double.NaN;
        }
        int periodMillis = switch (operation) {
            case "per_minute" -> 60_000;
            case "per_hour" -> 3_600_000;
            default -> 1000;
        };
        if (delta == 0 || elapsedMillis == periodMillis) {
            return delta;
        }
        double scaled = delta * periodMillis;
        // Integer readings with an exactly represented numerator need only the final division.
        if (Math.rint(current) == current && Math.rint(previous) == previous && Math.abs(scaled) <= MAX_SAFE_INTEGER) {
            return scaled / elapsedMillis;
        }
        var units = MetricBinary64.units(current).subtract(MetricBinary64.units(previous));
        double measured = MetricBinary64.rounded(units.multiply(BigInteger.valueOf(periodMillis)), BigInteger.valueOf(elapsedMillis));
        // A nonzero change that rounds below the output unit's range leaves a gap.
        return measured == 0 ? Double.NaN : measured;
    }
}
