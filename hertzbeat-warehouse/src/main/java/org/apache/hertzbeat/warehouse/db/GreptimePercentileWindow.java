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

import java.math.BigDecimal;
import java.math.MathContext;
import java.util.ArrayDeque;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** One emitted PromQL subquery over projected scalars, on its epoch-aligned grid. */
record GreptimePercentileWindow(String reducer, long width, long step, boolean finiteOnly) {
    private static final Pattern DURATION = Pattern.compile("(\\d+(?:\\.\\d+)?)(ms|s|m|h|d|)");

    static GreptimePercentileWindow from(Matcher window, boolean finiteOnly) {
        return new GreptimePercentileWindow(window.group(1), Long.parseLong(window.group(3)) * 1000,
                Long.parseLong(window.group(4)) * 1000, finiteOnly);
    }

    /** Range queries retain the caller's first instant, including its fraction of a second. */
    record Grid(long first, long last, long step) {
        static Grid requested(String start, String end, String interval) {
            var duration = DURATION.matcher(interval);
            if (!duration.matches()) {
                throw new IllegalArgumentException("Unsupported percentile evaluation step");
            }
            long unit = switch (duration.group(2)) {
                case "ms" -> 1;
                case "m" -> 60_000;
                case "h" -> 3_600_000;
                case "d" -> 86_400_000;
                case "", "s" -> 1000;
                default -> throw new IllegalArgumentException("Unsupported percentile evaluation step");
            };
            long step = new BigDecimal(duration.group(1)).multiply(BigDecimal.valueOf(unit)).longValueExact();
            long first = new BigDecimal(start).movePointRight(3).longValueExact();
            long endMillis = new BigDecimal(end).movePointRight(3).longValueExact();
            if (step <= 0 || first > endMillis) {
                throw new IllegalArgumentException("Invalid percentile evaluation range");
            }
            return new Grid(first, endMillis - Math.floorMod(Math.subtractExact(endMillis, first), step), step);
        }

        String seconds(long millis) {
            return BigDecimal.valueOf(millis, 3).stripTrailingZeros().toPlainString();
        }
    }

    Grid input(Grid output) {
        long left = Math.subtractExact(output.first, width);
        return new Grid(Math.addExact(left, step - Math.floorMod(left, step)),
                output.last - Math.floorMod(output.last, step), step);
    }

    NavigableMap<Long, Double> evaluate(NavigableMap<Long, Double> samples, Grid output, int budget) {
        var result = new TreeMap<Long, Double>();
        if (samples.isEmpty()) {
            return result;
        }
        long first = Math.max(output.first, samples.firstKey());
        long tick = Math.addExact(first, Math.floorMod(output.first - first, output.step));
        long last = Math.min(output.last, Math.addExact(samples.lastKey(), width - 1));
        var input = samples.entrySet().iterator();
        var next = input.next();
        var active = new ArrayDeque<Map.Entry<Long, Double>>();
        var values = new Values(reducer);
        while (tick <= last) {
            if (Thread.currentThread().isInterrupted()) {
                throw new IllegalStateException("Percentile evaluation interrupted");
            }
            long left = Math.subtractExact(tick, width);
            while (!active.isEmpty() && active.getFirst().getKey() <= left) {
                values.change(active.removeFirst().getValue(), -1);
            }
            while (next != null && next.getKey() <= tick) {
                if (next.getKey() > left && (!finiteOnly || Double.isFinite(next.getValue()))) {
                    active.addLast(next);
                    values.change(next.getValue(), 1);
                }
                next = input.hasNext() ? input.next() : null;
            }
            if (!active.isEmpty()) {
                if (result.size() >= budget) {
                    throw new IllegalStateException("Percentile evaluation exceeded the sample budget");
                }
                result.put(tick, values.result(active.size()));
            } else if (next == null) {
                break;
            } else {
                // Skip empty evaluation instants between distant samples.
                tick = next.getKey() + Math.floorMod(output.first - next.getKey(), output.step);
                continue;
            }
            if (tick == output.last) {
                break;
            }
            tick = Math.addExact(tick, output.step);
        }
        return result;
    }

    private static final class Values {
        private final String reducer;
        private final NavigableMap<Double, Integer> counts = new TreeMap<>();
        private BigDecimal sum = BigDecimal.ZERO;

        Values(String reducer) {
            this.reducer = reducer;
        }

        void change(double value, int direction) {
            if ("count".equals(reducer)) {
                return;
            }
            if (("avg".equals(reducer) || "sum".equals(reducer)) && Double.isFinite(value)) {
                // Add and remove the exact binary64 value so a departed large sample cannot erase a small one.
                var exact = new BigDecimal(value);
                sum = direction == 1 ? sum.add(exact) : sum.subtract(exact);
            } else {
                counts.compute(value, (key, previous) -> {
                    int count = (previous == null ? 0 : previous) + direction;
                    return count == 0 ? null : count;
                });
            }
        }

        double result(int size) {
            if ("count".equals(reducer)) {
                return size;
            }
            if ("min".equals(reducer)) {
                return counts.firstKey();
            }
            if ("max".equals(reducer)) {
                var greatest = counts.floorKey(Double.POSITIVE_INFINITY);
                return greatest == null ? Double.NaN : greatest;
            }
            if (!counts.isEmpty()) {
                return counts.size() == 1 ? counts.firstKey() : Double.NaN;
            }
            return "avg".equals(reducer) ? sum.divide(BigDecimal.valueOf(size), MathContext.DECIMAL128).doubleValue() : sum.doubleValue();
        }
    }
}
