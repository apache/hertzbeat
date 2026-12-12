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

import com.google.common.math.DoubleMath;
import java.math.RoundingMode;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.NavigableMap;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.DoubleFunction;

/** Values on the native graph grid for the pointwise operations emitted by the metric alert editor. */
final class GreptimeFormulaValues {
    static final int MAX_SAMPLES = 38_400;

    private final Double scalar;
    private final Map<Map<String, String>, NavigableMap<Long, Double>> groups;

    private GreptimeFormulaValues(Double scalar, Map<Map<String, String>, NavigableMap<Long, Double>> groups) {
        this.scalar = scalar;
        this.groups = groups;
    }

    static GreptimeFormulaValues literal(double value) {
        return new GreptimeFormulaValues(value, Map.of());
    }

    static GreptimeFormulaValues vector(Map<Map<String, String>, NavigableMap<Long, Double>> groups) {
        if (groups.size() > MAX_SAMPLES) { throw overBudget(); }
        var output = new Output();
        groups.forEach((labels, samples) -> {
            var key = Map.copyOf(labels);
            samples.forEach((tick, value) -> output.add(key, tick, value));
        });
        return output.finish();
    }

    Map<Map<String, String>, NavigableMap<Long, Double>> groups() {
        if (scalar != null) { throw new IllegalStateException("Expected a metric formula vector"); }
        return groups;
    }

    GreptimeFormulaValues unary(String operator) {
        if ("+".equals(operator)) { return this; }
        DoubleFunction<Double> apply = switch (operator) {
            case "-" -> value -> -value;
            case "abs" -> Math::abs;
            case "ceil" -> Math::ceil;
            case "floor" -> Math::floor;
            case "log2" -> GreptimeFormulaValues::log2;
            case "log10" -> Math::log10;
            case "finite" -> value -> Double.isFinite(value) ? value : null;
            default -> throw new IllegalArgumentException("Unsupported unary metric formula operation");
        };
        if (scalar != null) {
            Double result = apply.apply(scalar);
            return result == null ? vector(Map.of()) : literal(result);
        }
        // Greptime drops the instrument name for unary negation, as it does for multiplication by -1.
        return map(!"-".equals(operator), apply);
    }

    private static double log2(double value) {
        if (!(value > 0) || !Double.isFinite(value)) { return Math.log(value); }
        // Keep the exact power of two separate so rounding log(value) cannot move a sample across an integer threshold.
        int exponent = DoubleMath.log2(value, RoundingMode.HALF_EVEN);
        double mantissa = Math.scalb(value, -exponent);
        return Math.fma(Math.log1p(mantissa - 1), 1.0 / Math.log(2.0), exponent);
    }

    GreptimeFormulaValues binary(String operator, GreptimeFormulaValues right) {
        if ("or".equals(operator)) { return union(right); }
        boolean filter = switch (operator) {
            case ">", ">=", "<", "<=", "==", "!=" -> true;
            default -> false;
        };
        boolean clamp = "clamp_min".equals(operator) || "clamp_max".equals(operator);
        if (clamp && (scalar != null || right.scalar == null) || filter && scalar != null && right.scalar != null) {
            throw new IllegalArgumentException("Invalid metric formula operand types");
        }
        var apply = calculation(operator, scalar != null);
        if (scalar != null && right.scalar != null) { return literal(apply.value(scalar, right.scalar)); }
        if (scalar != null) { return right.map(filter, value -> apply.value(scalar, value)); }
        if (right.scalar != null) { return map(filter || clamp, value -> apply.value(value, right.scalar)); }
        return intersect(right, apply, filter);
    }

    private interface Calculation {
        Double value(double left, double right);
    }

    private static Calculation calculation(String operator, boolean scalarLeft) {
        return switch (operator) {
            case "+" -> (a, b) -> a + b;
            case "-" -> (a, b) -> a - b;
            case "*" -> (a, b) -> a * b;
            case "/" -> (a, b) -> a / b;
            case "%" -> (left, right) -> left % right;
            case "^" -> Math::pow;
            case "clamp_min" -> Math::max;
            case "clamp_max" -> Math::min;
            case ">", ">=", "<", "<=", "==", "!=" -> (left, right) -> matches(operator, left, right) ? (scalarLeft ? right : left) : null;
            default -> throw new IllegalArgumentException("Unsupported binary metric formula operation");
        };
    }

    private static boolean matches(String operator, double left, double right) {
        return switch (operator) {
            case ">" -> left > right;
            case ">=" -> left >= right;
            case "<" -> left < right;
            case "<=" -> left <= right;
            case "==" -> left == right;
            case "!=" -> left != right;
            default -> throw new IllegalArgumentException("Unsupported metric formula comparison");
        };
    }

    private GreptimeFormulaValues map(boolean keepName, DoubleFunction<Double> apply) {
        var output = new Output();
        groups.forEach((labels, samples) -> {
            var key = keepName ? labels : tags(labels);
            samples.forEach((tick, value) -> {
                var result = apply.apply(value);
                if (result != null) { output.add(key, tick, result); }
            });
        });
        return output.finish();
    }

    private GreptimeFormulaValues intersect(GreptimeFormulaValues right, Calculation apply, boolean keepName) {
        var other = right.indexByTags();
        var matched = new HashMap<Map<String, String>, Set<Long>>();
        var output = new Output();
        groups.forEach((labels, samples) -> {
            var key = tags(labels);
            var peers = other.get(key);
            if (peers == null) { return; }
            var ticks = matched.computeIfAbsent(key, ignored -> new HashSet<>());
            samples.forEach((tick, value) -> {
                var peer = peers.get(tick);
                if (peer == null) { return; }
                if (!ticks.add(tick)) { throw ambiguous(); }
                var result = apply.value(value, peer);
                if (result != null) { output.add(keepName ? labels : key, tick, result); }
            });
        });
        return output.finish();
    }

    private Map<Map<String, String>, Map<Long, Double>> indexByTags() {
        var index = new HashMap<Map<String, String>, Map<Long, Double>>();
        groups.forEach((labels, samples) -> {
            var byTick = index.computeIfAbsent(tags(labels), ignored -> new HashMap<>());
            samples.forEach((tick, value) -> {
                if (byTick.putIfAbsent(tick, value) != null) { throw ambiguous(); }
            });
        });
        return index;
    }

    private GreptimeFormulaValues union(GreptimeFormulaValues right) {
        var output = new Output();
        var present = new HashMap<Map<String, String>, Set<Long>>();
        groups().forEach((labels, samples) -> {
            present.computeIfAbsent(tags(labels), ignored -> new HashSet<>()).addAll(samples.keySet());
            samples.forEach((tick, value) -> output.add(labels, tick, value));
        });
        right.groups().forEach((labels, samples) -> {
            var left = present.getOrDefault(tags(labels), Set.of());
            samples.forEach((tick, value) -> {
                if (!left.contains(tick)) { output.add(labels, tick, value); }
            });
        });
        return output.finish();
    }

    private static Map<String, String> tags(Map<String, String> labels) {
        if (!labels.containsKey("__name__")) { return labels; }
        var key = new LinkedHashMap<>(labels);
        key.remove("__name__");
        return Map.copyOf(key);
    }

    private static IllegalStateException ambiguous() {
        return new IllegalStateException("Ambiguous metric formula group at an evaluation instant");
    }

    private static IllegalStateException overBudget() {
        return new IllegalStateException("Metric formula exceeded the sample budget");
    }

    private static final class Output {
        private final Map<Map<String, String>, NavigableMap<Long, Double>> groups = new LinkedHashMap<>();
        private int size;

        void add(Map<String, String> labels, long tick, double value) {
            if (++size > MAX_SAMPLES) { throw overBudget(); }
            if (groups.computeIfAbsent(labels, ignored -> new TreeMap<>()).putIfAbsent(tick, value) != null) { throw ambiguous(); }
        }

        GreptimeFormulaValues finish() {
            groups.replaceAll((labels, samples) -> Collections.unmodifiableNavigableMap(samples));
            return new GreptimeFormulaValues(null, Collections.unmodifiableMap(groups));
        }
    }
}
