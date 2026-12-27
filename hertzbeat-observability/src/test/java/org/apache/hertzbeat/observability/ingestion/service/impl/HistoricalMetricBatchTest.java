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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceResponse;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsPartialSuccess;
import io.opentelemetry.proto.metrics.v1.Gauge;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.NumberDataPoint;
import io.opentelemetry.proto.metrics.v1.ResourceMetrics;
import io.opentelemetry.proto.metrics.v1.ScopeMetrics;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;
import org.junit.jupiter.api.Test;

class HistoricalMetricBatchTest {
    private static final Instant SUBMITTED = Instant.ofEpochSecond(9000, 123);
    private static final long NOW = TimeUnit.SECONDS.toNanos(SUBMITTED.getEpochSecond()) + SUBMITTED.getNano();
    private static final long CUTOFF = NOW - TimeUnit.HOURS.toNanos(1);
    private static final LongSupplier UNLIMITED = () -> Long.MAX_VALUE;

    private static ExportMetricsServiceRequest batch(long... stamps) {
        var gauge = Gauge.newBuilder();
        for (long t : stamps) {
            gauge.addDataPoints(NumberDataPoint.newBuilder().setTimeUnixNano(t).setAsInt(42));
        }
        return ExportMetricsServiceRequest.newBuilder().addResourceMetrics(ResourceMetrics.newBuilder().addScopeMetrics(
                ScopeMetrics.newBuilder().addMetrics(Metric.newBuilder().setName("test").setGauge(gauge)))).build();
    }

    @Test
    void exactBoundaryRetainsThePointAndMergesPartialAcknowledgement() {
        assertEquals(5_400_000_000_123L, CUTOFF);
        var result = HistoricalMetricBatch.prepare(batch(CUTOFF - 1, CUTOFF, CUTOFF + 1), "operator", SUBMITTED, (w, k, keys) -> {
            assertEquals("operator", w);
            assertEquals("historical", k);
            return Map.of(keys.iterator().next(), "disable");
        }, UNLIMITED);
        assertEquals(1, result.rejected());
        var points = result.request().getResourceMetrics(0).getScopeMetrics(0).getMetrics(0).getGauge().getDataPointsList();
        assertEquals(2, points.size());
        assertEquals(CUTOFF, points.getFirst().getTimeUnixNano());
        var ack = result.acknowledge(ExportMetricsServiceResponse.newBuilder().setPartialSuccess(
                ExportMetricsPartialSuccess.newBuilder().setRejectedDataPoints(1).setErrorMessage("upstream")).build());
        assertEquals(2, ack.getPartialSuccess().getRejectedDataPoints());
        assertFalse(ack.getPartialSuccess().getErrorMessage().isEmpty());
    }

    @Test
    void futureSkewStopsAfterTenMinutes() {
        long latest = NOW + TimeUnit.MINUTES.toNanos(10);
        var result = HistoricalMetricBatch.prepare(batch(latest - 1, latest, latest + 1), "w", SUBMITTED,
                (workspace, kind, keys) -> Map.of(), UNLIMITED);
        assertEquals(1, result.rejected());
    }

    @Test
    void retentionAndFutureBoundsKeepEqualityAndCombineReasons() {
        long span = TimeUnit.HOURS.toNanos(2);
        long oldest = NOW - span;
        long latest = NOW + TimeUnit.MINUTES.toNanos(10);
        var input = batch(oldest - 1, oldest, oldest + 1, NOW, latest, latest + 1, -1L);
        var result = HistoricalMetricBatch.prepare(input, "w", SUBMITTED, (w, k, keys) -> Map.of(), () -> span);
        assertEquals(java.util.List.of(oldest, oldest + 1, NOW, latest), result.request().getResourceMetrics(0).getScopeMetrics(0)
                .getMetrics(0).getGauge().getDataPointsList().stream().map(NumberDataPoint::getTimeUnixNano).toList());
        assertEquals(3, result.rejected());
        var partial = result.acknowledge(ExportMetricsServiceResponse.getDefaultInstance()).getPartialSuccess();
        assertEquals(3L, partial.getRejectedDataPoints());
        assertEquals("Metric timestamps exceed ten minutes in the future. Metric timestamps exceed native retention.", partial.getErrorMessage());
    }

    @Test
    void shortRetentionAppliesToRecentSamples() {
        long span = TimeUnit.MINUTES.toNanos(15);
        var result = HistoricalMetricBatch.prepare(batch(0, NOW - span - 1, NOW - span), "w", SUBMITTED,
                (w, k, keys) -> { throw new AssertionError(); }, () -> span);
        assertEquals(2, result.rejected());
        assertEquals(0, HistoricalMetricBatch.prepare(batch(0), "w", SUBMITTED, (w, k, keys) -> Map.of(), UNLIMITED).rejected());
        assertEquals(1, HistoricalMetricBatch.prepare(batch(NOW), "w", SUBMITTED, (w, k, keys) -> Map.of(), () -> 0).rejected());
    }

    @Test
    void unavailableRetentionIsRetryableForScalars() {
        LongSupplier unavailable = () -> { throw new IllegalStateException(); };
        var error = assertThrows(StatusRuntimeException.class, () -> HistoricalMetricBatch.prepare(batch(NOW), "w", SUBMITTED,
                (w, k, keys) -> Map.of(), unavailable));
        assertEquals(Status.Code.UNAVAILABLE, error.getStatus().getCode());
        var metric = Metric.newBuilder().setHistogram(io.opentelemetry.proto.metrics.v1.Histogram.newBuilder()
                .addDataPoints(io.opentelemetry.proto.metrics.v1.HistogramDataPoint.newBuilder().setTimeUnixNano(NOW)));
        var request = ExportMetricsServiceRequest.newBuilder().addResourceMetrics(ResourceMetrics.newBuilder()
                .addScopeMetrics(ScopeMetrics.newBuilder().addMetrics(metric))).build();
        assertEquals(request, HistoricalMetricBatch.prepare(request, "w", SUBMITTED, (w, k, keys) -> Map.of(), unavailable).request());
    }

    @Test
    void freshBatchSkipsPolicyReadAndLateStoreFailureIsRetryable() {
        var fresh = batch(CUTOFF);
        var result = HistoricalMetricBatch.prepare(fresh, "w", SUBMITTED, (w, k, keys) -> { throw new AssertionError(); }, UNLIMITED);
        assertEquals(fresh, result.request());
        var error = assertThrows(StatusRuntimeException.class, () -> HistoricalMetricBatch.prepare(batch(CUTOFF - 1),
                "w", SUBMITTED, (w, k, keys) -> { throw new IllegalStateException(); }, UNLIMITED));
        assertEquals(Status.Code.UNAVAILABLE, error.getStatus().getCode());
    }
}
