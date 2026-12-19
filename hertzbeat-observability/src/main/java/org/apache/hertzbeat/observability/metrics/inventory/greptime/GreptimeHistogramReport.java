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

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Decodes the integer counts and sparse spans in a persisted Greptime exponential histogram. */
final class GreptimeHistogramReport {
    private GreptimeHistogramReport() {
    }

    static void add(Object value, DistributionBuckets.Exponential population) {
        if (!(value instanceof Map<?, ?> report) || !(report.get("zero_threshold") instanceof Number threshold)
                || report.get("count_f64") != null || report.get("zero_count_f64") != null || !array(report, "custom_values").isEmpty()
                || !array(report, "positive_buckets_f64").isEmpty() || !array(report, "negative_buckets_f64").isEmpty()) {
            throw DistributionBuckets.unavailable();
        }
        Map<Integer, Long> positive = side(report, "positive");
        Map<Integer, Long> negative = side(report, "negative");
        long zero = integer(report.get("zero_count_i64"));
        long mass = zero;
        for (var bins : List.of(positive, negative)) {
            for (long count : bins.values()) {
                mass = Math.addExact(mass, count);
            }
        }
        if (mass != integer(report.get("count_i64"))) {
            throw DistributionBuckets.unavailable();
        }
        population.add(Math.toIntExact(integer(report.get("schema"))), threshold.doubleValue(), zero, positive, negative);
    }

    static Map<Integer, Long> side(Map<?, ?> report, String side) {
        var offsets = array(report, side + "_span_offsets");
        var lengths = array(report, side + "_span_lengths");
        var masses = array(report, side + "_buckets_i64");
        if (offsets.size() != lengths.size()) {
            throw DistributionBuckets.unavailable();
        }
        var bins = new HashMap<Integer, Long>();
        long index = 0;
        int cursor = 0;
        for (int i = 0; i < offsets.size(); i++) {
            long offset = integer(offsets.get(i));
            long length = integer(lengths.get(i));
            if (i > 0 && offset < 0 || length < 0 || length > masses.size() - cursor) {
                throw DistributionBuckets.unavailable();
            }
            index = Math.addExact(index, offset);
            for (int j = 0; j < length; j++) {
                // The stored Greptime struct has decoded Prometheus' wire deltas into per-bin counts.
                long count = integer(masses.get(cursor++));
                if (count < 0) {
                    throw DistributionBuckets.unavailable();
                }
                bins.put(Math.toIntExact(index++), count);
            }
        }
        if (cursor != masses.size()) {
            throw DistributionBuckets.unavailable();
        }
        return bins;
    }

    private static List<?> array(Map<?, ?> report, String key) {
        if (report.get(key) instanceof List<?> values) {
            return values;
        }
        throw DistributionBuckets.unavailable();
    }

    private static long integer(Object value) {
        if (value instanceof Integer || value instanceof Long) {
            return ((Number) value).longValue();
        }
        throw DistributionBuckets.unavailable();
    }
}
