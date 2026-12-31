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

package org.apache.hertzbeat.warehouse.repository;

import java.util.Locale;
import java.util.Optional;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.warehouse.db.GreptimeMetricReads;
import org.apache.hertzbeat.warehouse.db.GreptimePromqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

/** Measures counters and threshold-based time slices for one observed service identity. */
@Repository
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
@RequiredArgsConstructor
@Slf4j
public class GreptimeServiceMetricObjective {

    private static final String EVENT_LABEL = "hertzbeat_slo_event";

    private final GreptimePromqlQueryExecutor executor;
    private final Optional<GreptimeMetricReads.Recorder> metricReads;

    /** Aggregation used within a slice or across the selected series. */
    public enum Rollup {
        AVG, MIN, MAX, SUM;

        String function() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    /** A threshold comparison and its complementary failure condition. */
    public enum Comparator {
        LT("<", ">="), LTE("<=", ">"), GT(">", "<="), GTE(">=", "<");

        private final String passes;
        private final String fails;

        Comparator(String passes, String fails) {
            this.passes = passes;
            this.fails = fails;
        }
    }

    /** One fixed-duration native metric time-slice objective. */
    public record Slice(ServiceMetricSelector metric, Integer periodMinutes, Rollup within, Rollup across,
                        Comparator comparator, Double threshold) {
        public boolean valid() {
            return metric != null && metric.valid() && periodMinutes != null && (periodMinutes == 1 || periodMinutes == 5)
                    && within != null && across != null && comparator != null && threshold != null && Double.isFinite(threshold);
        }
    }

    /** Classifies missing samples separately from a failed evaluation and a measured result. */
    public enum Status {
        MEASURED, NO_SAMPLES, UNAVAILABLE
    }

    /** Native counter increases may be fractional because PromQL extrapolates over the window. */
    public record Measurement(long start, long end, Status status, Double good, Double bad) {
        public static Measurement unavailable(Scope scope) {
            return new Measurement(scope.start(), scope.end(), Status.UNAVAILABLE, null, null);
        }
    }

    public Measurement measure(Scope scope, ServiceMetricSelector good, ServiceMetricSelector bad) {
        try {
            var counts = measurePair(scope.workspace(), eventCount(scope, good), eventCount(scope, bad), scope.end());
            var goodCount = counts.get("good");
            var badCount = counts.get("bad");
            if (goodCount == null || badCount == null) {
                return new Measurement(scope.start(), scope.end(), Status.NO_SAMPLES, goodCount, badCount);
            }
            if (!Double.isFinite(goodCount + badCount)) {
                return Measurement.unavailable(scope);
            }
            return new Measurement(scope.start(), scope.end(), Status.MEASURED, goodCount, badCount);
        } catch (RuntimeException failure) {
            log.debug("Could not evaluate service objective counters", failure);
            return Measurement.unavailable(scope);
        }
    }

    public ServiceObjectiveUptime measureSlices(Scope scope, Slice slice) {
        try {
            if (!slice.valid()) {
                throw new IllegalArgumentException("Invalid time slice");
            }
            long width = slice.periodMinutes() * 60_000L;
            long first = Math.addExact(scope.start(), Math.floorMod(-scope.start(), width));
            long last = scope.end() - Math.floorMod(scope.end(), width);
            if (first >= last) {
                return ServiceObjectiveUptime.measured(scope.start(), scope.end(), 0, 0);
            }
            String step = slice.periodMinutes() + "m";
            String metric = slice.across().function() + "(" + slice.within().function() + "_over_time("
                    + slice.metric().promql(scope) + "[" + step + "]))";
            // The native subquery evaluates on UTC step boundaries. Skip the boundary before the first complete slice.
            String history = "[" + (last - first - 1) + "ms:" + step + "]";
            var counts = measurePair(scope.workspace(), sliceCount(metric, slice.comparator().passes, slice.threshold(), history),
                    sliceCount(metric, slice.comparator().fails, slice.threshold(), history), last);
            long up = sliceDuration(counts.getOrDefault("good", 0d), width);
            long down = sliceDuration(counts.getOrDefault("bad", 0d), width);
            if (up > last - first || down > last - first - up) {
                throw new IllegalStateException("Native query returned too many complete slices");
            }
            return ServiceObjectiveUptime.measured(scope.start(), scope.end(), up, down);
        } catch (RuntimeException failure) {
            log.debug("Could not evaluate service objective time slices", failure);
            return ServiceObjectiveUptime.unavailable(scope.start(), scope.end());
        }
    }

    private Map<String, Double> measurePair(String workspace, String good, String bad, long end) {
        String expression = population(good, "good") + " or on (" + EVENT_LABEL + ") " + population(bad, "bad");
        return GreptimeMetricReads.observe(workspace, metricReads.orElse(null), () -> counts(expression, end));
    }

    private Map<String, Double> counts(String expression, long end) {
        var counts = executor.executeAt(expression, end).stream()
                .collect(Collectors.toMap(sample -> String.valueOf(sample.get(EVENT_LABEL)), this::count));
        if (!Set.of("good", "bad").containsAll(counts.keySet())) {
            throw new IllegalStateException("Native query returned an unexpected population");
        }
        return counts;
    }

    private String eventCount(Scope scope, ServiceMetricSelector counter) {
        return "sum(increase(" + counter.promql(scope) + "[" + (scope.end() - scope.start()) + "ms]))";
    }

    private String sliceCount(String metric, String comparator, double threshold, String history) {
        return "count_over_time((" + metric + " " + comparator + " " + threshold + ")" + history + ")";
    }

    private String population(String expression, String name) {
        return "label_replace(" + expression + ", \"" + EVENT_LABEL + "\", \"" + name + "\", \"__name__\", \".*\")";
    }

    private long sliceDuration(double count, long width) {
        if (count != Math.rint(count)) {
            throw new IllegalStateException("Native slice count was not an integer");
        }
        return Math.multiplyExact((long) count, width);
    }

    private double count(Map<String, Object> sample) {
        double count = Double.parseDouble(String.valueOf(sample.get("__value__")));
        if (!Double.isFinite(count) || count < 0) {
            throw new IllegalStateException("Counter increase was not a finite non-negative number");
        }
        return count;
    }

}
