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

package org.apache.hertzbeat.observability.ingestion.service.impl;

import io.grpc.Status;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceResponse;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.NumberDataPoint;
import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;
import java.util.stream.Collectors;
import org.apache.hertzbeat.observability.metrics.governance.MetricGovernance;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.MetricReceiptKeys;

/** Classify external gauge and sum timestamps at submission, before native and evidence writes. */
record HistoricalMetricBatch(ExportMetricsServiceRequest request, long rejected, String reason) {
    private enum Age {
        CURRENT(""), HISTORICAL("Historical ingestion is disabled for points older than one hour."),
        FUTURE("Metric timestamps exceed ten minutes in the future."), EXPIRED("Metric timestamps exceed native retention.");

        private final String reason;

        Age(String reason) {
            this.reason = reason;
        }
    }

    private record Bounds(long historical, long newest, long oldest, boolean instantExpiry) {
        Age age(NumberDataPoint point) {
            long timestamp = point.getTimeUnixNano();
            if (Long.compareUnsigned(timestamp, newest) > 0) {
                return Age.FUTURE;
            }
            if (instantExpiry || Long.compareUnsigned(timestamp, oldest) < 0) {
                return Age.EXPIRED;
            }
            // Zero is unspecified for the per-instrument historical toggle. Native scalar storage places it at the epoch.
            return timestamp != 0 && Long.compareUnsigned(timestamp, historical) < 0 ? Age.HISTORICAL : Age.CURRENT;
        }
    }

    static HistoricalMetricBatch prepare(ExportMetricsServiceRequest input, String workspace, Instant submitted,
                                         MetricGovernance policy, LongSupplier retention) {
        var metrics = input.getResourceMetricsList().stream().flatMap(resource -> resource.getScopeMetricsList().stream())
                .flatMap(scope -> scope.getMetricsList().stream()).filter(metric -> !points(metric).isEmpty()).toList();
        if (metrics.isEmpty()) {
            return new HistoricalMetricBatch(input, 0, "");
        }
        long now = TimeUnit.SECONDS.toNanos(submitted.getEpochSecond()) + submitted.getNano();
        Bounds bounds;
        try {
            long period = retention.getAsLong();
            bounds = new Bounds(Math.max(0, now - TimeUnit.HOURS.toNanos(1)), now + TimeUnit.MINUTES.toNanos(10),
                    Math.max(0, now - period), period == 0);
        } catch (RuntimeException unavailable) {
            throw Status.UNAVAILABLE.withDescription("Metric retention unavailable.").withCause(unavailable).asRuntimeException();
        }
        Set<String> candidates = new HashSet<>();
        boolean outside = false;
        for (Metric metric : metrics) {
            boolean historical = false;
            for (NumberDataPoint point : points(metric)) {
                Age age = bounds.age(point);
                historical |= age == Age.HISTORICAL;
                outside |= age == Age.FUTURE || age == Age.EXPIRED;
            }
            if (historical) {
                candidates.add(MetricReceiptKeys.historicalKey(metric));
            }
        }
        Map<String, String> settings;
        try {
            settings = candidates.isEmpty() ? Map.of() : policy.settings(workspace, MetricGovernance.HISTORICAL, candidates);
        } catch (RuntimeException unavailable) {
            throw Status.UNAVAILABLE.withDescription("Historical metric policy unavailable.").withCause(unavailable).asRuntimeException();
        }
        if (!outside && !settings.containsValue(MetricGovernance.DISABLE)) {
            return new HistoricalMetricBatch(input, 0, "");
        }
        return filter(input, bounds, settings);
    }

    private static HistoricalMetricBatch filter(ExportMetricsServiceRequest input, Bounds bounds, Map<String, String> settings) {
        var retained = input.toBuilder();
        var counts = new EnumMap<Age, Long>(Age.class);
        for (var resource : retained.getResourceMetricsBuilderList()) {
            for (var scope : resource.getScopeMetricsBuilderList()) {
                for (int i = scope.getMetricsCount() - 1; i >= 0; i--) {
                    var metric = scope.getMetrics(i);
                    var source = points(metric);
                    if (source.isEmpty()) {
                        continue;
                    }
                    boolean disabled = !settings.isEmpty() && MetricGovernance.DISABLE.equals(settings.get(MetricReceiptKeys.historicalKey(metric)));
                    var keep = new ArrayList<NumberDataPoint>(source.size());
                    for (NumberDataPoint point : source) {
                        Age age = bounds.age(point);
                        if (age == Age.CURRENT || (age == Age.HISTORICAL && !disabled)) {
                            keep.add(point);
                        } else {
                            counts.merge(age, 1L, Long::sum);
                        }
                    }
                    if (keep.isEmpty()) {
                        scope.removeMetrics(i);
                    } else if (keep.size() < source.size()) {
                        var builder = scope.getMetricsBuilder(i);
                        if (metric.hasGauge()) {
                            builder.getGaugeBuilder().clearDataPoints().addAllDataPoints(keep);
                        } else {
                            builder.getSumBuilder().clearDataPoints().addAllDataPoints(keep);
                        }
                    }
                }
            }
        }
        return new HistoricalMetricBatch(retained.build(), counts.values().stream().mapToLong(Long::longValue).sum(),
                counts.keySet().stream().map(age -> age.reason).collect(Collectors.joining(" ")));
    }

    private static List<NumberDataPoint> points(Metric metric) {
        return metric.hasGauge() ? metric.getGauge().getDataPointsList() : metric.getSum().getDataPointsList();
    }

    ExportMetricsServiceResponse acknowledge(ExportMetricsServiceResponse response) {
        if (rejected == 0) {
            return response;
        }
        var partial = response.getPartialSuccess();
        return response.toBuilder().setPartialSuccess(partial.toBuilder().setRejectedDataPoints(rejected + partial.getRejectedDataPoints())
                .setErrorMessage((reason + " " + partial.getErrorMessage()).strip())).build();
    }
}
