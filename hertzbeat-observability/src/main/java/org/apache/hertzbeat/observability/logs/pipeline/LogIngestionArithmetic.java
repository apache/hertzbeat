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

package org.apache.hertzbeat.observability.logs.pipeline;

import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Function;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.observability.query.LogCalculatedFormula;

/** Compiles ingestion attribute names to the bounded arithmetic grammar used by calculated log fields. */
final class LogIngestionArithmetic {
    private static final Pattern TOKEN = Pattern.compile(
            "(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?|[A-Za-z_][A-Za-z0-9_.-]*|[()+*/-]|\\s+");

    private LogIngestionArithmetic() { }

    static Function<LogRecord, AnyValue> compile(String expression, boolean replaceMissing) {
        if (expression == null || expression.isBlank() || expression.length() > 1024) {
            throw new IllegalArgumentException("Invalid arithmetic expression");
        }
        var matcher = TOKEN.matcher(expression);
        var fields = new HashMap<String, String>();
        var formula = new StringBuilder();
        int end = 0;
        while (matcher.find()) {
            if (matcher.start() != end) {
                throw new IllegalArgumentException("Unknown arithmetic token");
            }
            String token = matcher.group();
            if (Character.isLetter(token.charAt(0)) || token.charAt(0) == '_') {
                LogPipelineProcessor.checkKey(token);
                String alias = "v" + fields.size();
                fields.put(alias, token);
                formula.append('@').append(alias);
            } else {
                formula.append(token);
            }
            end = matcher.end();
        }
        if (end != expression.length()) {
            throw new IllegalArgumentException("Unknown arithmetic token");
        }
        var calculation = compileNode(LogCalculatedFormula.parse(formula.toString()), fields, replaceMissing);
        return record -> output(calculation.apply(record));
    }

    private static Function<LogRecord, Quotient> compileNode(LogCalculatedFormula.Node node, Map<String, String> fields, boolean replaceMissing) {
        return switch (node) {
            case LogCalculatedFormula.Number number -> {
                var value = number(number.value());
                if (value == null) {
                    throw new IllegalArgumentException("Invalid numeric literal");
                }
                var constant = Quotient.of(value);
                yield record -> constant;
            }
            case LogCalculatedFormula.Raw raw -> {
                var field = fields.get(raw.name());
                yield record -> {
                    var value = numeric(LogAttributeParser.find(record.getAttributesList(), field));
                    return value == null ? (replaceMissing ? Quotient.ZERO : null) : Quotient.of(value);
                };
            }
            case LogCalculatedFormula.Unary unary -> {
                var child = compileNode(unary.operand(), fields, replaceMissing);
                yield record -> {
                    var value = child.apply(record);
                    return value == null || unary.operator() == '+' ? value : value.negate();
                };
            }
            case LogCalculatedFormula.Binary binary -> {
                var left = compileNode(binary.left(), fields, replaceMissing);
                var right = compileNode(binary.right(), fields, replaceMissing);
                yield record -> arithmetic(binary.operator(), left.apply(record), right.apply(record));
            }
            default -> throw new IllegalArgumentException("Expected an arithmetic operation");
        };
    }

    private static BigDecimal numeric(AnyValue value) {
        if (value == null) {
            return null;
        }
        return switch (value.getValueCase()) {
            case INT_VALUE -> BigDecimal.valueOf(value.getIntValue());
            case DOUBLE_VALUE -> Double.isFinite(value.getDoubleValue()) ? BigDecimal.valueOf(value.getDoubleValue()) : null;
            case STRING_VALUE -> number(value.getStringValue().strip());
            default -> null;
        };
    }

    private static BigDecimal number(String text) {
        if (text.length() > 128) {
            return null;
        }
        try {
            var number = new BigDecimal(text);
            return Math.abs((long) number.scale()) <= 400 ? number : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    // Retain the denominator until output so even recurring intermediate divisions can cancel exactly.
    private record Quotient(BigDecimal numerator, BigDecimal denominator) {
        static final Quotient ZERO = of(BigDecimal.ZERO);

        static Quotient of(BigDecimal value) {
            return new Quotient(value, BigDecimal.ONE);
        }

        Quotient negate() {
            return new Quotient(numerator.negate(), denominator);
        }

        Quotient add(Quotient other) {
            if (denominator.equals(other.denominator)) {
                return new Quotient(numerator.add(other.numerator), denominator);
            }
            return new Quotient(numerator.multiply(other.denominator).add(other.numerator.multiply(denominator)),
                    denominator.multiply(other.denominator));
        }
    }

    private static Quotient arithmetic(String op, Quotient left, Quotient right) {
        if (left == null || right == null) {
            return null;
        }
        return switch (op) {
            case "+" -> left.add(right);
            case "-" -> left.add(right.negate());
            case "*" -> new Quotient(left.numerator.multiply(right.numerator), left.denominator.multiply(right.denominator));
            case "/" -> right.numerator.signum() == 0 ? null
                    : new Quotient(left.numerator.multiply(right.denominator), left.denominator.multiply(right.numerator));
            default -> throw new IllegalArgumentException("Unknown arithmetic operator");
        };
    }

    private static AnyValue output(Quotient value) {
        if (value == null) {
            return null;
        }
        var rounded = value.numerator.divide(value.denominator, 9, RoundingMode.HALF_UP).stripTrailingZeros();
        if (rounded.precision() - (long) rounded.scale() > 309) {
            return null;
        }
        if (rounded.scale() <= 0 && rounded.compareTo(BigDecimal.valueOf(Long.MIN_VALUE)) >= 0
                && rounded.compareTo(BigDecimal.valueOf(Long.MAX_VALUE)) <= 0) {
            return AnyValue.newBuilder().setIntValue(rounded.longValueExact()).build();
        }
        double number = rounded.doubleValue();
        // Avoid replacing an order or measurement with a different decimal solely to fit OTLP.
        if (!Double.isFinite(number) || BigDecimal.valueOf(number).compareTo(rounded) != 0
                && new BigDecimal(number).compareTo(rounded) != 0) {
            return null;
        }
        return AnyValue.newBuilder().setDoubleValue(number).build();
    }
}
