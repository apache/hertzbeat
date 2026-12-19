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

import static io.opentelemetry.proto.metrics.v1.AggregationTemporality.AGGREGATION_TEMPORALITY_CUMULATIVE;
import static io.opentelemetry.proto.metrics.v1.AggregationTemporality.AGGREGATION_TEMPORALITY_DELTA;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsPartialSuccess;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceResponse;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.InstrumentationScope;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.metrics.v1.AggregationTemporality;
import io.opentelemetry.proto.metrics.v1.DataPointFlags;
import io.opentelemetry.proto.metrics.v1.Exemplar;
import io.opentelemetry.proto.metrics.v1.ExponentialHistogram;
import io.opentelemetry.proto.metrics.v1.ExponentialHistogramDataPoint;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.ResourceMetrics;
import io.opentelemetry.proto.metrics.v1.ScopeMetrics;
import java.util.List;
import org.apache.hertzbeat.observability.ingestion.semantic.DatadogSketchOrigin;
import org.junit.jupiter.api.Test;

class GreptimeExponentialDeltaTest {

    @Test
    void rejectsEntirelyUnsupportedRecordedIntervals() {
        var unsupported = metric("outside", AGGREGATION_TEMPORALITY_DELTA, List.of(point(-5), point(9)));
        var error = assertThrows(StatusRuntimeException.class, () -> GreptimeExponentialDelta.prepare(batch(unsupported)));
        assertEquals(Status.Code.INVALID_ARGUMENT, error.getStatus().getCode());
        assertTrue(error.getStatus().getDescription().contains("-4 through 8"));
    }

    @Test
    void preservesSupportedBoundariesStalenessAndCumulativeSiblings() {
        var low = point(-4);
        var high = point(8);
        var stale = point(12).toBuilder().setFlags(DataPointFlags.DATA_POINT_FLAGS_NO_RECORDED_VALUE_MASK_VALUE).build();
        var outside = metric("outside", AGGREGATION_TEMPORALITY_DELTA, List.of(point(9)));
        var mixed = metric("mixed", AGGREGATION_TEMPORALITY_DELTA, List.of(low, point(-5), high, stale));
        var cumulative = metric("cumulative", AGGREGATION_TEMPORALITY_CUMULATIVE, List.of(point(9)));
        var accepted = metric("mixed", AGGREGATION_TEMPORALITY_DELTA, List.of(low, high, stale));

        var result = GreptimeExponentialDelta.prepare(batch(outside, mixed, cumulative, outside));
        assertEquals(batch(accepted, cumulative), result.request());
        assertEquals(3, result.rejected());
        var partial = result.acknowledge(rejection(1));
        assertEquals(4, partial.getPartialSuccess().getRejectedDataPoints());
        assertTrue(partial.getPartialSuccess().getErrorMessage().contains("bucket mismatch"));
        assertTrue(partial.getPartialSuccess().getErrorMessage().contains("-4 through 8"));
        var untouched = batch(accepted, cumulative);
        assertSame(untouched, GreptimeExponentialDelta.prepare(untouched).request());
    }

    @Test
    void validatesProviderRejectionsAgainstPointsEvenWhenExemplarsArePresent() {
        var exemplar = point(8).toBuilder().addExemplars(Exemplar.getDefaultInstance()).build();
        var result = GreptimeExponentialDelta.prepare(batch(metric("wait", AGGREGATION_TEMPORALITY_DELTA, List.of(exemplar, point(9)))));
        for (long impossible : List.of(-1L, 2L, Long.MAX_VALUE)) {
            var error = assertThrows(StatusRuntimeException.class, () -> result.acknowledge(rejection(impossible)));
            assertEquals(Status.Code.INTERNAL, error.getStatus().getCode());
        }
    }

    @Test
    void qualifiesOnlyReceiverSketchDeclarationsOnRetainedPoints() {
        var key = "hertzbeat_metric_submission";
        var wire = KeyValue.newBuilder().setKey(key).setValue(AnyValue.newBuilder().setStringValue("distribution"));
        var reserved = wire.clone().setValue(AnyValue.newBuilder().setStringValue(DatadogSketchOrigin.ADMITTED));
        var ordinary = point(0);
        var marked = point(1).toBuilder().addAttributes(wire).build();
        var internal = point(2).toBuilder().addAttributes(reserved.clone().setKey("hertzbeat.metric-submission")).build();
        var stale = marked.toBuilder().setFlags(DataPointFlags.DATA_POINT_FLAGS_NO_RECORDED_VALUE_MASK_VALUE).build();
        var unsupported = marked.toBuilder().setScale(9).build();
        var input = metric("wire.sizes", AGGREGATION_TEMPORALITY_DELTA, List.of(ordinary, marked, internal, stale, unsupported));
        var request = batch(input).toBuilder();
        var resource = request.getResourceMetricsBuilder(0);
        resource.addScopeMetrics(resource.getScopeMetrics(0).toBuilder()
                .setScope(InstrumentationScope.newBuilder().setName(DatadogSketchOrigin.TRANSLATOR)));
        var result = GreptimeExponentialDelta.prepare(request.build());
        assertEquals(2, result.rejected());
        var scopes = result.request().getResourceMetrics(0).getScopeMetricsList();
        var demoted = internal.toBuilder().setAttributes(0, wire.clone().setKey("hertzbeat.metric-submission")).build();
        assertEquals(List.of(ordinary, marked, demoted, stale), scopes.getFirst().getMetrics(0).getExponentialHistogram().getDataPointsList());
        var admitted = marked.toBuilder().setAttributes(0, reserved).build();
        assertEquals(List.of(ordinary, admitted, demoted, stale), scopes.getLast().getMetrics(0).getExponentialHistogram().getDataPointsList());
    }

    private static ExportMetricsServiceRequest batch(Metric... metrics) {
        return ExportMetricsServiceRequest.newBuilder().addResourceMetrics(ResourceMetrics.newBuilder()
                .addScopeMetrics(ScopeMetrics.newBuilder().addAllMetrics(List.of(metrics)))).build();
    }

    private static ExponentialHistogramDataPoint point(int scale) {
        return ExponentialHistogramDataPoint.newBuilder().setTimeUnixNano(10).setCount(1).setZeroCount(1).setScale(scale).build();
    }

    private static Metric metric(String name, AggregationTemporality temporality, List<ExponentialHistogramDataPoint> points) {
        return Metric.newBuilder().setName(name).setExponentialHistogram(ExponentialHistogram.newBuilder()
                .setAggregationTemporality(temporality).addAllDataPoints(points)).build();
    }

    private static ExportMetricsServiceResponse rejection(long rejected) {
        return ExportMetricsServiceResponse.newBuilder().setPartialSuccess(ExportMetricsPartialSuccess.newBuilder()
                .setRejectedDataPoints(rejected).setErrorMessage("bucket mismatch")).build();
    }
}
