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

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** Recognizes chart operations around native percentile leaves. Provider-only subexpressions retain their original text. */
final class GreptimePercentileFormula {
    sealed interface Node permits Source, Literal, Unary, Binary, Window { }

    record Source(String expression, GreptimePercentileQuery percentile) implements Node { }

    record Literal(double value) implements Node { }

    record Unary(String operator, Node operand) implements Node { }

    record Binary(String operator, Node left, Node right) implements Node { }

    record Window(GreptimePercentileWindow reducer, Node input) implements Node { }

    private static final String NUMBER = "(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?";
    private static final Pattern LITERAL = Pattern.compile("[+-]?(?:" + NUMBER + "|Inf)");
    private static final Pattern TOKEN = Pattern.compile("\"(?:[^\"\\\\]++|\\\\.)*+\"|'(?:[^'\\\\]++|\\\\.)*+'|\u0060[^\u0060]*+\u0060|"
            + "#[^\\r\\n]*+|" + NUMBER + "|[A-Za-z_:][A-Za-z0-9_:]*|>=|<=|==|!=|=~|!~|\\s++|.", Pattern.DOTALL);
    private static final String BODY = "((?s:.+))";
    private static final String INTERVAL = "\\[([1-9]\\d{0,6})s:([1-9]\\d{0,4})s]\\)";
    private static final Pattern FINITE_WINDOW = Pattern.compile("(min|max|avg|sum)_over_time\\(\\(\\(\\(" + BODY + "\\) > -Inf\\) < \\+Inf\\)" + INTERVAL);
    private static final Pattern NESTED_WINDOW = Pattern.compile("(min|max|avg|sum|count)_over_time\\(\\(" + BODY + "\\)" + INTERVAL);
    private static final Set<String> FUNCTIONS = Set.of("abs", "ceil", "floor", "log2", "log10");
    private static final Set<String> SCALAR_TOKENS = Set.of("(", ")", "+", "-", "*", "/", "%", "^");
    private static final Set<String> UNSUPPORTED_MODIFIERS = Set.of("bool", "on", "ignoring", "group_left", "group_right");
    private static final Map<String, String> OPENING = Map.of(")", "(", "]", "[", "}", "{");
    private static final int MAX_CHART_EXPRESSION = 8192;

    private final String source;
    private final List<String> tokens = new ArrayList<>();
    private final int[] positions;
    private final int[] closing;
    private final int[] nativeCount;
    private final Map<Integer, GreptimePercentileQuery> nativeCalls = new HashMap<>();
    private int nodes;

    static Node parse(String expression) {
        if (expression == null || !expression.contains("histogram_quantile(")) {
            return null;
        }
        var formula = new GreptimePercentileFormula(expression);
        if (formula.nativeCalls.isEmpty()) {
            return null;
        }
        require(expression.length() <= MAX_CHART_EXPRESSION);
        return formula.node(0, formula.tokens.size(), 0);
    }

    private GreptimePercentileFormula(String source) {
        this.source = source;
        var starts = new ArrayList<Integer>();
        var matcher = TOKEN.matcher(source);
        while (matcher.find()) {
            String token = matcher.group();
            if (!token.isBlank() && !token.startsWith("#")) {
                starts.add(matcher.start());
                tokens.add(token);
            }
        }
        starts.add(source.length());
        positions = starts.stream().mapToInt(Integer::intValue).toArray();
        closing = new int[tokens.size()];
        Arrays.fill(closing, -1);
        var stack = new ArrayDeque<Integer>();
        boolean balanced = true;
        for (int i = 0; i < tokens.size(); i++) {
            String token = tokens.get(i);
            switch (token) {
                case "(", "[", "{" -> stack.push(i);
                case ")", "]", "}" -> {
                    if (!stack.isEmpty() && OPENING.get(token).equals(tokens.get(stack.peek()))) {
                        closing[stack.pop()] = i;
                    } else {
                        balanced = false;
                    }
                }
                default -> { }
            }
        }
        nativeCount = new int[tokens.size() + 1];
        for (int i = 0; i < tokens.size(); i++) {
            if ("histogram_quantile".equals(tokens.get(i)) && i + 1 < tokens.size() && "(".equals(tokens.get(i + 1)) && closing[i + 1] > i) {
                var query = GreptimePercentileQuery.parse(text(i, closing[i + 1] + 1));
                if (query != null) {
                    nativeCalls.put(i, query);
                }
            }
            nativeCount[i + 1] = nativeCalls.size();
        }
        // Leave provider-only syntax to Greptime. A projected formula must validate before any operand is read.
        require(nativeCalls.isEmpty() || balanced && stack.isEmpty());
    }

    private Node node(int first, int end, int depth) {
        require(depth <= 64 && ++nodes <= 512 && first < end);
        while ("(".equals(tokens.get(first)) && closing[first] == end - 1) {
            first++;
            end--;
            require(first < end);
        }
        String expression = text(first, end);
        if (LITERAL.matcher(expression).matches()) {
            double value = switch (expression) {
                case "Inf", "+Inf" -> Double.POSITIVE_INFINITY;
                case "-Inf" -> Double.NEGATIVE_INFINITY;
                default -> Double.parseDouble(expression);
            };
            return new Literal(value);
        }
        if (nativeCount[end] == nativeCount[first] && !scalarArithmetic(first, end)) {
            return new Source(expression, null);
        }
        var projected = nativeCalls.get(first);
        if (projected != null && closing[first + 1] == end - 1) {
            return new Source(expression, projected);
        }
        int binary = binaryOperator(first, end);
        String op = tokens.get(first);
        boolean signed = "+".equals(op) || "-".equals(op);
        // PromQL exponentiation binds more tightly than a leading unary sign.
        if (binary >= 0 && !(signed && "^".equals(tokens.get(binary)))) {
            require(binary + 1 < end && !UNSUPPORTED_MODIFIERS.contains(tokens.get(binary + 1)));
            return new Binary(tokens.get(binary), node(first, binary, depth + 1), node(binary + 1, end, depth + 1));
        }
        if (signed && first + 1 < end) {
            return new Unary(op, node(first + 1, end, depth + 1));
        }
        require(first + 2 < end && "(".equals(tokens.get(first + 1)) && closing[first + 1] == end - 1);
        if (op.endsWith("_over_time")) {
            var window = FINITE_WINDOW.matcher(expression);
            boolean finite = window.matches();
            if (!finite) {
                window = NESTED_WINDOW.matcher(expression);
                require(window.matches());
            }
            int start = positions[first];
            return new Window(GreptimePercentileWindow.from(window, finite),
                    node(tokenAt(start + window.start(2)), tokenAt(start + window.end(2)), depth + 1));
        }
        if (FUNCTIONS.contains(op)) {
            return new Unary(op, node(first + 2, end - 1, depth + 1));
        }
        if ("clamp_min".equals(op) || "clamp_max".equals(op)) {
            for (int i = first + 2; i < end - 1; i = next(i)) {
                if (",".equals(tokens.get(i))) {
                    return new Binary(op, node(first + 2, i, depth + 1), node(i + 1, end - 1, depth + 1));
                }
            }
        }
        throw unsupported();
    }

    private boolean scalarArithmetic(int first, int end) {
        for (String token : tokens.subList(first, end)) {
            if (!SCALAR_TOKENS.contains(token) && !LITERAL.matcher(token).matches()) {
                return false;
            }
        }
        return true;
    }

    private int binaryOperator(int first, int end) {
        int selected = -1;
        int lowest = Integer.MAX_VALUE;
        for (int i = first; i < end; i = next(i)) {
            String operator = tokens.get(i);
            int priority = switch (operator) {
                case "or" -> 1;
                case "and", "unless", "atan2" -> throw unsupported();
                case ">", ">=", "<", "<=", "==", "!=" -> 2;
                case "+", "-" -> 3;
                case "*", "/", "%" -> 4;
                case "^" -> 5;
                default -> 0;
            };
            if (priority == 0 || i == first || (priority == 3 && isPrefix(i))) {
                continue;
            }
            if (priority < lowest || priority == lowest && !"^".equals(operator)) {
                selected = i;
                lowest = priority;
            }
        }
        return selected;
    }

    private boolean isPrefix(int index) {
        return switch (tokens.get(index - 1)) {
            case "(", ",", "+", "-", "*", "/", "%", "^", "<", ">", "<=", ">=", "==", "!=" -> true;
            default -> false;
        };
    }

    private int next(int index) {
        return closing[index] < index ? index + 1 : closing[index] + 1;
    }

    private String text(int first, int end) {
        int last = end - 1;
        return source.substring(positions[first], positions[last] + tokens.get(last).length());
    }

    private int tokenAt(int offset) {
        int index = Arrays.binarySearch(positions, offset);
        return index >= 0 ? index : -index - 1;
    }

    private static void require(boolean condition) {
        if (!condition) {
            throw unsupported();
        }
    }

    private static IllegalStateException unsupported() {
        return new IllegalStateException("Unsupported chart expression over a native percentile");
    }
}
