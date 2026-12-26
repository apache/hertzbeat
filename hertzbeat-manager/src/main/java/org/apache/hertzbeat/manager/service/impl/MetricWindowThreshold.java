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

package org.apache.hertzbeat.manager.service.impl;

import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.alert.service.MetricWindowReader;
import org.apache.hertzbeat.common.observability.query.MetricWindowSelection;
import org.apache.hertzbeat.common.observability.query.MetricInterpolation;
import org.apache.hertzbeat.common.observability.query.MetricTypeModifier;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.MetricEquivalences;
import org.apache.hertzbeat.observability.metrics.interpolation.ObservedMetricDifferences;
import org.apache.hertzbeat.observability.metrics.derived.DerivedMetric;
import org.apache.hertzbeat.observability.metrics.governance.MetricGovernance;
import org.apache.hertzbeat.observability.metrics.rollup.MetricRollupPlan;
import org.apache.hertzbeat.observability.metrics.rollup.MetricTypeBuckets;
import org.apache.hertzbeat.observability.metrics.rollup.MetricWeightedGauge;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectReader;
import tools.jackson.databind.json.JsonMapper;

/** A saved threshold over the console's bounded native buckets; ownership and clock are supplied by the caller. */
record MetricWindowThreshold(int version, Map<String, String> input, String sourceUnit, Double scale,
                             Long offsetSeconds, Long windowSeconds, String reducer, String comparator, Double threshold, Double factor, String change,
                             String alternateProvider, CountRatioThreshold countRatioDenominator) {
    // The bounded console accepts at most 1,200 buckets, including both ends.
    private static final long MAX_INTERVALS = 1199L;

    private static final Set<String> PARAMS = Set.of("entityId", "entityType", "serviceName", "serviceNamespace", "environment",
            "collectorId", "instance", "endpoint", "operationName", "query", "filter", "groupBy", "aggregation", "temporalAggregation", "step", "limit");

    private static final JsonMapper JSON = JsonMapper.builder().enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();

    private static final ObjectReader EXACT_NUMBERS = JSON.reader().with(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS);

    static MetricWindowThreshold parse(String expression, String provider) {
        try {
            var plan = JSON.readValue(expression, MetricWindowThreshold.class);
            if (!MetricWindowReader.supports(provider) || plan.version != 1
                    || plan.input == null || !PARAMS.containsAll(plan.input.keySet()) || plan.input.containsValue(null)
                    || !plan.validWindowDuration(expression)
                    || plan.offsetSeconds == null || plan.offsetSeconds < 0 || plan.offsetSeconds > 31536000
                    || plan.scale == null || !Double.isFinite(plan.scale) || plan.scale <= 0
                    || plan.threshold == null || !Double.isFinite(plan.threshold)
                    || !Set.of("min", "max", "avg", "sum", "percentile").contains(plan.reducer)
                    || !WindowThresholdComparison.OPERATORS.contains(plan.comparator)) {
                throw invalid();
            }
            if (plan.countRatioDenominator != null) {
                plan.countRatioDenominator.validate(plan, provider);
            }
            plan.validateInput(provider);
            return plan;
        } catch (RuntimeException malformed) {
            throw invalid();
        }
    }

    private boolean validWindowDuration(String expression) {
        if (windowSeconds == null) {
            return false;
        }
        if ("percentile".equals(reducer)) {
            // Binding a JSON decimal to Long truncates it. Validate the submitted duration before accepting the range.
            var submitted = EXACT_NUMBERS.readTree(expression).path("windowSeconds");
            return windowSeconds >= MetricGovernance.MIN_DISTRIBUTION_WINDOW_SECONDS && windowSeconds <= MetricGovernance.MAX_DISTRIBUTION_WINDOW_SECONDS
                    && (!submitted.isFloatingPointNumber() || submitted.canConvertToExactIntegral());
        }
        return windowSeconds >= 1 && windowSeconds <= 86400;
    }

    private void validateInput(String provider) {
        String control = input.get("temporalAggregation");
        if ("percentile".equals(reducer) || MetricGovernance.DISTRIBUTION_WINDOW.equals(control)) {
            if (!"percentile".equals(reducer) || !MetricGovernance.DISTRIBUTION_WINDOW.equals(control)
                    || !WarehouseConstants.GREPTIME_PROMQL.equals(provider) || !MetricGovernance.QUANTILES.containsKey(input.get("aggregation"))
                    || !nativeMetric().matches("[a-zA-Z_:][a-zA-Z0-9_:]*") || DerivedMetric.named(nativeMetric()) || input.containsKey("limit")
                    || factor != null || change != null || countRatioDenominator != null || alternateProvider != null) {
                throw invalid();
            }
            return;
        }
        if (DerivedMetric.named(nativeMetric())) {
            if (!"raw".equals(control) || !WarehouseConstants.GREPTIME_PROMQL.equals(provider) || input.containsKey("limit")
                    || input.containsKey("operationName") || factor != null || change != null || alternateProvider != null
                    || windowSeconds > maximumSteppedWindow(input.get("step"))) {
                throw invalid();
            }
            return;
        }
        if (control == null || !nativeMetric().matches("[a-zA-Z_:][a-zA-Z0-9_:]*")) {
            throw invalid();
        }
        var weighting = MetricWeightedGauge.read(control);
        if (weighting != null) {
            validateWeighting(weighting, provider);
            return;
        }
        if (alternateProvider != null) {
            throw invalid();
        }
        if (change != null) {
            validateDifference(control, provider);
            return;
        }
        var selection = MetricWindowSelection.read(control);
        var interpolation = MetricInterpolation.read(control);
        String temporal = selection == null ? control : selection.temporal();
        if (selection != null && ("outliers".equals(selection.selection().mode()) || legacyRollup(temporal)) && input.containsKey("limit")) {
            throw invalid();
        }
        var modifier = MetricTypeModifier.read(control);
        if (factor != null && (modifier == null || !Double.isFinite(factor))) {
            throw invalid();
        }
        if (interpolation != null || modifier != null) {
            // The console applies an explicit series limit before reporting its frame count.
            if (input.containsKey("limit")) {
                throw invalid();
            }
            temporal = modifier == null ? interpolation.temporal() : modifier.temporal();
        }
        String step = input.get("step");
        long maximum;
        if (temporal.startsWith(MetricRollupPlan.PREFIX) && MetricWindowReader.ROLLUP_PROVIDER.equals(provider)) {
            var rollup = MetricRollupPlan.forRead(temporal);
            if (interpolation != null && (!"fixed".equals(rollup.mode()) || !rollup.layers().isEmpty())) {
                throw invalid();
            }
            rollup.validate(input.getOrDefault("aggregation", "sum"), input.get("groupBy"), step);
            maximum = maximumRollupWindow(rollup, step);
        } else if (interpolation != null && MetricWindowReader.ROLLUP_PROVIDER.equals(provider) && "raw".equals(temporal)) {
            var raw = MetricRollupPlan.forRead(MetricRollupPlan.OBSERVATIONS + "raw");
            raw.validate(input.get("aggregation"), input.get("groupBy"), step);
            maximum = maximumSteppedWindow(step);
        } else if (modifier != null) {
            maximum = maximumModifierWindow(temporal, provider, step);
        } else if (selection != null && WarehouseConstants.GREPTIME_PROMQL.equals(provider) && Set.of("raw", "rate", "increase", "delta").contains(temporal)) {
            maximum = maximumSteppedWindow(step);
        } else if (selection != null && WarehouseConstants.GREPTIME_PROMQL.equals(provider) && legacyRollup(temporal)) {
            maximum = maximumLegacyWindow(temporal, step, true);
            if (windowSeconds < Integer.parseInt(step)) {
                throw invalid();
            }
        } else {
            throw invalid();
        }
        if (windowSeconds > maximum) {
            throw invalid();
        }
    }

    private void validateWeighting(MetricWeightedGauge.Request weighting, String provider) {
        if (factor != null || change != null || input.containsKey("limit")) {
            throw invalid();
        }
        var rollup = MetricRollupPlan.forRead(weighting.temporal());
        String space = input.getOrDefault("aggregation", "sum");
        String step = input.get("step");
        long width = MetricWeightedGauge.seconds(weighting.temporal(), step, space);
        if (rollup == null) {
            if (maximumSteppedWindow(step) != MAX_INTERVALS * width) {
                throw invalid();
            }
        } else {
            rollup.validate(space, input.get("groupBy"), step);
        }
        if (windowSeconds < width || windowSeconds > MAX_INTERVALS * width
                || !WeightedMetricThreshold.providers(weighting.automatic() && rollup == null, provider, alternateProvider)) {
            throw invalid();
        }
    }

    private void validateDifference(String control, String provider) {
        if (!ObservedMetricDifferences.supports(change) || factor != null || input.containsKey("limit")
                || !MetricWindowReader.ROLLUP_PROVIDER.equals(provider) || !control.startsWith(MetricRollupPlan.OBSERVATIONS)) {
            throw invalid();
        }
        var rollup = MetricRollupPlan.forRead(control);
        String step = input.get("step");
        rollup.validate(input.getOrDefault("aggregation", "sum"), input.get("groupBy"), step);
        if (!rollup.layers().isEmpty() || !"raw".equals(rollup.mode()) && windowSeconds > maximumRollupWindow(rollup, step)) {
            throw invalid();
        }
    }

    private long maximumModifierWindow(String temporal, String provider, String step) {
        var raw = MetricRollupPlan.forRead(MetricRollupPlan.OBSERVATIONS + "raw");
        raw.validate(input.get("aggregation"), input.get("groupBy"), step);
        boolean gauge = WarehouseConstants.GREPTIME_PROMQL.equals(provider);
        if (gauge && Set.of("raw", "rate", "increase", "delta").contains(temporal)) {
            return maximumSteppedWindow(step);
        }
        return maximumLegacyWindow(temporal, step, gauge);
    }

    static boolean legacyRollup(String temporal) {
        return temporal.startsWith("nested_") || temporal.startsWith("rollup_") && !temporal.startsWith(MetricRollupPlan.PREFIX);
    }

    private static long maximumLegacyWindow(String temporal, String step, boolean allowNested) {
        long maximum = maximumSteppedWindow(step);
        // A declared gauge retains its original PromQL rollups. Counts and rates use the native bucket width.
        int width;
        if (allowNested && temporal.startsWith("nested_")) {
            String[] layers = temporal.substring("nested_".length()).split("_after_", -1);
            if (layers.length != 2) {
                throw invalid();
            }
            width = MetricTypeBuckets.seconds("rollup_" + layers[0], step);
            if (width <= MetricTypeBuckets.seconds("rollup_" + layers[1], step)) {
                throw invalid();
            }
        } else {
            if (temporal.startsWith(MetricRollupPlan.PREFIX)) {
                throw invalid();
            }
            width = MetricTypeBuckets.seconds(temporal, step);
        }
        if (width != Integer.parseInt(step)) {
            throw invalid();
        }
        return maximum;
    }

    private static long maximumSteppedWindow(String step) {
        if (step == null || !step.matches("[1-9][0-9]{0,4}") || Long.parseLong(step) > 86400) {
            throw invalid();
        }
        return MAX_INTERVALS * Long.parseLong(step);
    }

    private static long maximumRollupWindow(MetricRollupPlan rollup, String step) {
        if (rollup.calendar() != null) {
            return 86400;
        }
        if ("moving".equals(rollup.mode())) {
            return MAX_INTERVALS * Long.parseLong(step.trim());
        }
        int stride = rollup.intervalSeconds();
        long padding = 0;
        for (var layer : rollup.layers()) {
            if ("time".equals(layer.kind())) {
                // A non-divisible layer can floor an earlier bucket across the next boundary.
                if (layer.intervalSeconds() % stride != 0) {
                    padding += stride;
                }
                stride = layer.intervalSeconds();
            }
        }
        return MAX_INTERVALS * stride - padding;
    }

    String queryMode() {
        if ("percentile".equals(reducer)) {
            return MetricGovernance.DISTRIBUTION_WINDOW;
        }
        if (DerivedMetric.named(nativeMetric())) {
            return "derived";
        }
        if (change != null) {
            return "observations";
        }
        String temporal = input.get("temporalAggregation");
        if (MetricWeightedGauge.read(temporal) != null) {
            return "weighted";
        }
        if (MetricTypeModifier.read(temporal) != null) {
            return "type-modifier";
        }
        if (MetricInterpolation.read(temporal) != null) {
            return "interpolation";
        }
        var selection = MetricWindowSelection.read(temporal);
        return selection == null ? "rollup" : selection.selection().mode();
    }

    boolean requiresDeclaredGauge(String provider) {
        var modifier = MetricTypeModifier.read(input.get("temporalAggregation"));
        if (modifier == null || !MetricWindowReader.ROLLUP_PROVIDER.equals(provider)) {
            return false;
        }
        var rollup = MetricRollupPlan.forRead(modifier.temporal());
        return rollup != null && (!"fixed".equals(rollup.mode()) || !rollup.layers().isEmpty());
    }

    private String nativeMetric() {
        return MetricEquivalences.physicalName(input.getOrDefault("query", ""), false);
    }

    CollectorScopedMetricsQueryService.Request request(String owner, long now, long seconds) {
        return request(owner, now, seconds, input.get("query"), input.get("filter"));
    }

    CollectorScopedMetricsQueryService.Request request(String owner, long now, long seconds, String metric, String filter) {
        if (owner == null || owner.isBlank()) {
            throw invalid();
        }
        long end = now - 1000L * offsetSeconds;
        String entity = input.get("entityId");
        return new CollectorScopedMetricsQueryService.Request(owner, entity == null ? null : Long.valueOf(entity), input.get("entityType"),
                end - 1000L * seconds, end, input.get("serviceName"), input.get("serviceNamespace"), input.get("environment"),
                input.get("collectorId"), input.get("instance"), input.get("endpoint"), MetricEquivalences.physicalName(metric, false), filter,
                input.get("groupBy"), input.get("aggregation"), input.get("temporalAggregation"), input.get("step"),
                input.get("limit"), input.get("operationName"));
    }

    boolean matches(double value) {
        return WindowThresholdComparison.matches(comparator, value, threshold);
    }

    private static AlertExpressionException invalid() {
        return new AlertExpressionException("Invalid native metric window or provider.");
    }
}
