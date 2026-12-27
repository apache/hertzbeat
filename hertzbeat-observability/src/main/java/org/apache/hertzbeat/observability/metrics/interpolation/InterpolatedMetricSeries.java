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

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricField;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.query.MetricInterpolation;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;

/** Aligns bounded physical streams before reducing the requested label groups. */
public final class InterpolatedMetricSeries {
    static final String LAST_OBSERVED = "interpolationLastObservedAt";
    private static final int MAX_POINTS = 1200;
    private static final int MAX_STREAMS = 32;

    private InterpolatedMetricSeries() { }

    /** Zero width keeps raw observation times. A positive width bins each stream before alignment. */
    public record Window(long start, long end, long width, long origin, String timeAggregation) {
        long bucket(long time) {
            return width == 0 ? time : origin + Math.floorDiv(time - origin, width) * width;
        }

        boolean contains(long time) {
            return time >= start && time <= end;
        }
    }

    private record Sample(double value, char origin) { }

    private record Stream(Map<String, String> labels, NavigableMap<Long, InterpolationReducer> buckets) { }

    /** Emits one origin code per finite output sample and a break for each interior unfilled gap. */
    public static DatasourceQueryData evaluate(List<SchemaData> frames, MetricInterpolation spec, Window window,
                                              String space, String metric, String unit, String instrumentType) {
        var streams = new LinkedHashMap<String, Stream>();
        var ticks = new TreeSet<Long>();
        var lastObserved = new HashMap<Map<String, String>, Long>();
        for (var frame : frames) {
            String id = frame.getSchema().getMeta().get("metricStreamId");
            var labels = frame.getSchema().getLabels();
            var stream = streams.computeIfAbsent(id, ignored -> new Stream(labels, new TreeMap<>()));
            if (id == null || !labels.equals(stream.labels()) || streams.size() > MAX_STREAMS) { throw unavailable(); }
            for (var row : frame.getData()) {
                long time = ((Number) row[0]).longValue();
                long tick = window.bucket(time);
                if (window.contains(time)) {
                    ticks.add(tick);
                    if (row[1] != null) { lastObserved.merge(labels, time, Math::max); }
                } else if (tick >= window.bucket(window.start()) && tick <= window.bucket(window.end())) {
                    // A clipped edge bucket belongs exclusively to observations in the selected window.
                    continue;
                }
                var samples = stream.buckets().computeIfAbsent(tick, ignored -> new InterpolationReducer(window.timeAggregation()));
                if (row[1] != null) { samples.accept(((Number) row[1]).doubleValue()); }
            }
        }
        var output = new ArrayList<SchemaData>();
        if (!lastObserved.isEmpty()) {
            var effective = effectiveMethod(spec, instrumentType);
            if (spec.defaultZero()) {
                if (window.width() <= 0 || (window.bucket(window.end()) - window.bucket(window.start())) / window.width() >= MAX_POINTS) {
                    throw unavailable();
                }
                for (long t = window.bucket(window.start()); t <= window.end(); t += window.width()) { ticks.add(t); }
            }
            if (ticks.size() > MAX_POINTS) { throw unavailable(); }
            var groups = streams.values().stream().collect(Collectors.groupingBy(Stream::labels, LinkedHashMap::new, Collectors.toList()));
            groups.forEach((labels, group) -> {
                if (!spec.defaultZero() || lastObserved.containsKey(labels)) {
                    var frame = group(effective, window, space, metric, unit, ticks, labels, group);
                    if (!frame.getData().isEmpty()) {
                        Long last = lastObserved.get(labels);
                        if (last != null) { frame.getSchema().getMeta().put(LAST_OBSERVED, last.toString()); }
                        output.add(frame);
                    }
                }
            });
        }
        return new DatasourceQueryData("otlp-interpolation", 200, null, output);
    }

    private static MetricInterpolation effectiveMethod(MetricInterpolation spec, String instrumentType) {
        if (!"auto".equals(spec.method()) || "gauge".equals(instrumentType)) { return spec; }
        if ("counter".equals(instrumentType) || "updown_counter".equals(instrumentType)) {
            return new MetricInterpolation("null", spec.seconds(), true);
        }
        throw unavailable();
    }

    private static SchemaData group(MetricInterpolation spec, Window window, String space, String metric, String unit,
                                    TreeSet<Long> ticks, Map<String, String> labels, List<Stream> streams) {
        var data = new ArrayList<Object[]>();
        var origins = new StringBuilder();
        var gaps = new ArrayList<String>();
        Long gap = null;
        for (long tick : ticks) {
            var aggregate = new InterpolationReducer(space);
            char origin = 0;
            boolean blocked = false;
            for (var stream : streams) {
                var sample = sample(stream.buckets(), tick, spec);
                if (sample == null) { continue; }
                if (!Double.isFinite(sample.value())) {
                    blocked = true;
                    continue;
                }
                aggregate.accept(sample.value());
                origin = origin == 0 || origin == sample.origin() ? sample.origin() : 'M';
            }
            double value = aggregate.result();
            if (Double.isNaN(value) && spec.defaultZero() && !blocked) {
                value = 0;
                origin = 'D';
            }
            if (Double.isFinite(value)) {
                if (window.width() > 0 && !data.isEmpty()) {
                    long nextBucket = (long) data.getLast()[0] + window.width();
                    if (nextBucket < tick) { gap = nextBucket; }
                }
                if (gap != null) {
                    gaps.add(gap.toString());
                    gap = null;
                }
                data.add(new Object[]{tick, value});
                origins.append(origin);
            } else if (!data.isEmpty() && gap == null) {
                gap = tick;
            }
        }
        var meta = new LinkedHashMap<String, String>();
        meta.put("interpolationOrigins", origins.toString());
        if (!gaps.isEmpty()) { meta.put("rollupGapStarts", String.join(",", gaps)); }
        var fields = List.of(new MetricField("__ts__", "time", null), new MetricField(metric, "number", unit));
        return new SchemaData(new MetricSchema(fields, labels, meta), data);
    }

    private static Sample sample(NavigableMap<Long, InterpolationReducer> buckets, long time, MetricInterpolation spec) {
        var before = buckets.floorEntry(time);
        if (before == null) { return null; }
        double value = before.getValue().result();
        long elapsed = time - before.getKey();
        if (elapsed == 0) { return new Sample(value, 'O'); }
        if (elapsed > spec.seconds() * 1000L || "null".equals(spec.method())) { return null; }
        if (!Double.isFinite(value)) { return new Sample(Double.NaN, 'O'); }
        if ("last".equals(spec.method())) { return new Sample(value, 'H'); }
        if ("zero".equals(spec.method())) { return new Sample(0, 'Z'); }
        var after = buckets.higherEntry(time);
        if (after != null && after.getKey() - before.getKey() <= spec.seconds() * 1000L) {
            double next = after.getValue().result();
            if (!Double.isFinite(next)) { return null; }
            return new Sample(InterpolationReducer.linear(value, next, elapsed, after.getKey() - before.getKey()), 'L');
        }
        return "auto".equals(spec.method()) ? new Sample(value, 'H') : null;
    }

    private static TelemetryStorageUnavailableException unavailable() {
        return new TelemetryStorageUnavailableException();
    }
}
