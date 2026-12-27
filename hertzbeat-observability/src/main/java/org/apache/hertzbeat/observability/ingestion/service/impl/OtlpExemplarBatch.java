/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.ingestion.service.impl;

import com.google.protobuf.ByteString;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.metrics.v1.AggregationTemporality;
import io.opentelemetry.proto.metrics.v1.DataPointFlags;
import io.opentelemetry.proto.metrics.v1.Exemplar;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.NumberDataPoint;
import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.Consumer;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpMetricSemanticLabels;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes;

/** Separate recorded observations from their metric payload after enrichment and redaction. */
record OtlpExemplarBatch(ExportMetricsServiceRequest metrics, List<Point> points) {
    private static final Set<String> ADDITIONAL_RESOURCE_TAGS = Set.of("service.version", "cloud.availability_zone",
            "cloud.region", "container.name", "deployment.environment", "k8s.cronjob.name", "k8s.daemonset.name",
            "k8s.deployment.name", "k8s.job.name", "k8s.replicaset.name", "k8s.statefulset.name");

    record Point(String instrument, String kind, String unit, Map<String, String> resource, List<KeyValue> attributes, long time,
                 List<Double> bounds, boolean hasSum, List<Exemplar> observations) {
        String labels() {
            var labels = new TreeMap<>(resource);
            attributes.forEach(kv -> addLabel(labels, kv));
            return JsonUtil.toJson(labels);
        }
    }

    static OtlpExemplarBatch separate(ExportMetricsServiceRequest request) {
        var forwarded = request.toBuilder();
        List<Point> points = new ArrayList<>();
        boolean changed = false;
        for (int r = 0; r < request.getResourceMetricsCount(); r++) {
            var resource = request.getResourceMetrics(r);
            for (int s = 0; s < resource.getScopeMetricsCount(); s++) {
                var scope = resource.getScopeMetrics(s);
                for (int m = 0; m < scope.getMetricsCount(); m++) {
                    var metric = scope.getMetrics(m);
                    if (!hasExemplars(metric)) {
                        continue;
                    }
                    var stripped = forwarded.getResourceMetricsBuilder(r).getScopeMetricsBuilder(s).getMetricsBuilder(m);
                    collect(metric, stripped, resourceLabels(resource.getResource().getAttributesList()), points);
                    changed = true;
                }
            }
        }
        return new OtlpExemplarBatch(changed ? forwarded.build() : request, points);
    }

    private static boolean hasExemplars(Metric metric) {
        return switch (metric.getDataCase()) {
            case GAUGE -> metric.getGauge().getDataPointsList().stream().anyMatch(p -> p.getExemplarsCount() > 0);
            case SUM -> metric.getSum().getDataPointsList().stream().anyMatch(p -> p.getExemplarsCount() > 0);
            case HISTOGRAM -> metric.getHistogram().getDataPointsList().stream().anyMatch(p -> p.getExemplarsCount() > 0);
            case EXPONENTIAL_HISTOGRAM -> metric.getExponentialHistogram().getDataPointsList().stream().anyMatch(p -> p.getExemplarsCount() > 0);
            default -> false;
        };
    }

    private static void collect(Metric metric, Metric.Builder stripped, Map<String, String> resource, List<Point> points) {
        switch (metric.getDataCase()) {
            case GAUGE -> numbers(metric, "gauge", resource, metric.getGauge().getDataPointsList(),
                    i -> stripped.getGaugeBuilder().getDataPointsBuilder(i).clearExemplars(), points);
            case SUM -> {
                var sum = metric.getSum();
                temporality(resource, sum.getAggregationTemporality());
                numbers(metric, sum.getIsMonotonic() ? "counter" : "updowncounter", resource, sum.getDataPointsList(),
                        i -> stripped.getSumBuilder().getDataPointsBuilder(i).clearExemplars(), points);
            }
            case HISTOGRAM -> {
                var histogram = metric.getHistogram();
                temporality(resource, histogram.getAggregationTemporality());
                for (int i = 0; i < histogram.getDataPointsCount(); i++) {
                    var p = histogram.getDataPoints(i);
                    if (p.getExemplarsCount() > 0) {
                        add(points, metric, "histogram", resource, p.getAttributesList(), p.getTimeUnixNano(), p.getFlags(),
                                p.getExplicitBoundsList(), p.hasSum(), p.getExemplarsList());
                        stripped.getHistogramBuilder().getDataPointsBuilder(i).clearExemplars();
                    }
                }
            }
            case EXPONENTIAL_HISTOGRAM -> {
                var histogram = metric.getExponentialHistogram();
                temporality(resource, histogram.getAggregationTemporality());
                for (int i = 0; i < histogram.getDataPointsCount(); i++) {
                    var p = histogram.getDataPoints(i);
                    if (p.getExemplarsCount() > 0) {
                        add(points, metric, "exponential_histogram", resource, p.getAttributesList(), p.getTimeUnixNano(), p.getFlags(),
                                List.of(), p.hasSum(), p.getExemplarsList());
                        stripped.getExponentialHistogramBuilder().getDataPointsBuilder(i).clearExemplars();
                    }
                }
            }
            default -> { }
        }
    }

    private static void numbers(Metric metric, String kind, Map<String, String> resource, List<NumberDataPoint> data,
                                Consumer<Integer> clear, List<Point> points) {
        for (int i = 0; i < data.size(); i++) {
            var p = data.get(i);
            if (p.getExemplarsCount() > 0) {
                if (p.hasAsInt() || p.hasAsDouble()) {
                    add(points, metric, kind, resource, p.getAttributesList(), p.getTimeUnixNano(), p.getFlags(),
                            List.of(), false, p.getExemplarsList());
                }
                clear.accept(i);
            }
        }
    }

    private static void add(List<Point> points, Metric metric, String kind, Map<String, String> resource, List<KeyValue> attributes,
                            long time, int flags, List<Double> bounds, boolean hasSum, List<Exemplar> observations) {
        if ((flags & DataPointFlags.DATA_POINT_FLAGS_NO_RECORDED_VALUE_MASK_VALUE) != 0) {
            return;
        }
        points.add(new Point(metric.getName(), kind, metric.getUnit().strip(), resource, attributes, time, bounds, hasSum, observations));
    }

    static Map<String, String> resourceLabels(List<KeyValue> attributes) {
        Map<String, String> labels = new TreeMap<>();
        for (var kv : attributes) {
            if (OtlpResourceSemanticAttributes.GREPTIME_METRIC_PROMOTED_RESOURCE_KEYS.contains(kv.getKey())
                    || ADDITIONAL_RESOURCE_TAGS.contains(kv.getKey())) {
                addLabel(labels, kv);
            }
        }
        if (labels.containsKey("service_name")) {
            String namespace = labels.getOrDefault("service_namespace", "");
            labels.put("job", (namespace.isEmpty() ? "" : namespace + "/") + labels.get("service_name"));
        }
        if (labels.containsKey("service_instance_id")) {
            labels.put("instance", labels.get("service_instance_id"));
        }
        return labels;
    }

    private static void addLabel(Map<String, String> labels, KeyValue kv) {
        if (!OtlpMetricSemanticLabels.isWorkspaceIdentifier(kv.getKey())) {
            addNativeLabel(labels, kv);
        }
    }

    static void addNativeLabel(Map<String, String> labels, KeyValue kv) {
        AnyValue value = kv.getValue();
        String text = switch (value.getValueCase()) {
            case STRING_VALUE -> value.getStringValue();
            case INT_VALUE -> Long.toString(value.getIntValue());
            case BOOL_VALUE -> Boolean.toString(value.getBoolValue());
            case DOUBLE_VALUE -> nativeDoubleLabel(value.getDoubleValue());
            default -> null;
        };
        if (text != null && !kv.getKey().isEmpty()) {
            String key = kv.getKey().replaceAll("[^a-zA-Z0-9]", "_");
            if (Character.isDigit(key.charAt(0))) {
                key = "key_" + key;
            } else if (key.startsWith("_") && !key.startsWith("__")) {
                key = "key" + key;
            }
            labels.put(key, text);
        }
    }

    private static void temporality(Map<String, String> labels, AggregationTemporality temporality) {
        if (temporality == AggregationTemporality.AGGREGATION_TEMPORALITY_DELTA) {
            labels.put("otlp_aggregation_temporality", "delta");
        }
    }

    private static String nativeDoubleLabel(double value) {
        if (!Double.isFinite(value) || value == 0) {
            return numericLabel(value);
        }
        // Greptime formats the shortest round-tripping decimal, rounding halfway magnitudes up.
        // Java chooses even ties and may use two significant digits where one suffices.
        var shortest = BigDecimal.valueOf(value).stripTrailingZeros();
        var exact = new BigDecimal(value);
        if (shortest.precision() == 2) {
            var oneDigit = exact.round(new MathContext(1, RoundingMode.HALF_UP));
            if (oneDigit.doubleValue() == value) {
                return oneDigit.toPlainString();
            }
        }
        var nearest = exact.round(new MathContext(shortest.precision(), RoundingMode.HALF_UP));
        return (nearest.doubleValue() == value ? nearest : shortest).stripTrailingZeros().toPlainString();
    }

    static String numericLabel(double value) {
        if (Double.doubleToRawLongBits(value) == Long.MIN_VALUE) {
            return "-0";
        }
        if (Double.isInfinite(value)) {
            return value > 0 ? "inf" : "-inf";
        }
        return Double.isNaN(value) ? "NaN" : BigDecimal.valueOf(value).stripTrailingZeros().toPlainString();
    }

    static String id(ByteString bytes, int size) {
        if (bytes.size() != size) {
            return null;
        }
        String hex = HexFormat.of().formatHex(bytes.toByteArray());
        return hex.chars().allMatch(ch -> ch == '0') ? null : hex;
    }
}
