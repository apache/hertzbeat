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

import java.util.ArrayList;
import java.util.DoubleSummaryStatistics;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import org.apache.hertzbeat.alert.service.MetricWindowReader;
import org.apache.hertzbeat.alert.service.MetricWindowGroup;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.query.MetricWindowSelection;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.metrics.interpolation.InterpolationWindowReduction;
import org.apache.hertzbeat.observability.metrics.interpolation.ObservedMetricDifferences;
import org.apache.hertzbeat.observability.metrics.rollup.MetricRollupPlan;
import org.apache.hertzbeat.observability.metrics.rollup.MetricWeightedGauge;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.apache.hertzbeat.observability.metrics.governance.MetricGovernance;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/** Periodic metric evaluation through the same scoped reader as the applied SQL rollup graph. */
@Component
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
public class ScopedMetricWindowReader implements MetricWindowReader {
    private final CollectorScopedMetricsQueryService console;

    public ScopedMetricWindowReader(CollectorScopedMetricsQueryService console) {
        this.console = console;
    }

    @Override
    public void validate(String expression, String provider) {
        var plan = MetricWindowThreshold.parse(expression, provider);
        String temporal = plan.input().get("temporalAggregation");
        boolean readsPhysicalSamples = MetricWeightedGauge.read(temporal) != null
                || plan.change() != null && (MetricRollupPlan.OBSERVATIONS + "raw").equals(temporal);
        boolean distribution = "percentile".equals(plan.reducer());
        if (distribution || readsPhysicalSamples || plan.requiresDeclaredGauge(provider)) {
            // Physical submission counts depend on the actual window. Checking the gauge declaration alone needs one second.
            var probe = plan.request(AuthTokenRequestContext.currentAuthenticatedWorkspaceId(), System.currentTimeMillis(), readsPhysicalSamples || distribution ? plan.windowSeconds() : 1);
            measure(plan, probe, provider);
        }
    }

    @Override
    public List<Map<String, Object>> read(String workspace, String expression, String provider) {
        return readAt(workspace, expression, provider, System.currentTimeMillis());
    }

    @Override
    public List<Map<String, Object>> readScheduled(String workspace, String expression, String provider) {
        return evaluate(workspace, expression, provider, System.currentTimeMillis(), true);
    }

    List<Map<String, Object>> readAt(String workspace, String expression, String provider, long now) {
        return evaluate(workspace, expression, provider, now, false);
    }

    private List<Map<String, Object>> evaluate(String workspace, String expression, String provider, long now, boolean scheduled) {
        var plan = MetricWindowThreshold.parse(expression, provider);
        var first = plan.request(workspace, now, plan.windowSeconds());
        var measured = measure(plan, first, provider);
        var denominator = plan.countRatioDenominator();
        if (denominator != null) {
            var second = plan.request(workspace, now, plan.windowSeconds(), denominator.query(), denominator.filter());
            var totals = first.equals(second) ? measured : measure(plan, second, provider);
            measured = CountRatioThreshold.divide(measured, totals);
        }
        return measured.stream().map(group -> group.thresholdRow(plan, scheduled)).toList();
    }

    record Measurement(Map<String, String> labels, double value, boolean nativeGroup) {
        Measurement {
            Objects.requireNonNull(labels);
        }

        Map<String, Object> thresholdRow(MetricWindowThreshold plan, boolean scheduled) {
            Map<String, Object> row = nativeGroup && scheduled ? new MetricWindowGroup(labels) : new HashMap<>(labels);
            if (nativeGroup && labels.containsKey("__value__")) {
                row.put("metric.__value__", labels.get("__value__"));
            }
            row.put("__value__", plan.matches(value) ? value : null);
            return row;
        }
    }

    private List<Measurement> measure(MetricWindowThreshold plan, CollectorScopedMetricsQueryService.Request request, String provider) {
        try {
            boolean modified = "type-modifier".equals(plan.queryMode());
            boolean distribution = "percentile".equals(plan.reducer());
            String expectedReader = distribution ? MetricWindowReader.ROLLUP_PROVIDER : provider;
            var weighting = MetricWeightedGauge.read(request.temporalAggregation());
            OtlpMetricsConsoleDto result = modified || weighting != null ? console.queryCompleteGroups(request) : console.query(request);
            if (result == null || weighting == null && (!expectedReader.equals(result.getDatasource()) || !plan.queryMode().equals(result.getQueryMode()))
                    || result.getContext() == null || !Objects.equals(request.start(), result.getContext().getStart())
                    || !Objects.equals(request.end(), result.getContext().getEnd())
                    || result.getResults() == null || !Integer.valueOf(200).equals(result.getResults().getStatus())
                    || result.getResults().getFrames() == null || result.getResults().getMsg() != null || result.getErrorMessage() != null) {
                throw unavailable();
            }
            if (weighting != null) {
                WeightedMetricThreshold.requireSource(weighting, request, result);
            }
            var frames = result.getResults().getFrames();
            boolean interpolation = "interpolation".equals(result.getQueryMode());
            boolean differences = plan.change() != null;
            var selection = MetricWindowSelection.read(request.temporalAggregation());
            // Existing rank definitions keep their persisted alert identities. Legacy-rollup selections are newly supported.
            boolean measuredSelection = selection != null && ("outliers".equals(result.getQueryMode()) || MetricWindowThreshold.legacyRollup(selection.temporal()));
            if (distribution) {
                requireSqlSummary(request, result.getQuery(), request.temporalAggregation());
            }
            boolean nativeGroups = distribution || "derived".equals(result.getQueryMode()) || weighting != null || interpolation || modified || differences || measuredSelection;
            if (nativeGroups && (!request.workspaceId().equals(result.getContext().getWorkspaceId())
                    || (interpolation || modified) && !request.temporalAggregation().equals(result.getQuery()))) {
                throw unavailable();
            }
            if (measuredSelection) {
                if (result.getQuery() == null || result.getQuery().isBlank()) {
                    throw unavailable();
                }
                if (MetricWindowReader.ROLLUP_PROVIDER.equals(provider)) {
                    requireSqlSummary(request, result.getQuery(), selection.temporal());
                }
            }
            long nonEmpty = modified || weighting != null ? frames.stream().filter(frame -> !frame.getData().isEmpty()).count() : frames.size();
            if ((nativeGroups || "rank".equals(result.getQueryMode())) && (result.getStats() == null || result.getStats().getTotalSeries() != frames.size()
                    || result.getStats().getNonEmptySeries() != nonEmpty)) {
                throw unavailable();
            }
            if (differences) {
                frames = differenceFrames(plan, request, result);
            }
            var rows = new ArrayList<Measurement>();
            var groups = new HashSet<Map<String, String>>();
            for (var frame : frames) {
                if (plan.countRatioDenominator() != null && !request.query().replaceAll("_+", "_").equals(frame.getSchema().getFields().getLast().getName())) {
                    throw unavailable();
                }
                var labels = frame.getSchema().getLabels();
                if (distribution && (!request.query().replaceAll("_+", "_").equals(frame.getSchema().getFields().getLast().getName())
                        || frame.getData().size() != 1 || frame.getData().getFirst().length != 2
                        || !(frame.getData().getFirst()[0] instanceof Number tick) || tick.longValue() != request.end())) {
                    throw unavailable();
                }
                if (weighting != null) {
                    labels = WeightedMetricThreshold.group(request, labels);
                }
                if (nativeGroups && !groups.add(labels)) {
                    throw unavailable();
                }
                var value = reduce(frame, plan, weighting == null ? result.getQueryMode() : "weighted", result.getDatasource(), measuredSelection);
                if (measuredSelection && value == null) {
                    throw unavailable();
                }
                if (value != null) {
                    rows.add(new Measurement(labels, value, nativeGroups));
                }
            }
            return rows;
        } catch (RuntimeException failure) {
            throw unavailable();
        }
    }

    private static List<DatasourceQueryData.SchemaData> differenceFrames(MetricWindowThreshold plan,
            CollectorScopedMetricsQueryService.Request request, OtlpMetricsConsoleDto result) {
        requireSqlSummary(request, result.getQuery(), request.temporalAggregation());
        var grouped = ObservedMetricDifferences.group(result.getResults().getFrames(), request.query().replaceAll("_+", "_"), plan.sourceUnit(),
                spatialAggregation(request), plan.change());
        if ("abs_diff".equals(plan.change())) {
            // Operate on the newly grouped differences, before the display conversion and the monitor's time reducer.
            grouped.forEach(frame -> frame.getData().forEach(point -> point[1] = Math.abs((double) point[1])));
        }
        return grouped;
    }

    private static String spatialAggregation(CollectorScopedMetricsQueryService.Request request) {
        return request.aggregation() == null || request.aggregation().isBlank() ? "sum" : request.aggregation().trim().toLowerCase(Locale.ROOT);
    }

    static void requireSqlSummary(CollectorScopedMetricsQueryService.Request request, String query, String temporal) {
        var summary = JsonUtil.fromJson(query);
        String metric = request.query().replaceAll("_+", "_");
        String group = request.groupBy() == null || request.groupBy().isBlank() ? null : request.groupBy();
        if (!metric.equals(summary.path("query").asString()) || !temporal.equals(summary.path("temporalAggregation").asString())
                || !spatialAggregation(request).equals(summary.path("aggregation").asString()) || !Objects.equals(group, summary.path("groupBy").asString(null))) {
            throw unavailable();
        }
    }

    private static boolean matchesSourceUnit(MetricWindowThreshold plan, DatasourceQueryData.MetricSchema schema, String provider) {
        String unit = schema.getFields().getLast().getUnit();
        if (Objects.equals(plan.sourceUnit(), unit)) {
            return true;
        }
        // The console marks units added to unscaled rollup samples. Never infer a unit conversion.
        if (plan.sourceUnit() != null || plan.scale() != 1D || !WarehouseConstants.GREPTIME_PROMQL.equals(provider)
                || unit == null || unit.isBlank() || schema.getMeta() == null) {
            return false;
        }
        String aggregation = plan.input().getOrDefault("aggregation", "sum");
        String marker = MetricGovernance.QUANTILES.containsKey(aggregation)
                ? OtlpMetricsConsoleDto.PERCENTILE_ROLLUP_UNIT : OtlpMetricsConsoleDto.GAUGE_ROLLUP_UNIT;
        return unit.equals(schema.getMeta().get(marker));
    }

    private static Double reduce(DatasourceQueryData.SchemaData frame, MetricWindowThreshold plan, String mode, String provider,
                                 boolean measuredSelection) {
        var fields = frame.getSchema().getFields();
        if (fields.size() != 2 || !"time".equals(fields.getFirst().getType()) || !"number".equals(fields.getLast().getType())
                || !matchesSourceUnit(plan, frame.getSchema(), provider)) {
            throw unavailable();
        }
        if ("percentile".equals(plan.reducer())) {
            if (frame.getData().size() != 1 || frame.getData().getFirst().length != 2
                    || !(frame.getData().getFirst()[1] instanceof Number value) || !Double.isFinite(value.doubleValue())) {
                throw unavailable();
            }
            return InterpolationWindowReduction.displayed(value.doubleValue(), plan.scale());
        }
        if ("derived".equals(mode)) {
            // Computed scalar frames retain explicit nulls for undefined arithmetic on the evaluation grid.
            var measured = frame.getData().stream().filter(point -> point[1] != null).toList();
            return InterpolationWindowReduction.reduceMeasured(new DatasourceQueryData.SchemaData(frame.getSchema(), measured),
                    plan.reducer(), plan.scale(), true);
        }
        if (measuredSelection) {
            return InterpolationWindowReduction.reduceMeasured(frame, plan.reducer(), plan.scale(), true);
        }
        if ("weighted".equals(mode) || "type-modifier".equals(mode) || "observations".equals(mode)) {
            return InterpolationWindowReduction.reduceMeasured(frame, plan.reducer(), plan.scale(),
                    WarehouseConstants.GREPTIME_PROMQL.equals(provider), plan.factor() == null ? 1D : plan.factor());
        }
        if ("interpolation".equals(mode)) {
            return InterpolationWindowReduction.reduce(frame, plan.reducer(), plan.scale());
        }
        var samples = new DoubleSummaryStatistics();
        for (Object[] point : frame.getData()) {
            if (point.length != 2) {
                throw unavailable();
            }
            if (point[1] != null) {
                double measured = Double.parseDouble(point[1].toString());
                if (Double.isFinite(measured)) {
                    samples.accept(InterpolationWindowReduction.displayed(measured, plan.scale()));
                }
            }
        }
        if (samples.getCount() == 0) {
            return null;
        }
        double value = switch (plan.reducer()) {
            case "min" -> samples.getMin();
            case "max" -> samples.getMax();
            case "sum" -> samples.getSum();
            case "avg" -> samples.getAverage();
            default -> throw unavailable();
        };
        if (!Double.isFinite(value)) {
            throw unavailable();
        }
        return value;
    }

    private static AlertExpressionException unavailable() {
        return new AlertExpressionException("Native metric window evaluation is unavailable.");
    }
}
