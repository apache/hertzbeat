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

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;

/** Percentile estimates from complete Greptime histogram buckets, shared by interval and differenced populations. */
public final class DistributionBuckets {
    private DistributionBuckets() {
    }

    /** Uses the native classic interpolation on inclusive counts; a zero observation count has no percentile. */
    public static Double classic(NavigableMap<Double, Long> counts, double quantile) {
        validateClassic(counts);
        if (!(quantile > 0 && quantile < 1)) {
            throw unavailable();
        }
        long total = counts.lastEntry().getValue();
        long previous = 0;
        double lower = Math.min(0, counts.firstKey());
        Double value = null;
        double rank = quantile * total;
        for (var entry : counts.entrySet()) {
            double upper = entry.getKey();
            long count = entry.getValue();
            if (value == null && count > previous && count >= rank) {
                double fraction = (rank - previous) / (count - previous);
                if (upper == Double.POSITIVE_INFINITY) {
                    value = lower;
                } else if (fraction == 1) {
                    value = upper;
                } else {
                    value = Double.isFinite(upper - lower) ? lower + (upper - lower) * fraction : lower * (1 - fraction) + upper * fraction;
                }
            }
            previous = count;
            lower = upper;
        }
        if (total == 0) {
            return null;
        }
        if (counts.size() < 2 || value == null || !Double.isFinite(value)) {
            throw unavailable();
        }
        return value;
    }

    static void validateClassic(NavigableMap<Double, Long> counts) {
        if (counts.isEmpty() || counts.lastKey() != Double.POSITIVE_INFINITY) {
            throw unavailable();
        }
        long previous = 0;
        for (var entry : counts.entrySet()) {
            if (entry.getValue() < previous || Double.isNaN(entry.getKey()) || entry.getKey() == Double.NEGATIVE_INFINITY) {
                throw unavailable();
            }
            previous = entry.getValue();
        }
    }

    /** Positive and negative indices identify the absolute upper bound 2^(index * 2^-scale). */
    public static final class Exponential {
        private final NavigableMap<Integer, Long> positive = new TreeMap<>();
        private final NavigableMap<Integer, Long> negative = new TreeMap<>();
        private int scale = 8;
        private double threshold;
        private long zero;
        private int reports;

        /** Adds per-bin masses at the supplied native scale and zero threshold. */
        public void add(int reportScale, double zeroThreshold, long zeroCount, Map<Integer, Long> positives, Map<Integer, Long> negatives) {
            if (reportScale < -4 || reportScale > 8 || !(zeroThreshold >= 0) || !Double.isFinite(zeroThreshold) || zeroCount < 0) {
                throw unavailable();
            }
            if (reportScale < scale) {
                rescale(positive, scale - reportScale);
                rescale(negative, scale - reportScale);
                scale = reportScale;
            }
            merge(positive, positives, reportScale - scale);
            merge(negative, negatives, reportScale - scale);
            threshold = Math.max(threshold, zeroThreshold);
            zero = Math.addExact(zero, zeroCount);
            if (++reports > 1) {
                reconcileZero();
            }
        }

        private void reconcileZero() {
            if (threshold > 0) {
                double previous;
                do {
                    previous = threshold;
                    foldZero(negative);
                    foldZero(positive);
                } while (threshold > previous);
            }
        }

        /** Reduces completed temporal series at one group scale. Label sort order cannot alter the zero bucket. */
        static Exponential pool(List<Exponential> streams) {
            if (streams.size() == 1) {
                return streams.getFirst();
            }
            var result = new Exponential();
            result.scale = streams.stream().mapToInt(s -> s.scale).min().orElse(8);
            for (var series : streams) {
                int shift = series.scale - result.scale;
                merge(result.positive, series.positive, shift);
                merge(result.negative, series.negative, shift);
                result.threshold = Math.max(result.threshold, series.threshold);
                result.zero = Math.addExact(result.zero, series.zero);
            }
            result.reports = streams.size();
            result.reconcileZero();
            return result;
        }

        private void foldZero(NavigableMap<Integer, Long> side) {
            while (!side.isEmpty() && bound((long) side.firstKey() - 1) < threshold) {
                var bin = side.pollFirstEntry();
                threshold = Math.max(threshold, bound(bin.getKey()));
                zero = Math.addExact(zero, bin.getValue());
            }
        }

        private static void rescale(NavigableMap<Integer, Long> bins, int shift) {
            var finer = new TreeMap<>(bins);
            bins.clear();
            merge(bins, finer, shift);
        }

        private static void merge(Map<Integer, Long> target, Map<Integer, Long> source, int shift) {
            source.forEach((index, mass) -> {
                if (mass < 0) {
                    throw unavailable();
                }
                if (mass > 0) {
                    target.merge(Math.ceilDiv(index, 1 << shift), mass, Math::addExact);
                }
            });
        }

        /** Interpolates in log space on exponential buckets and linearly inside the native zero bucket. */
        public Double percentile(double quantile) {
            if (!(quantile > 0 && quantile < 1)) {
                throw unavailable();
            }
            var bins = new ArrayList<Bin>();
            for (var entry : negative.descendingMap().entrySet()) {
                bins.add(new Bin(-bound(entry.getKey()), -bound((long) entry.getKey() - 1), entry.getValue()));
            }
            if (zero > 0) {
                bins.add(new Bin(negative.isEmpty() && !positive.isEmpty() ? 0 : -threshold, positive.isEmpty() && !negative.isEmpty() ? 0 : threshold, zero));
            }
            for (var entry : positive.entrySet()) {
                bins.add(new Bin(bound((long) entry.getKey() - 1), bound(entry.getKey()), entry.getValue()));
            }
            long total = bins.stream().mapToLong(Bin::count).reduce(0L, Math::addExact);
            double rank = quantile * total;
            long preceding = 0;
            for (var bin : bins) {
                long next = Math.addExact(preceding, bin.count());
                if (next >= rank) {
                    return bin.interpolate((rank - preceding) / bin.count());
                }
                preceding = next;
            }
            return null;
        }

        private double bound(long index) {
            double exponent = Math.scalb((double) index, -scale);
            if (exponent > 1024 + Math.scalb(1D, -scale)) {
                throw unavailable();
            }
            return exponent == 1024 ? Double.MAX_VALUE : Math.pow(2, exponent);
        }
    }

    private record Bin(double lower, double upper, long count) {
        double interpolate(double fraction) {
            if (!Double.isFinite(lower) || !Double.isFinite(upper)) {
                throw unavailable();
            }
            if (fraction == 1) {
                return upper;
            }
            if (fraction == 0) {
                return lower;
            }
            double value;
            if (lower <= 0 && upper >= 0) {
                value = lower * (1 - fraction) + upper * fraction;
            } else {
                double logLower = Math.log(Math.abs(lower));
                double logUpper = Math.log(Math.abs(upper));
                value = Math.copySign(Math.exp(logLower + (logUpper - logLower) * fraction), lower);
            }
            if (!Double.isFinite(value)) {
                throw unavailable();
            }
            return value;
        }
    }

    static TelemetryStorageUnavailableException unavailable() {
        return new TelemetryStorageUnavailableException();
    }
}
