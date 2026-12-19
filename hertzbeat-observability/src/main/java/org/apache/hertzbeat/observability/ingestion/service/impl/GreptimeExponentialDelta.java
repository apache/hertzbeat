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

import com.google.protobuf.InvalidProtocolBufferException;
import io.grpc.Status;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceResponse;
import io.opentelemetry.proto.metrics.v1.AggregationTemporality;
import io.opentelemetry.proto.metrics.v1.DataPointFlags;
import io.opentelemetry.proto.metrics.v1.ExponentialHistogramDataPoint;
import io.opentelemetry.proto.metrics.v1.Metric;
import java.util.regex.Pattern;
import org.apache.hertzbeat.observability.ingestion.semantic.DatadogSketchOrigin;

/** Keep raw delta bucket boundaries exact on the Greptime native histogram storage profile. */
record GreptimeExponentialDelta(ExportMetricsServiceRequest request, long rejected, long forwardedPoints) {
    private static final String SCALE_REJECTION = "Native exponential delta histogram buckets require a scale from -4 through 8.";
    private static final Pattern CUMULATIVE_ONLY = Pattern.compile(
            "metric `[^`\\r\\n]+` uses delta OTLP exponential histograms; only cumulative temporality is supported");

    static boolean isCumulativeOnlyRejection(byte[] body) {
        if (body == null || body.length == 0 || body.length > 4096) {
            return false;
        }
        try {
            var error = com.google.rpc.Status.parseFrom(body);
            return error.getCode() == Status.Code.INVALID_ARGUMENT.value() && CUMULATIVE_ONLY.matcher(error.getMessage()).matches();
        } catch (InvalidProtocolBufferException ignored) {
            return false;
        }
    }

    static GreptimeExponentialDelta prepare(ExportMetricsServiceRequest input) {
        ExportMetricsServiceRequest.Builder accepted = null;
        long total = 0;
        long rejected = 0;
        for (int r = 0; r < input.getResourceMetricsCount(); r++) {
            var resource = input.getResourceMetrics(r);
            for (int s = 0; s < resource.getScopeMetricsCount(); s++) {
                var scope = resource.getScopeMetrics(s);
                // Remove rejected families in reverse order to preserve the indexes and ordering of siblings.
                for (int m = scope.getMetricsCount() - 1; m >= 0; m--) {
                    var metric = scope.getMetrics(m);
                    total += dataPoints(metric);
                    var histogram = metric.getExponentialHistogram();
                    if (histogram.getAggregationTemporality() != AggregationTemporality.AGGREGATION_TEMPORALITY_DELTA) {
                        continue;
                    }
                    var qualified = DatadogSketchOrigin.prepare(scope.getScope().getName(), histogram);
                    if (qualified == histogram && histogram.getDataPointsList().stream().noneMatch(GreptimeExponentialDelta::unsupportedScale)) {
                        continue;
                    }
                    if (accepted == null) {
                        accepted = input.toBuilder();
                    }
                    var retained = qualified.getDataPointsList().stream().filter(point -> !unsupportedScale(point)).toList();
                    rejected += histogram.getDataPointsCount() - retained.size();
                    var target = accepted.getResourceMetricsBuilder(r).getScopeMetricsBuilder(s);
                    if (retained.isEmpty()) {
                        target.removeMetrics(m);
                    } else {
                        target.getMetricsBuilder(m).getExponentialHistogramBuilder().clearDataPoints().addAllDataPoints(retained);
                    }
                }
            }
        }
        if (rejected > 0 && rejected == total) {
            throw Status.INVALID_ARGUMENT.withDescription(SCALE_REJECTION).asRuntimeException();
        }
        return new GreptimeExponentialDelta(accepted == null ? input : accepted.build(), rejected, total - rejected);
    }

    private static int dataPoints(Metric metric) {
        return switch (metric.getDataCase()) {
            case GAUGE -> metric.getGauge().getDataPointsCount();
            case SUM -> metric.getSum().getDataPointsCount();
            case HISTOGRAM -> metric.getHistogram().getDataPointsCount();
            case EXPONENTIAL_HISTOGRAM -> metric.getExponentialHistogram().getDataPointsCount();
            case SUMMARY -> metric.getSummary().getDataPointsCount();
            case DATA_NOT_SET -> 0;
        };
    }

    static boolean hasRecordedValue(ExponentialHistogramDataPoint point) {
        return (point.getFlags() & DataPointFlags.DATA_POINT_FLAGS_NO_RECORDED_VALUE_MASK_VALUE) == 0;
    }

    private static boolean unsupportedScale(ExponentialHistogramDataPoint point) {
        return hasRecordedValue(point) && (point.getScale() < -4 || point.getScale() > 8);
    }

    ExportMetricsServiceResponse acknowledge(ExportMetricsServiceResponse upstream) {
        var partial = upstream.getPartialSuccess();
        long upstreamRejected = partial.getRejectedDataPoints();
        if (upstreamRejected < 0 || upstreamRejected > forwardedPoints) {
            throw Status.INTERNAL.withDescription("Invalid OTLP rejected data point count.").asRuntimeException();
        }
        if (rejected == 0) {
            return upstream;
        }
        String reason = partial.getErrorMessage().isEmpty() ? SCALE_REJECTION : SCALE_REJECTION + " " + partial.getErrorMessage();
        return upstream.toBuilder().setPartialSuccess(partial.toBuilder()
                .setRejectedDataPoints(upstreamRejected + rejected).setErrorMessage(reason)).build();
    }
}
