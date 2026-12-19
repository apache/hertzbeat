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

import com.google.protobuf.InvalidProtocolBufferException;
import io.opentelemetry.proto.metrics.v1.ExponentialHistogramDataPoint;
import io.opentelemetry.proto.metrics.v1.HistogramDataPoint;
import java.math.BigInteger;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;

/** Differences exact producer snapshots before pooling observations across streams or clock ticks. */
final class CumulativeHistogramPopulation {
    private final NavigableMap<Double, Long> classic = new TreeMap<>();
    private final Map<String, DistributionBuckets.Exponential> streams = new LinkedHashMap<>();
    private boolean populated;

    record Report(long tick, long start, BigInteger total, NavigableMap<Double, BigInteger> bounds,
                  int scale, double threshold, BigInteger zero, Map<Integer, BigInteger> positive, Map<Integer, BigInteger> negative) {

        static Report decode(String payload, boolean classic) {
            try {
                byte[] bytes = Base64.getDecoder().decode(payload);
                if (bytes.length == 0 || bytes.length > GreptimeCumulativeDistribution.MAX_REPORT_BYTES) {
                    throw unavailable();
                }
                return classic ? explicit(HistogramDataPoint.parseFrom(bytes)) : exponential(ExponentialHistogramDataPoint.parseFrom(bytes));
            } catch (InvalidProtocolBufferException | IllegalArgumentException ex) {
                throw unavailable();
            }
        }

        private static Report explicit(HistogramDataPoint point) {
            if (point.getBucketCountsCount() != point.getExplicitBoundsCount() + 1) {
                throw unavailable();
            }
            var bins = new TreeMap<Double, BigInteger>();
            double previous = Double.NEGATIVE_INFINITY;
            for (int i = 0; i < point.getExplicitBoundsCount(); i++) {
                double bound = point.getExplicitBounds(i);
                if (!Double.isFinite(bound) || bound <= previous) {
                    throw unavailable();
                }
                bins.put(bound == 0 ? 0D : bound, unsigned(point.getBucketCounts(i)));
                previous = bound;
            }
            bins.put(Double.POSITIVE_INFINITY, unsigned(point.getBucketCounts(point.getExplicitBoundsCount())));
            BigInteger count = unsigned(point.getCount());
            if (!count.equals(total(bins))) {
                throw unavailable();
            }
            return new Report(point.getTimeUnixNano(), point.getStartTimeUnixNano(), count, bins, 0, 0, BigInteger.ZERO, Map.of(), Map.of());
        }

        private static Report exponential(ExponentialHistogramDataPoint point) {
            double threshold = point.getZeroThreshold();
            if (point.getScale() < -4 || point.getScale() > 8 || !Double.isFinite(threshold) || threshold < 0) {
                throw unavailable();
            }
            var positive = bins(point.getPositive());
            var negative = bins(point.getNegative());
            var zero = unsigned(point.getZeroCount());
            var count = unsigned(point.getCount());
            if (!count.equals(zero.add(total(positive)).add(total(negative)))) {
                throw unavailable();
            }
            return new Report(point.getTimeUnixNano(), point.getStartTimeUnixNano(), count, null, point.getScale(), threshold, zero, positive, negative);
        }

        private static Map<Integer, BigInteger> bins(ExponentialHistogramDataPoint.Buckets buckets) {
            var masses = new HashMap<Integer, BigInteger>();
            for (int i = 0; i < buckets.getBucketCountsCount(); i++) {
                long mass = buckets.getBucketCounts(i);
                if (mass != 0) {
                    masses.put(Math.addExact(buckets.getOffset(), i + 1), unsigned(mass));
                }
            }
            return masses;
        }

        private static BigInteger unsigned(long count) {
            return count >= 0 ? BigInteger.valueOf(count) : new BigInteger(Long.toUnsignedString(count));
        }

        private static BigInteger total(Map<?, BigInteger> bins) {
            return bins.values().stream().reduce(BigInteger.ZERO, BigInteger::add);
        }

        boolean matchesPhysical(Map<String, Object> row, Number mass) {
            if (bounds != null) {
                return total.doubleValue() == mass.doubleValue() && matchesBounds(row);
            }
            if (!(row.get("histogram") instanceof Map<?, ?> h) || !(h.get("schema") instanceof Number nativeScale)
                    || !(h.get("zero_threshold") instanceof Number width) || !(h.get("start_timestamp") instanceof Number startMillis)
                    || !(h.get("zero_count_i64") instanceof Number zeros) || total.bitLength() > 63 || total.longValue() != mass.longValue()) {
                return false;
            }
            return nativeScale.intValue() == scale && width.doubleValue() == threshold && startMillis.longValue() == start / 1_000_000L
                    && zero.equals(BigInteger.valueOf(zeros.longValue())) && matchesSide(h, "positive", positive) && matchesSide(h, "negative", negative);
        }

        private boolean matchesBounds(Map<String, Object> row) {
            if (!(row.get("bounds") instanceof List<?> keys) || !(row.get("masses") instanceof List<?> masses)
                    || keys.size() != bounds.size() || masses.size() != keys.size()) {
                return false;
            }
            var physical = new TreeMap<Double, Double>();
            for (int i = 0; i < keys.size(); i++) {
                if (!(keys.get(i) instanceof String label) || !(masses.get(i) instanceof Number mass)) {
                    return false;
                }
                double key = "inf".equalsIgnoreCase(label) || "+inf".equalsIgnoreCase(label) ? Double.POSITIVE_INFINITY : Double.parseDouble(label);
                physical.put(key == 0 ? 0D : key, mass.doubleValue());
            }
            if (!physical.keySet().equals(bounds.keySet())) {
                return false;
            }
            BigInteger count = BigInteger.ZERO;
            for (var entry : bounds.entrySet()) {
                count = count.add(entry.getValue());
                if (count.doubleValue() != physical.get(entry.getKey())) {
                    return false;
                }
            }
            return true;
        }

        private static boolean matchesSide(Map<?, ?> histogram, String side, Map<Integer, BigInteger> counts) {
            var physical = GreptimeHistogramReport.side(histogram, side);
            physical.values().removeIf(value -> value == 0L);
            return physical.size() == counts.size() && physical.entrySet().stream()
                    .allMatch(entry -> BigInteger.valueOf(entry.getValue()).equals(counts.get(entry.getKey())));
        }

        int buckets() {
            return bounds != null ? bounds.size() : 1 + positive.size() + negative.size();
        }
    }

    void difference(String stream, Report prior, Report current) {
        if (current.start() <= 0 || current.start() > current.tick()) {
            throw unavailable();
        }
        if (prior == null) {
            return;
        }
        if (current.tick() <= prior.tick() || current.start() != prior.start() && current.start() < prior.tick()) {
            throw unavailable();
        }
        // The first observation in a new non-overlapping epoch establishes its baseline, including after a restart.
        if (current.start() != prior.start()) {
            return;
        }
        if (current.bounds() != null) {
            addClassic(prior, current);
        } else {
            addExponential(stream, prior, current);
        }
        populated |= current.total().compareTo(prior.total()) > 0;
    }

    private void addClassic(Report prior, Report current) {
        if (!prior.bounds().keySet().equals(current.bounds().keySet())) {
            throw unavailable();
        }
        if (!classic.isEmpty() && !classic.keySet().equals(current.bounds().keySet())
                && !current.total().equals(prior.total())) {
            throw unavailable();
        }
        long accumulated = 0;
        for (var bin : current.bounds().entrySet()) {
            accumulated = Math.addExact(accumulated, delta(bin.getValue(), prior.bounds().get(bin.getKey())));
            if (!current.total().equals(prior.total())) {
                classic.merge(bin.getKey(), accumulated, Math::addExact);
            }
        }
    }

    private void addExponential(String stream, Report prior, Report current) {
        int scale = Math.min(prior.scale(), current.scale());
        var before = ScaledBuckets.of(prior, scale);
        var now = ScaledBuckets.of(current, scale);
        double width = Math.max(prior.threshold(), current.threshold());
        if (width > 0 && (prior.threshold() != current.threshold() || prior.scale() != current.scale())) {
            // Subtract on a common partition. A straddling bucket cannot be split from just a cumulative report.
            for (var side : List.of(before.positive(), before.negative(), now.positive(), now.negative())) {
                for (int index : side.keySet()) {
                    if (bound((long) index - 1, scale) < width) {
                        width = Math.max(width, bound(index, scale));
                    }
                }
            }
            before = before.fold(width, scale);
            now = now.fold(width, scale);
        }
        long zero = delta(now.zero(), before.zero());
        var positive = differences(now.positive(), before.positive());
        var negative = differences(now.negative(), before.negative());
        if (!current.total().equals(prior.total())) {
            streams.computeIfAbsent(stream, ignored -> new DistributionBuckets.Exponential()).add(scale, width, zero, positive, negative);
        }
    }

    private record ScaledBuckets(BigInteger zero, Map<Integer, BigInteger> positive, Map<Integer, BigInteger> negative) {
        static ScaledBuckets of(Report source, int scale) {
            int shift = source.scale() - scale;
            return new ScaledBuckets(source.zero(), downscale(source.positive(), shift), downscale(source.negative(), shift));
        }

        ScaledBuckets fold(double width, int scale) {
            var above = new HashMap<>(positive);
            var below = new HashMap<>(negative);
            BigInteger central = zero;
            for (var side : List.of(above, below)) {
                for (var it = side.entrySet().iterator(); it.hasNext();) {
                    var bin = it.next();
                    if (bound(bin.getKey(), scale) <= width) {
                        central = central.add(bin.getValue());
                        it.remove();
                    }
                }
            }
            return new ScaledBuckets(central, above, below);
        }
    }

    private static double bound(long index, int scale) {
        double exponent = Math.scalb((double) index, -scale);
        double result = exponent == 1024 ? Double.MAX_VALUE : Math.pow(2, exponent);
        if (!Double.isFinite(result)) {
            throw unavailable();
        }
        return result;
    }

    private static Map<Integer, Long> differences(Map<Integer, BigInteger> now, Map<Integer, BigInteger> before) {
        var keys = new HashSet<>(now.keySet());
        keys.addAll(before.keySet());
        var result = new HashMap<Integer, Long>();
        for (int k : keys) {
            long count = delta(now.getOrDefault(k, BigInteger.ZERO), before.getOrDefault(k, BigInteger.ZERO));
            if (count != 0) {
                result.put(k, count);
            }
        }
        return result;
    }

    private static Map<Integer, BigInteger> downscale(Map<Integer, BigInteger> counts, int shift) {
        if (shift == 0) {
            return counts;
        }
        var result = new HashMap<Integer, BigInteger>();
        counts.forEach((key, value) -> result.merge(Math.toIntExact((((long) key - 1) >> shift) + 1), value, BigInteger::add));
        return result;
    }

    private static long delta(BigInteger current, BigInteger previous) {
        BigInteger difference = current.subtract(previous);
        if (difference.signum() < 0 || difference.bitLength() > 63) {
            throw unavailable();
        }
        return difference.longValue();
    }

    Double percentile(boolean explicit, double quantile) {
        if (!populated) {
            return null;
        }
        if (explicit) {
            return DistributionBuckets.classic(classic, quantile);
        }
        return DistributionBuckets.Exponential.pool(List.copyOf(streams.values())).percentile(quantile);
    }

    private static TelemetryStorageUnavailableException unavailable() {
        return new TelemetryStorageUnavailableException();
    }
}
