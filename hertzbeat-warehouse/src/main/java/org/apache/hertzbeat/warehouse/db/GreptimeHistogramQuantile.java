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

package org.apache.hertzbeat.warehouse.db;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import tools.jackson.databind.JsonNode;

/** Quantile of one aggregated native histogram. Aggregate buckets carry per-bin floating masses. */
final class GreptimeHistogramQuantile {
    private GreptimeHistogramQuantile() {
    }

    static double evaluate(JsonNode histogram, double quantile) {
        require(histogram.path("schema").canConvertToInt() && histogram.path("schema").isIntegralNumber());
        int schema = histogram.get("schema").intValue();
        boolean custom = schema == -53;
        require(custom || schema >= -4 && schema <= 8);
        String type = histogram.hasNonNull("count_f64") ? "_f64" : "_i64";
        double count = mass(histogram.path("count" + type));
        double zero = mass(histogram.path("zero_count" + type));
        double threshold = mass(histogram.path("zero_threshold"));
        var positives = side(histogram, "positive", type, schema);
        var bins = side(histogram, "negative", type, schema);
        require(!custom || bins.isEmpty() && zero == 0);
        Collections.reverse(bins);
        if (zero > 0) {
            bins.add(new Bin(bins.isEmpty() && !positives.isEmpty() ? 0 : -threshold,
                    positives.isEmpty() && !bins.isEmpty() ? 0 : threshold, zero));
        }
        bins.addAll(positives);

        double measured = bins.stream().mapToDouble(Bin::mass).sum();
        double tolerance = 8 * Math.ulp(Math.max(measured, count));
        require(Double.isFinite(measured) && measured - count <= tolerance && (count != 0 || measured == 0));
        if (histogram.path("sum").isNumber() && Double.isFinite(histogram.path("sum").doubleValue())) {
            require(count - measured <= tolerance);
        }
        double rank = quantile * count;
        double previous = 0;
        for (var bin : bins) {
            double next = previous + bin.mass;
            if (next >= rank) {
                double fraction = next == rank ? 1 : Math.min(1, (rank - previous) / bin.mass);
                return bin.value(fraction, custom);
            }
            previous = next;
        }
        // No observations, or the rank is above every measured bucket (e.g. NaN observations).
        return Double.NaN;
    }

    private static List<Bin> side(JsonNode histogram, String side, String type, int schema) {
        var offsets = histogram.path(side + "_span_offsets");
        var lengths = histogram.path(side + "_span_lengths");
        var masses = histogram.path(side + "_buckets" + type);
        require(offsets.isArray() && lengths.isArray() && masses.isArray() && offsets.size() == lengths.size());
        var result = new ArrayList<Bin>();
        int cursor = 0;
        long index = 0;
        for (int i = 0; i < offsets.size(); i++) {
            require(offsets.get(i).isIntegralNumber() && offsets.get(i).canConvertToInt()
                    && lengths.get(i).isIntegralNumber() && lengths.get(i).canConvertToInt());
            int offset = offsets.get(i).intValue();
            int length = lengths.get(i).intValue();
            require((i == 0 || offset >= 0) && length >= 0 && length <= masses.size() - cursor);
            index += offset;
            for (int j = 0; j < length; j++, index++) {
                double weight = mass(masses.get(cursor++));
                if (weight > 0) {
                    double lo = bound(histogram, schema, index - 1);
                    double hi = bound(histogram, schema, index);
                    result.add("positive".equals(side) ? new Bin(lo, hi, weight) : new Bin(-hi, -lo, weight));
                }
            }
        }
        require(cursor == masses.size());
        return result;
    }

    private static double bound(JsonNode histogram, int schema, long index) {
        if (schema == -53) {
            var limits = histogram.path("custom_values");
            require(limits.isArray() && index >= -1 && index <= limits.size());
            if (index == -1 || index == limits.size()) {
                return index == -1 ? Double.NEGATIVE_INFINITY : Double.POSITIVE_INFINITY;
            }
            var value = limits.get((int) index);
            require(value.isNumber() && Double.isFinite(value.doubleValue()));
            return value.doubleValue();
        }
        double exponent = Math.scalb((double) index, -schema);
        return exponent == 1024 ? Double.MAX_VALUE : Math.pow(2, exponent);
    }

    private record Bin(double lo, double hi, double mass) {
        double value(double fraction, boolean custom) {
            require(lo <= hi && fraction >= 0 && fraction <= 1);
            if (custom && lo == Double.NEGATIVE_INFINITY) {
                return hi > 0 ? hi * fraction : hi;
            }
            if (custom && hi == Double.POSITIVE_INFINITY) {
                return lo;
            }
            if (fraction == 1 || fraction == 0) {
                return fraction == 1 ? hi : lo;
            }
            if (custom || lo <= 0 && hi >= 0) {
                return lo * (1 - fraction) + hi * fraction;
            }
            double logLo = Math.log(Math.abs(lo));
            return Math.copySign(Math.exp(logLo + (Math.log(Math.abs(hi)) - logLo) * fraction), lo);
        }
    }

    private static double mass(JsonNode node) {
        require(node.isNumber() && Double.isFinite(node.doubleValue()) && node.doubleValue() >= 0);
        return node.doubleValue();
    }

    private static void require(boolean valid) {
        if (!valid) {
            throw new IllegalStateException("Malformed native metric histogram");
        }
    }
}
