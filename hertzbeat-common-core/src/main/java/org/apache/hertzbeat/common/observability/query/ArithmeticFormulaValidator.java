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

package org.apache.hertzbeat.common.observability.query;

import java.math.BigDecimal;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Pattern;

/** Syntax-only validation of the pinned frontend arithmetic grammar; no evaluation or query execution. */
public final class ArithmeticFormulaValidator {
    private static final Set<String> METRIC_SCALARS = Set.of("round", "ceil", "floor", "clamp_min", "clamp_max", "cutoff_min", "cutoff_max");
    private static final Set<String> METRIC_SERIES = Set.of("cumsum", "integral", "rollingavg_5", "rollingavg_13", "rollingavg_21", "rollingavg_29",
            "per_second", "per_minute", "per_hour", "dt", "diff", "monotonic_diff", "derivative", "throughput",
            "autosmooth", "ewma_1", "ewma_3", "ewma_5", "ewma_7", "ewma_10", "ewma", "ewma_20",
            "median", "median_3", "median_5", "median_7", "median_9",
            "robust_trend", "trend_line", "piecewise_constant",
            "count_nonzero", "count_nonzero_finite", "count_not_null", "exclude_null");
    private static final Pattern NUMBER = Pattern.compile("(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)");
    private static final Set<String> ELAPSED_SHIFTS = Set.of("timeshift", "hour_before", "day_before", "week_before", "month_before");
    private static final Pattern CALENDAR_INTERVAL = Pattern.compile("\"-([0-9]+)(?:d|w|mo)\"");
    private static final Pattern CALENDAR_ZONE = Pattern.compile("\"(UTC|[A-Za-z][A-Za-z0-9_+\\-]*(?:/[A-Za-z0-9_+\\-]+)+)\"");
    private final String source;
    private final Set<String> references;
    private final boolean metrics;
    private final Set<String> used = new HashSet<>();
    private int position;
    private int depth;

    private ArithmeticFormulaValidator(String source, Set<String> references, boolean metrics) {
        this.source = source;
        this.references = references;
        this.metrics = metrics;
    }

    public static void validate(String source, Set<String> references) {
        referencesUsed(source, references);
    }

    /** Validate the Metrics editor grammar, including literal scalar parameters. */
    public static void validateMetric(String source, Set<String> references) {
        parse(source, references, true);
    }

    /** Validate and return source references, excluding function names. */
    public static Set<String> referencesUsed(String source, Set<String> references) {
        return parse(source, references, false);
    }

    private static Set<String> parse(String source, Set<String> references, boolean metrics) {
        require(source != null && !source.isBlank() && source.length() <= 256);
        String rankSource = metrics ? MetricSeriesRank.formulaSource(source) : null;
        String selectionSource = metrics && rankSource == null ? MetricOutliers.formulaSource(source) : rankSource;
        if (metrics && selectionSource == null) { selectionSource = MetricForecast.formulaSource(source); }
        if (metrics && selectionSource == null) { selectionSource = MetricAnomalies.formulaSource(source); }
        if (selectionSource != null) {
            require(references.contains(selectionSource));
            return Set.of(selectionSource);
        }
        var parser = new ArithmeticFormulaValidator(source, references, metrics);
        parser.expression(0);
        require(parser.peek() == 0 && parser.position == source.length());
        return Set.copyOf(parser.used);
    }

    private char peek() {
        while (position < source.length()) {
            char value = source.charAt(position);
            if (!(value >= 0x09 && value <= 0x0d || Character.getType(value) == Character.SPACE_SEPARATOR
                    || value == 0x2028 || value == 0x2029 || value == 0xfeff)) {
                return value;
            }
            position++;
        }
        return 0;
    }

    private void expression(int minimum) {
        require(++depth <= 24);
        atom();
        while (peek() != 0) {
            char operator = peek();
            int precedence = operator == '+' || operator == '-' ? 1 : operator == '*' || operator == '/' ? 2 : 0;
            if (precedence <= minimum) {
                break;
            }
            position++;
            expression(precedence);
        }
        depth--;
    }

    private void atom() {
        char token = peek();
        if (metrics && (token >= 'a' && token <= 'z')) {
            var modifier = MetricTypeModifier.operand(source, position);
            if (modifier != null) {
                String ref = modifier.group(1) == null ? modifier.group(2) : modifier.group(1);
                require(references.contains(ref));
                used.add(ref);
                position = modifier.end();
                return;
            }
            var interpolation = MetricInterpolation.operand(source, position);
            if (interpolation != null) {
                require(references.contains(interpolation.source()));
                used.add(interpolation.source());
                position = interpolation.end();
                return;
            }
        }
        if (token == '+' || token == '-') {
            position++;
            expression(3);
        } else if (token == '(') {
            position++;
            expression(0);
            expect(')');
        } else {
            var number = NUMBER.matcher(source).region(position, source.length());
            if (number.lookingAt()) {
                require(Double.isFinite(Double.parseDouble(number.group())));
                position = number.end();
                return;
            }
            int start = position;
            while (position < source.length() && (source.charAt(position) >= 'a' && source.charAt(position) <= 'z'
                    || source.charAt(position) >= '0' && source.charAt(position) <= '9' || metrics && source.charAt(position) == '_')) {
                position++;
            }
            String name = source.substring(start, position);
            if (name.length() == 1) {
                require(references.contains(name));
                used.add(name);
            } else if (metrics && METRIC_SCALARS.contains(name)) {
                metricScalar(name);
            } else if (metrics && ELAPSED_SHIFTS.contains(name)) {
                elapsedShift(name);
            } else if (metrics && "calendar_shift".equals(name)) {
                calendarShift();
            } else {
                int arity = metrics && METRIC_SERIES.contains(name) ? 1 : switch (name) {
                    case "abs", "log2", "log10" -> 1;
                    case "minimum", "maximum", "pow" -> 2;
                    default -> 0;
                };
                require(arity > 0);
                expect('(');
                for (int argument = 0; argument < arity; argument++) {
                    if (argument > 0) {
                        expect(',');
                    }
                    expression(0);
                }
                expect(')');
            }
        }
    }

    private void elapsedShift(String name) {
        expect('(');
        expression(0);
        if ("timeshift".equals(name)) {
            expect(',');
            expect('-');
            peek();
            var number = NUMBER.matcher(source).region(position, source.length());
            require(number.lookingAt());
            BigDecimal seconds = new BigDecimal(number.group()).stripTrailingZeros();
            require(seconds.scale() <= 0 && seconds.signum() > 0 && seconds.compareTo(BigDecimal.valueOf(9_007_199_254_740L)) <= 0);
            position = number.end();
        }
        expect(')');
    }

    private void calendarShift() {
        expect('(');
        expression(0);
        String amount = calendarArgument(CALENDAR_INTERVAL);
        BigDecimal value = new BigDecimal(amount);
        require(value.signum() > 0 && value.compareTo(BigDecimal.valueOf(9_007_199_254_740_991L)) <= 0);
        MetricCalendarZone.resolve(calendarArgument(CALENDAR_ZONE));
        expect(')');
    }

    private String calendarArgument(Pattern pattern) {
        expect(',');
        peek();
        var token = pattern.matcher(source).region(position, source.length());
        require(token.lookingAt());
        position = token.end();
        return token.group(1);
    }

    private void metricScalar(String name) {
        expect('(');
        expression(0);
        if (!name.equals("ceil") && !name.equals("floor") && (!name.equals("round") || peek() == ',')) {
            expect(',');
            if (peek() == '-' || peek() == '+') {
                position++;
            }
            peek();
            var number = NUMBER.matcher(source).region(position, source.length());
            require(number.lookingAt());
            double magnitude = Double.parseDouble(number.group());
            require(Double.isFinite(magnitude));
            if (name.equals("round")) {
                require(new BigDecimal(number.group()).stripTrailingZeros().scale() <= 0 && magnitude <= 9_007_199_254_740_991L);
            }
            position = number.end();
        }
        expect(')');
    }

    private void expect(char token) {
        require(peek() == token);
        position++;
    }

    private static void require(boolean valid) {
        if (!valid) {
            throw new IllegalArgumentException("Invalid arithmetic formula");
        }
    }
}
