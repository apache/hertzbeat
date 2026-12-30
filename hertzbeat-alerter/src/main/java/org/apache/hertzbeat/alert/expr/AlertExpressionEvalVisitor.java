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

package org.apache.hertzbeat.alert.expr;

import org.antlr.v4.runtime.ParserRuleContext;
import org.antlr.v4.runtime.misc.Interval;
import org.apache.commons.collections4.CollectionUtils;
import org.apache.hertzbeat.common.support.exception.ExpressionVisitorException;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Alert expression visitor implement
 */
public class AlertExpressionEvalVisitor extends AlertExpressionBaseVisitor<List<Map<String, Object>>> {

    private static final String SCALAR = "__scalar__";
    private static final String NAME = "__name__";
    private static final String VALUE = "__value__";
    private static final String TIMESTAMP = "__timestamp__";

    private final Function<String, List<Map<String, Object>>> executeQuery;

    public AlertExpressionEvalVisitor(Function<String, List<Map<String, Object>>> executeQuery) {
        this.executeQuery = executeQuery;
    }

    @Override
    public List<Map<String, Object>> visitExpression(AlertExpressionParser.ExpressionContext ctx) {
        return visit(ctx.expr());
    }

    @Override
    public List<Map<String, Object>> visitParenExpr(AlertExpressionParser.ParenExprContext ctx) {
        return visit(ctx.expr());
    }

    @Override
    public List<Map<String, Object>> visitComparisonExpr(AlertExpressionParser.ComparisonExprContext ctx) {
        List<Map<String, Object>> leftResult = visit(ctx.left);
        List<Map<String, Object>> rightResult = visit(ctx.right);
        int type = ctx.op.getType();
        boolean boolModifier = ctx.BOOL() != null;
        boolean leftIsScalar = isScalar(leftResult);
        boolean rightIsScalar = isScalar(rightResult);
        List<Map<String, Object>> results = new ArrayList<>();

        // scalar and scalar
        if (leftIsScalar && rightIsScalar) {
            if (!boolModifier) {
                // Between two scalars,
                // the bool modifier must be provided and these operators result in another scalar that is either 0 (false) or 1 (true), depending on the comparison result.
                return results;
            }
            Object leftVal = leftResult.get(0).get(SCALAR);
            Object rightVal = rightResult.get(0).get(SCALAR);
            Boolean match = compareOp(leftVal, type, rightVal);
            // returns a result only if the comparison condition is met.
            Map<String, Object> result = new HashMap<>();
            result.put(VALUE, match ? 1 : 0);
            results.add(result);
            return results;
        }

        // scalar and vector
        if (leftIsScalar) {
            Object leftVal = leftResult.get(0).get(SCALAR);
            for (Map<String, Object> rightItem : rightResult) {
                Object rightVal = rightItem.getOrDefault(VALUE, null);
                if (isMissingSample(rightVal)) {
                    continue;
                }
                Boolean match = compareOp(leftVal, type, rightVal);
                Map<String, Object> result = new HashMap<>(rightItem);
                if (boolModifier) {
                    result.put(VALUE, match ? 1 : 0);
                    results.add(result);
                } else {
                    result.put(VALUE, match ? rightVal : null);
                    results.add(result);
                }
            }
            return results;
        }

        // vector and scalar
        if (rightIsScalar) {
            Object rightVal = rightResult.get(0).get(SCALAR);
            for (Map<String, Object> leftItem : leftResult) {
                Object leftVal = leftItem.getOrDefault(VALUE, null);
                if (isMissingSample(leftVal)) {
                    continue;
                }
                Boolean match = compareOp(leftVal, type, rightVal);
                Map<String, Object> result = new HashMap<>(leftItem);
                if (boolModifier) {
                    result.put(VALUE, match ? 1 : 0);
                    results.add(result);
                } else {
                    result.put(VALUE, match ? leftVal : null);
                    results.add(result);
                }
            }
            return results;
        }

        // vector and vector
        Map<LabelSet, Map<String, Object>> rightMap = rightResult.stream()
                .filter(item -> item.get(VALUE) != null)
                .collect(Collectors.toMap(LabelSet::new, item -> item, (existing, replacement) -> existing));

        for (Map<String, Object> leftItem : leftResult) {
            Object leftVal = leftItem.getOrDefault(VALUE, null);
            if (isMissingSample(leftVal)) {
                continue;
            }
            Map<String, Object> rightItem = rightMap.get(new LabelSet(leftItem));
            if (rightItem == null) {
                continue;
            }
            Object rightVal = rightItem.get(VALUE);
            if (isMissingSample(rightVal)) {
                continue;
            }
            Boolean match = compareOp(leftVal, type, rightVal);
            Map<String, Object> result = new HashMap<>(leftItem);
            if (boolModifier) {
                result.put(VALUE, match ? 1 : 0);
                results.add(result);
            } else {
                result.put(VALUE, match ? leftVal : null);
                results.add(result);
            }
        }
        return results;
    }

    @Override
    public List<Map<String, Object>> visitAndExpr(AlertExpressionParser.AndExprContext ctx) {
        List<Map<String, Object>> leftOperand = visit(ctx.left);
        List<Map<String, Object>> rightOperand = visit(ctx.right);
        List<Map<String, Object>> results = new ArrayList<>();

        // build a hash set of the right-side tag collection
        Set<LabelSet> rightLabelsSet = rightOperand.stream()
                .filter(item -> item.get(VALUE) != null)
                .map(LabelSet::new)
                .collect(Collectors.toSet());

        // iterate over the left side, O(1) match
        for (Map<String, Object> leftItem : leftOperand) {
            Object leftVal = leftItem.get(VALUE);
            if (leftVal == null) {
                continue;
            }
            if (rightLabelsSet.contains(new LabelSet(leftItem))) {
                results.add(new HashMap<>(leftItem));
            }
        }
        return results;
    }

    @Override
    public List<Map<String, Object>> visitOrExpr(AlertExpressionParser.OrExprContext ctx) {
        List<Map<String, Object>> leftOperand = visit(ctx.left);
        List<Map<String, Object>> rightOperand = visit(ctx.right);

        // index the left side by labels, keeping its order
        Map<LabelSet, Map<String, Object>> leftLabelMap = leftOperand.stream()
                .filter(item -> item.get(VALUE) != null)
                .collect(Collectors.toMap(LabelSet::new, HashMap::new, (k1, k2) -> k1, LinkedHashMap::new));

        // first add all the non-empty items on the left side
        List<Map<String, Object>> results = new ArrayList<>(leftLabelMap.values());

        // add the term that has a value on the right side and not on the left side
        for (Map<String, Object> rightItem : rightOperand) {
            Object rightVal = rightItem.get(VALUE);
            if (rightVal == null) {
                continue;
            }
            if (!leftLabelMap.containsKey(new LabelSet(rightItem))) {
                results.add(new HashMap<>(rightItem));
            }
        }
        return results;
    }

    @Override
    public List<Map<String, Object>> visitUnlessExpr(AlertExpressionParser.UnlessExprContext ctx) {
        List<Map<String, Object>> leftOperand = visit(ctx.left);
        List<Map<String, Object>> rightOperand = visit(ctx.right);
        List<Map<String, Object>> results = new ArrayList<>();

        // build a hash set of the right-side tag collection
        Set<LabelSet> rightLabelSet = rightOperand.stream()
                .filter(item -> item.get(VALUE) != null)
                .map(LabelSet::new)
                .collect(Collectors.toSet());

        // iterate over the left side, O(1) match
        for (Map<String, Object> leftItem : leftOperand) {
            Object leftVal = leftItem.get(VALUE);
            if (leftVal == null) {
                continue;
            }
            if (!rightLabelSet.contains(new LabelSet(leftItem))) {
                results.add(new HashMap<>(leftItem));
            }
        }
        return results;
    }

    @Override
    public List<Map<String, Object>> visitLiteralExpr(AlertExpressionParser.LiteralExprContext ctx) {
        double value = Double.parseDouble(ctx.number().getText());
        List<Map<String, Object>> numAsList = new ArrayList<>();
        Map<String, Object> valueMap = new HashMap<>();
        valueMap.put(SCALAR, value);
        numAsList.add(valueMap);
        return numAsList;
    }

    @Override
    public List<Map<String, Object>> visitPromqlExpr(AlertExpressionParser.PromqlExprContext ctx) {
        String rawPromql = sourceText(ctx.promql());
        return executeQuery.apply(rawPromql);
    }

    @Override
    public List<Map<String, Object>> visitSqlExpr(AlertExpressionParser.SqlExprContext ctx) {
        String rawSql = sourceText(ctx.selectSql());
        return executeQuery.apply(rawSql);
    }

    @Override
    public List<Map<String, Object>> visitSqlCallExpr(AlertExpressionParser.SqlCallExprContext ctx) {
        return callSqlOrPromql(ctx.string().getText());
    }

    @Override
    public List<Map<String, Object>> visitPromqlCallExpr(AlertExpressionParser.PromqlCallExprContext ctx) {
        return callSqlOrPromql(ctx.string().getText());
    }

    private static String sourceText(ParserRuleContext ctx) {
        return ctx.start.getInputStream().getText(Interval.of(ctx.start.getStartIndex(), ctx.stop.getStopIndex()));
    }

    private List<Map<String, Object>> callSqlOrPromql(String text) {
        String script = text.substring(1, text.length() - 1);
        return executeQuery.apply(script);
    }

    private boolean isScalar(List<Map<String, Object>> context) {
        return CollectionUtils.isNotEmpty(context)
                && context.size() == 1
                && context.get(0).containsKey(SCALAR)
                && null != context.get(0).get(SCALAR);
    }

    private double parseStrToDouble(String text) {
        try {
            return Double.parseDouble(text);
        } catch (NumberFormatException e) {
            throw new ExpressionVisitorException("number format exception", e);
        }
    }

    private boolean isMissingSample(Object val) {
        if (val == null || val instanceof List<?>) {
            return true;
        }
        String text = val.toString();
        return "Inf".equals(text) || "+Inf".equals(text) || "-Inf".equals(text)
                || !Double.isFinite(parseStrToDouble(text));
    }

    private Boolean compareOp(Object leftVal, int opType, Object rightVal) {
        double left = parseStrToDouble(leftVal.toString());
        double right = parseStrToDouble(rightVal.toString());
        return switch (opType) {
            case AlertExpressionParser.GT -> left > right;
            case AlertExpressionParser.GE -> left >= right;
            case AlertExpressionParser.LT -> left < right;
            case AlertExpressionParser.LE -> left <= right;
            case AlertExpressionParser.EQ -> left == right;
            case AlertExpressionParser.NE -> left != right;
            default -> false;
        };
    }

    /**
     * The labels identifying a series, independent of sample value, time and metric name.
     * Reads the series in place instead of copying its labels, so the series must not change
     * while this is used as a key.
     */
    private static final class LabelSet {

        private final Map<String, Object> series;
        private final int size;
        private final int hash;

        private LabelSet(Map<String, Object> series) {
            this.series = series == null ? Map.of() : series;
            int labelCount = 0;
            int labelHash = 0;
            for (Map.Entry<String, Object> entry : this.series.entrySet()) {
                if (isLabel(entry.getKey())) {
                    labelCount++;
                    // a sum does not depend on the iteration order of the labels
                    labelHash += mix(31 * entry.getKey().hashCode() + text(entry.getValue()).hashCode());
                }
            }
            this.size = labelCount;
            this.hash = labelHash;
        }

        private static boolean isLabel(String name) {
            return !VALUE.equals(name) && !NAME.equals(name) && !TIMESTAMP.equals(name) && !"__ts__".equals(name);
        }

        private static String text(Object value) {
            return value == null ? "" : value.toString();
        }

        /**
         * Spread the bits (MurmurHash3 finalizer), otherwise short numeric label values sum up to the same few hashes.
         */
        private static int mix(int value) {
            int mixed = (value ^ (value >>> 16)) * 0x85ebca6b;
            mixed = (mixed ^ (mixed >>> 13)) * 0xc2b2ae35;
            return mixed ^ (mixed >>> 16);
        }

        @Override
        public boolean equals(Object obj) {
            if (this == obj) {
                return true;
            }
            if (!(obj instanceof LabelSet other) || hash != other.hash || size != other.size) {
                return false;
            }
            for (Map.Entry<String, Object> entry : series.entrySet()) {
                String name = entry.getKey();
                if (isLabel(name) && !(other.series.containsKey(name)
                        && text(entry.getValue()).equals(text(other.series.get(name))))) {
                    return false;
                }
            }
            return true;
        }

        @Override
        public int hashCode() {
            return hash;
        }
    }
}
