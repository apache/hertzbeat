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

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import io.opentelemetry.proto.metrics.v1.ExponentialHistogramDataPoint;
import io.opentelemetry.proto.metrics.v1.HistogramDataPoint;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.HttpClientErrorException;

class GreptimeCumulativeDistributionTest {
    private static final long NS = 1_000_000;

    @Test
    void subtractsExactSourceCountsBeforePoolingAcrossUnequalStreams() {
        long wide = (1L << 54) + 1;
        var frames = read(List.of(
                classic("a", 10, 1, wide, 8), classic("a", 20, 1, wide + 8, 8),
                classic("b", 10, 8, 20, 10), classic("b", 30, 8, 20, 12)));
        // Rank 9.5 of 10 is 75% through (2,4].
        assertThat(frames).isEqualTo(3.5);
    }

    @Test
    void distinguishesTheFirstReportNewEpochEmptyIncrementAndMeasuredZero() {
        var first = classic("a", 10, 1, 7, 2);
        assertThat(read(List.of(first, classic("a", 20, 1, 7, 2)))).isNull();
        assertThat(read(List.of(classic("a", 20, 1, 7, 2)))).isNull();
        assertThat(read(List.of(first, classic("a", 20, 15, 70, 20)))).isNull();
        assertThat(read(List.of(first, classic("a", 20, 15, 70, 20), classic("a", 30, 15, 70, 22)))).isEqualTo(3.9);
        var a = HistogramDataPoint.newBuilder().setStartTimeUnixNano(NS).addExplicitBounds(0).addBucketCounts(3).addBucketCounts(0).setCount(3);
        assertThat(read(List.of(row("a", 10, 3, 2, a.setTimeUnixNano(10 * NS).build().toByteArray()),
                row("a", 20, 5, 2, a.setTimeUnixNano(20 * NS).setBucketCounts(0, 5).setCount(5).build().toByteArray())))).isZero();
    }

    @Test
    void refusesUnknownOrOverlappingEpochsDecreasingBinsEvenWithRisingTotalAndAmbiguousReceipts() {
        var prior = classic("a", 10, 1, 4, 8);
        for (var bad : List.of(classic("a", 20, 0, 5, 8), classic("a", 20, 9, 5, 8), classic("a", 20, 1, 8, 7),
                classic("a", 10, 1, 4, 9))) {
            assertThatThrownBy(() -> read(List.of(prior, bad))).isInstanceOf(TelemetryStorageUnavailableException.class);
        }
    }

    @Test
    void differencesNegativeExponentialBinsAcrossScaleChanges() {
        var a = ExponentialHistogramDataPoint.newBuilder().setStartTimeUnixNano(NS).setTimeUnixNano(10 * NS)
                .setScale(1).setCount(11).setNegative(ExponentialHistogramDataPoint.Buckets.newBuilder().setOffset(0).addBucketCounts(7).addBucketCounts(4));
        var b = a.clone().setTimeUnixNano(20 * NS).setCount(14).setScale(0)
                .setNegative(ExponentialHistogramDataPoint.Buckets.newBuilder().setOffset(0).addBucketCounts(14));
        var frames = GreptimeCumulativeDistribution.frames(List.of(row("a", 10, 11, 1, a.build().toByteArray()),
                row("a", 20, 14, 1, b.build().toByteArray())), List.of(), false, "duration", "ms", 10, 30, 1, 0.5).getFrames();
        assertThat((double) frames.getFirst().getData().getFirst()[1]).isCloseTo(-Math.sqrt(2), org.assertj.core.data.Offset.offset(1e-12));
    }

    @Test
    void refusesAnInteriorBoundCorrectionDespiteUnchangedTotal() {
        var latest = classic("a", 30, 1, 6, 4);
        latest.put("masses", List.of(5D, 10D, 10D));
        assertThatThrownBy(() -> read(List.of(classic("a", 10, 1, 1, 1), latest))).isInstanceOf(TelemetryStorageUnavailableException.class);
    }

    @Test
    void legacyStoreCanProveOnlyAnEmptyScopedWindowWithoutReportReceipts() {
        var db = mock(GreptimeSqlQueryExecutor.class);
        var absent = new HttpClientErrorException(HttpStatus.BAD_REQUEST, "missing", ("{\"code\":4001,\"error\":\"public."
                + GreptimeCumulativeDistribution.TABLE + "\"}").getBytes(StandardCharsets.UTF_8), StandardCharsets.UTF_8);
        when(db.executeStrict(startsWith("WITH "))).thenThrow(absent);
        when(db.executeStrict(startsWith("SELECT 1 AS present "))).thenReturn(List.of(), List.of(Map.of("present", 1)));
        var table = new CumulativeHistogramTable(List.of("hertzbeat_workspace_id"), true, "timestamp(9)");
        var selectors = List.of(List.of("hertzbeat_workspace_id=\"west\""));
        assertThat(table.reports(db, "west", "duration_bucket", "key", selectors, List.of(), 1, 61_001)).isEmpty();
        assertThatThrownBy(() -> table.reports(db, "west", "duration_bucket", "key", selectors, List.of(), 1, 61_001)).isSameAs(absent);
    }

    @Test
    void foldsFineSeriesBeforeSpatialMergeWithWidenedZeroBuckets() {
        for (boolean restarted : List.of(false, true)) {
            var population = new CumulativeHistogramPopulation();
            population.difference("coarse", exponential(1, 1, 0, 0, 0, Map.of()), exponential(5, 1, 0, 0, 0, Map.of(2, BigInteger.ONE)));
            var fine = exponential(3, 1, 1, 0, 0, Map.of(1, BigInteger.valueOf(20)));
            population.difference("fine", exponential(1, 1, 1, 0, 0, Map.of()), fine);
            if (restarted) {
                var next = exponential(5, 4, 1, 1.25, 0, Map.of());
                population.difference("fine", fine, next);
                population.difference("fine", next, exponential(6, 4, 1, 1.25, 20, Map.of()));
            } else {
                population.difference("fine", fine, exponential(6, 1, 1, 1.25, 40, Map.of()));
            }
            assertThat(population.percentile(false, 0.95)).isCloseTo(Math.sqrt(2) * 0.95 * 41 / 40, org.assertj.core.data.Offset.offset(1e-12));
        }
    }

    @Test
    void groupPercentileIsInvariantUnderStreamRenamingAtMixedScalesAndZeroWidths() {
        var reports = List.of(exponential(3, 1, 1, 0, 0, Map.of(1, BigInteger.valueOf(20))),
                exponential(3, 1, 1, 1.25, 20, Map.of()), exponential(3, 1, 0, 0, 0, Map.of(2, BigInteger.ONE)));
        for (var order : List.of(List.of(0, 1, 2), List.of(0, 2, 1), List.of(1, 0, 2), List.of(1, 2, 0), List.of(2, 0, 1), List.of(2, 1, 0))) {
            var population = new CumulativeHistogramPopulation();
            for (int index : order) {
                var point = reports.get(index);
                population.difference("host" + index, exponential(1, 1, point.scale(), point.threshold(), 0, Map.of()), point);
            }
            assertThat(population.percentile(false, 0.95)).isCloseTo(2 * (0.95 * 41 / 40), org.assertj.core.data.Offset.offset(1e-12));
        }
    }

    private static CumulativeHistogramPopulation.Report exponential(long tick, long epoch, int scale, double threshold, int zero, Map<Integer, BigInteger> positive) {
        var central = BigInteger.valueOf(zero);
        var total = positive.values().stream().reduce(central, BigInteger::add);
        return new CumulativeHistogramPopulation.Report(tick, epoch, total, null, scale, threshold, central, positive, Map.of());
    }

    private static Double read(List<Map<String, Object>> rows) {
        var frames = GreptimeCumulativeDistribution.frames(rows, List.of(), true, "duration_bucket", "ms", 10, 30, 1, 0.95).getFrames();
        return frames.isEmpty() ? null : (Double) frames.getFirst().getData().getFirst()[1];
    }

    private static Map<String, Object> classic(String id, long tick, long start, long low, long high) {
        var p = HistogramDataPoint.newBuilder().setTimeUnixNano(tick * NS).setStartTimeUnixNano(start * NS).setCount(low + high)
                .addExplicitBounds(2).addExplicitBounds(4).addBucketCounts(low).addBucketCounts(high).addBucketCounts(0).build();
        return row(id, tick, low + high, 3, p.toByteArray());
    }

    private static Map<String, Object> row(String id, long tick, long count, int parts, byte[] bytes) {
        var row = new HashMap<String, Object>(Map.of("id", id, "producer", "original", "form", "cumulative", "mass", count, "parts", parts, "measured", 1,
                "native_ns", tick * NS, "source_ns", tick * NS, "payload", Base64.getEncoder().encodeToString(bytes)));
        try {
            if (parts == 1) {
                var p = ExponentialHistogramDataPoint.parseFrom(bytes);
                var h = new HashMap<String, Object>();
                h.put("schema", p.getScale());
                h.put("zero_threshold", 0D);
                h.put("start_timestamp", p.getStartTimeUnixNano() / NS);
                h.put("zero_count_i64", 0L);
                h.put("negative_span_lengths", List.of(p.getNegative().getBucketCountsCount()));
                h.put("negative_span_offsets", List.of(p.getNegative().getOffset() + 1));
                h.put("negative_buckets_i64", p.getNegative().getBucketCountsList());
                h.put("positive_buckets_i64", List.of());
                h.put("positive_span_offsets", List.of());
                h.put("positive_span_lengths", List.of());
                row.put("histogram", h);
            } else {
                var p = HistogramDataPoint.parseFrom(bytes);
                var bounds = new ArrayList<>(p.getExplicitBoundsList().stream().map(String::valueOf).toList());
                bounds.add("inf");
                row.put("bounds", bounds);
                long sum = 0;
                var masses = new ArrayList<Double>();
                for (long value : p.getBucketCountsList()) {
                    sum = Math.addExact(value, sum);
                    masses.add((double) sum);
                }
                row.put("masses", masses);
            }
        } catch (com.google.protobuf.InvalidProtocolBufferException ex) {
            throw new AssertionError(ex);
        }
        return row;
    }
}
