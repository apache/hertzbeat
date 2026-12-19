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

package org.apache.hertzbeat.observability.metrics.service.impl;

import java.time.Duration;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.common.observability.query.MetricReferenceJoin;
import org.apache.hertzbeat.observability.metrics.reference.MetricReferenceEnrichment;
import org.apache.hertzbeat.observability.metrics.reference.MetricReferenceLookup;
import org.springframework.dao.DataAccessException;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricActivity;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.MetricEquivalences;
import org.springframework.beans.factory.annotation.Autowired;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.query.MetricWindowSelection;
import org.apache.hertzbeat.common.observability.query.MetricInterpolation;
import org.apache.hertzbeat.common.observability.query.MetricTypeModifier;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricLabelsDto;
import org.apache.hertzbeat.observability.metrics.inventory.MetricCardinality;
import org.apache.hertzbeat.observability.metrics.exemplars.MetricExemplars;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpMetricSemanticLabels;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes;
import org.apache.hertzbeat.observability.ingestion.service.OtlpIngestionWorkspaceService;
import org.apache.hertzbeat.observability.metrics.governance.MetricGovernance;
import org.apache.hertzbeat.observability.metrics.derived.DerivedMetric;
import org.apache.hertzbeat.observability.metrics.rollup.MetricRollupPlan;
import org.apache.hertzbeat.observability.metrics.rollup.MetricWeightedGauge;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.observability.shared.query.TelemetryQueryContextScope;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

/**
 * Collector-scoped metrics query boundary. It never rewrites arbitrary PromQL.
 */
@Service
@RequiredArgsConstructor(onConstructor_ = @Autowired)
public class CollectorScopedMetricsQueryServiceImpl implements CollectorScopedMetricsQueryService {

    private static final Pattern SIMPLE_METRIC_NAME = Pattern.compile("[A-Za-z_:][A-Za-z0-9_:]*");
    private static final Pattern COLLECTOR_ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._:-]{0,127}");
    private static final Duration MAX_TIME_RANGE = Duration.ofDays(1);
    private static final int MAX_SERIES = 32;
    private static final int MAX_POINTS_PER_SERIES = 1_200;
    private static final int MAX_HISTOGRAM_SERIES = 64;
    private static final int MAX_TOTAL_POINTS = MAX_SERIES * MAX_POINTS_PER_SERIES;
    private static final Set<String> AGGREGATIONS = MetricGovernance.AGGREGATIONS;
    private static final Set<String> TEMPORAL_AGGREGATIONS = Set.of("raw", "rate", "increase", "delta", MetricGovernance.DISTRIBUTION_WINDOW);

    private final OtlpIngestionWorkspaceService workspaceService;

    private final GreptimeMetricActivity activityStore;

    @Autowired(required = false)
    private MetricReferenceLookup referenceTables;

    public CollectorScopedMetricsQueryServiceImpl(OtlpIngestionWorkspaceService workspaceService) {
        this(workspaceService, null);
    }

    @Override
    public OtlpMetricsConsoleDto query(Request request) {
        return query(request, false, null, null);
    }

    @Override
    public OtlpMetricsConsoleDto queryCompleteGroups(Request request) {
        return query(request, true, null, null);
    }

    @Override
    public OtlpMetricsConsoleDto queryWithReference(Request request, MetricReferenceJoin join, String tableWorkspace) {
        if (referenceTables == null) {
            throw new TelemetryStorageUnavailableException();
        }
        if (join == null || !StringUtils.hasText(tableWorkspace) || !TelemetrySourceContext.isSelf() && !tableWorkspace.equals(request.workspaceId())) {
            throw new ObservabilityQueryRequestException();
        }
        try {
            join.requireGrouping(request.groupBy());
            return query(request, false, join, tableWorkspace);
        } catch (IllegalArgumentException invalid) {
            throw new ObservabilityQueryRequestException();
        } catch (DataAccessException unavailable) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    private OtlpMetricsConsoleDto query(Request request, boolean completeGroups, MetricReferenceJoin join, String tableWorkspace) {
        String workspaceId = requireWorkspaceId(request.workspaceId());
        boolean combined = "combined".equals(request.semanticMode());
        if (request.semanticMode() != null && !combined && !"native".equals(request.semanticMode())) { throw new ObservabilityQueryRequestException(); }
        String requestedTemporal = StringUtils.trimWhitespace(request.temporalAggregation());
        var weighting = MetricWeightedGauge.read(requestedTemporal);
        String control = weighting == null ? requestedTemporal : weighting.temporal();
        var modifier = MetricTypeModifier.read(control);
        if (completeGroups && (request.limit() != null || weighting == null && modifier == null || weighting != null && combined)) {
            throw new ObservabilityQueryRequestException();
        }
        if (modifier != null) { control = modifier.temporal(); }
        var interpolation = MetricInterpolation.read(control);
        if (interpolation != null) { control = interpolation.temporal(); }
        var population = MetricWindowSelection.read(control);
        if (population != null) { control = population.temporal(); }
        MetricRollupPlan rollup = MetricRollupPlan.forRead(control);
        boolean bucketRead = weighting == null && modifier == null && interpolation == null;
        long maxRange = rollup != null && (rollup.calendar() != null || bucketRead) ? rollup.maximumWindowMillis() : MAX_TIME_RANGE.toMillis();
        boolean pooledDistribution = !combined && join == null && MetricGovernance.DISTRIBUTION_WINDOW.equalsIgnoreCase(requestedTemporal);
        if (pooledDistribution) {
            // Pooled distributions read physical reports and return one value per group, independent of the graph step.
            maxRange = MetricGovernance.MAX_DISTRIBUTION_WINDOW_SECONDS * 1000;
        }
        long start = requireExactTimeWindow(request.start(), request.end(), maxRange);
        long end = request.end();
        if (pooledDistribution && !MetricGovernance.validDistributionWindowMillis(end - start)) {
            throw new ObservabilityQueryRequestException();
        }
        String collectorId = normalizeCollectorId(request.collectorId());
        TelemetryQueryContextScope queryContextScope = new TelemetryQueryContextScope(
                request.instance(), request.endpoint());
        String query = MetricEquivalences.physicalName(StringUtils.trimWhitespace(request.query()), combined);
        if (!StringUtils.hasText(query) || !SIMPLE_METRIC_NAME.matcher(query).matches() && (combined || !DerivedMetric.named(query))) {
            throw new ObservabilityQueryRequestException();
        }
        String aggregation = normalizeAllowlistedControl(request.aggregation(), "sum", AGGREGATIONS);
        String temporalAggregation = rollup == null ? normalizeTemporalAggregation(control) : control;
        String step;
        if (rollup == null) {
            step = legacyStep(temporalAggregation, start, end, request.step());
        } else {
            rollup.validate(aggregation, request.groupBy(), request.step());
            step = "moving".equals(rollup.mode()) ? request.step().trim() : null;
        }
        int maxSeries = query.endsWith("_bucket") && !DerivedMetric.named(query) ? MAX_HISTOGRAM_SERIES : MAX_SERIES;
        if (population != null) {
            if (control.startsWith(MetricRollupPlan.OBSERVATIONS)) { throw new ObservabilityQueryRequestException(); }
            maxSeries = population.selection().limit();
            temporalAggregation = population.selection().control(temporalAggregation);
        }
        if (interpolation != null) {
            if (!("raw".equals(control) || rollup != null && "fixed".equals(rollup.mode()) && rollup.layers().isEmpty())
                    || population != null || control.startsWith(MetricRollupPlan.OBSERVATIONS)) { throw new ObservabilityQueryRequestException(); }
            temporalAggregation = request.temporalAggregation().trim();
        }
        if (modifier != null) {
            if (population != null || interpolation != null || control.startsWith(MetricRollupPlan.OBSERVATIONS)
                    || MetricGovernance.QUANTILES.containsKey(aggregation)) {
                throw new ObservabilityQueryRequestException();
            }
            temporalAggregation = request.temporalAggregation().trim();
        }
        // One extra frame distinguishes exactly the allowed population from a partial set at the same boundary.
        boolean innerJoin = join != null && "inner".equals(join.type());
        if (innerJoin && population != null) {
            // A population selection calculated before filtering cannot prove the inner-joined winners.
            throw new ObservabilityQueryRequestException();
        }
        String outputLimit = resolveSeriesLimit(request.limit(), maxSeries);
        String limit = completeGroups || innerJoin ? Integer.toString(maxSeries + 1) : outputLimit;
        String scopedFilter = applyCollectorFilter(request.filter(), collectorId);
        queryContextScope.validateMetricFilter(scopedFilter);
        var scoped = new Request(
                workspaceId, request.entityId(), request.entityType(), start, end, request.serviceName(),
                request.serviceNamespace(), request.environment(), collectorId, queryContextScope.instance(),
                queryContextScope.endpoint(), query, scopedFilter, request.groupBy(), aggregation,
                weighting != null ? requestedTemporal : temporalAggregation, step, limit, request.operationName(), request.semanticMode());
        // Only a saved automatic raw or legacy rollup binds its ordinary branch to the same Greptime source.
        boolean greptimeFallback = completeGroups && weighting != null && weighting.automatic() && rollup == null;
        OtlpMetricsConsoleDto result = readScoped(scoped, combined, greptimeFallback);
        if (!completeGroups && join == null && !combined && !StringUtils.hasText(request.step())
                && (weighting == null || weighting.automatic()) && "raw".equals(temporalAggregation) && !DerivedMetric.named(query)) {
            result = includeUnalignedEnd(scoped, result);
        }
        sanitizeAndBoundResponse(result, maxSeries);
        if (result != null && result.getContext() != null) {
            if ("native".equals(request.semanticMode())) { result.getContext().setSemanticMode("native"); }
            result.getContext().setCollectorId(collectorId);
            result.getContext().setInstance(queryContextScope.instance());
            result.getContext().setEndpoint(queryContextScope.endpoint());
        }
        if (join != null) {
            MetricReferenceEnrichment.apply(result, tableWorkspace, join, referenceTables, Integer.parseInt(outputLimit));
        }
        if (activityStore != null && GreptimeMetricActivity.executed(result)) {
            if (combined) {
                activityStore.queried(workspaceId, MetricEquivalences.tables(query));
            } else {
                activityStore.queried(workspaceId, query.replaceAll("_+", "_"));
            }
        }
        return result;
    }

    private OtlpMetricsConsoleDto readScoped(Request scoped, boolean combined, boolean greptimeFallback) {
        if (greptimeFallback) {
            return workspaceService.getMetricsConsoleWithGreptimeFallback(scoped);
        }
        return combined ? workspaceService.getCombinedMetricsConsole(scoped) : readBounded(scoped, scoped.start(), scoped.temporalAggregation());
    }

    private OtlpMetricsConsoleDto readBounded(Request scoped, long start, String temporal) {
        return workspaceService.getBoundedMetricsConsole(
                scoped.workspaceId(), scoped.entityId(), scoped.entityType(), start, scoped.end(), scoped.serviceName(), scoped.serviceNamespace(),
                scoped.environment(), scoped.collectorId(), scoped.instance(), scoped.endpoint(), scoped.query(), scoped.filter(), scoped.groupBy(),
                scoped.aggregation(), temporal, scoped.step(), scoped.limit(), scoped.operationName());
    }

    private OtlpMetricsConsoleDto includeUnalignedEnd(Request scoped, OtlpMetricsConsoleDto result) {
        // PromQL evaluates start + n * step. An isolated sample in the final partial step
        // can be the only data in an exact trace window. Probe that instant once, within the same scope.
        if (result == null || !"promql".equals(result.getQueryMode()) || !"no_matching_metrics".equals(result.getEmptyStateReason())
                || (scoped.end() - scoped.start()) % (Long.parseLong(scoped.step()) * 1_000L) == 0) {
            return result;
        }
        var last = readBounded(scoped, scoped.end(), "raw");
        if (last == null || "no_matching_metrics".equals(last.getEmptyStateReason())) {
            return result;
        }
        last.setContext(result.getContext());
        return last;
    }

    @Override
    public OtlpMetricsInventoryDto inventory(InventoryRequest request) {
        return inventory(request, null);
    }

    @Override
    public OtlpMetricsInventoryDto inventory(InventoryRequest request, String activity) {
        String workspaceId = requireWorkspaceId(request.workspaceId());
        String collectorId = normalizeCollectorId(request.collectorId());
        TelemetryQueryContextScope queryContextScope = new TelemetryQueryContextScope(
                request.instance(), request.endpoint());
        if (request.after() != null && !SIMPLE_METRIC_NAME.matcher(request.after()).matches()) {
            throw new ObservabilityQueryRequestException();
        }
        var scoped = new InventoryRequest(
                workspaceId, request.entityId(), request.entityType(), request.start(), request.end(), request.serviceName(),
                request.serviceNamespace(), request.environment(), collectorId, queryContextScope.instance(),
                queryContextScope.endpoint(), request.search(), request.limit(), request.runtimeOnly(), request.after());
        OtlpMetricsInventoryDto result = activity == null ? workspaceService.getMetricsInventory(scoped, null)
                : activityStore.inventory(workspaceId, activity, cutoff -> workspaceService.getMetricsInventory(scoped, cutoff));
        if (result != null && result.getContext() != null) {
            result.getContext().setCollectorId(collectorId);
            result.getContext().setInstance(queryContextScope.instance());
            result.getContext().setEndpoint(queryContextScope.endpoint());
        }
        return result;
    }

    @Override
    public OtlpMetricLabelsDto labels(LabelsRequest request) {
        return workspaceService.getMetricLabels(scopedEvidenceRequest(request, false));
    }

    @Override
    public MetricCardinality cardinality(LabelsRequest request) {
        return workspaceService.getMetricCardinality(scopedEvidenceRequest(request, false));
    }

    @Override
    public MetricExemplars exemplars(LabelsRequest request) {
        return workspaceService.getMetricExemplars(scopedEvidenceRequest(request, true));
    }

    private LabelsRequest scopedEvidenceRequest(LabelsRequest request, boolean allowInstant) {
        if (!request.validEvidenceWindow(allowInstant)) {
            throw new ObservabilityQueryRequestException();
        }
        String workspace = requireWorkspaceId(request.workspaceId());
        String collector = normalizeCollectorId(request.collectorId());
        var context = new TelemetryQueryContextScope(request.instance(), request.endpoint());
        String filter;
        try {
            filter = applyCollectorFilter(request.filter(), collector);
        } catch (IllegalArgumentException exception) {
            throw new ObservabilityQueryRequestException();
        }
        return new LabelsRequest(workspace, request.entityId(), request.entityType(),
                request.start(), request.end(), request.serviceName(), request.serviceNamespace(), request.environment(),
                collector, context.instance(), context.endpoint(), request.query(), filter, request.label(), request.limit(), request.operationName());
    }

    private String normalizeCollectorId(String collectorId) {
        String normalized = StringUtils.trimWhitespace(collectorId);
        if (!StringUtils.hasText(normalized)) {
            return null;
        }
        if (!COLLECTOR_ID.matcher(normalized).matches()) {
            throw new ObservabilityQueryRequestException();
        }
        return normalized;
    }

    private String applyCollectorFilter(String filter, String collectorId) {
        String normalizedFilter = StringUtils.trimWhitespace(filter);
        if (containsWorkspaceSelector(normalizedFilter)) {
            throw new IllegalArgumentException("Workspace must use the authenticated query scope");
        }
        if (!StringUtils.hasText(collectorId)) {
            return normalizedFilter;
        }
        if (StringUtils.hasText(normalizedFilter)
                && normalizedFilter.contains(OtlpMetricSemanticLabels.HERTZBEAT_COLLECTOR_ID)) {
            throw new IllegalArgumentException("Collector ID must use the dedicated query parameter");
        }
        return normalizedFilter;
    }

    private boolean containsWorkspaceSelector(String filter) {
        if (!StringUtils.hasText(filter)) {
            return false;
        }
        return filter.contains(OtlpMetricSemanticLabels.HERTZBEAT_WORKSPACE_ID)
                || OtlpResourceSemanticAttributes.HERTZBEAT_WORKSPACE_ID_KEYS.stream().anyMatch(filter::contains);
    }

    private String requireWorkspaceId(String workspaceId) {
        String normalized = StringUtils.trimWhitespace(workspaceId);
        if (!StringUtils.hasText(normalized)) {
            throw new TelemetryStorageUnavailableException();
        }
        return normalized;
    }

    private long requireExactTimeWindow(Long start, Long end, long maximum) {
        if (start == null || end == null || start <= 0 || end <= start
                || end - start > maximum) {
            throw new ObservabilityQueryRequestException();
        }
        return start;
    }

    private String normalizeAllowlistedControl(String value, String defaultValue, Set<String> allowedValues) {
        String normalized = StringUtils.trimWhitespace(value);
        if (!StringUtils.hasText(normalized)) {
            return defaultValue;
        }
        normalized = normalized.toLowerCase(Locale.ROOT);
        if (!allowedValues.contains(normalized)) {
            throw new ObservabilityQueryRequestException();
        }
        return normalized;
    }

    private String normalizeTemporalAggregation(String value) {
        String normalized = StringUtils.trimWhitespace(value);
        if (!StringUtils.hasText(normalized)) {
            return "raw";
        }
        normalized = normalized.toLowerCase(Locale.ROOT);
        if (TEMPORAL_AGGREGATIONS.contains(normalized)) {
            return normalized;
        }
        if (normalized.matches("nested_(avg|sum|min|max|count)_[1-9][0-9]{0,4}_after_"
                + "(avg|sum|min|max|count)_[1-9][0-9]{0,4}")) {
            String[] parts = normalized.split("_");
            long outer = Long.parseLong(parts[2]);
            long inner = Long.parseLong(parts[5]);
            if (outer > 86400 || inner > 86400 || outer <= inner) {
                throw new ObservabilityQueryRequestException();
            }
            return normalized;
        }
        if (!normalized.matches("rollup_(avg|sum|min|max|count)_[1-9][0-9]{0,4}")) {
            throw new ObservabilityQueryRequestException();
        }
        long seconds = Long.parseLong(normalized.substring(normalized.lastIndexOf('_') + 1));
        if (seconds > 86400) {
            throw new ObservabilityQueryRequestException();
        }
        return normalized;
    }

    private String legacyStep(String temporal, long start, long end, String requested) {
        String rollupStep = temporal.startsWith("rollup_") ? temporal.substring(temporal.lastIndexOf('_') + 1)
                : temporal.startsWith("nested_") ? temporal.split("_")[2] : null;
        String step = resolveEffectiveStep(start, end, StringUtils.hasText(requested) ? requested : rollupStep);
        if (rollupStep != null && !rollupStep.equals(step)) { throw new ObservabilityQueryRequestException(); }
        return step;
    }

    private String resolveEffectiveStep(long start, long end, String requestedStep) {
        long minimumStepSeconds = Math.max(
                1L,
                Math.ceilDiv(end - start, 1_000L * (MAX_POINTS_PER_SERIES - 1)));
        String normalized = StringUtils.trimWhitespace(requestedStep);
        long requestedSeconds = defaultStepSeconds(end - start);
        if (StringUtils.hasText(normalized)) {
            if (!normalized.matches("[1-9]\\d*")) {
                throw new ObservabilityQueryRequestException();
            }
            try {
                requestedSeconds = Long.parseLong(normalized);
            } catch (NumberFormatException exception) {
                throw new ObservabilityQueryRequestException();
            }
            if (requestedSeconds > Duration.ofDays(1).toSeconds()) {
                throw new ObservabilityQueryRequestException();
            }
        }
        return Long.toString(Math.max(requestedSeconds, minimumStepSeconds));
    }

    private long defaultStepSeconds(long rangeMillis) {
        if (rangeMillis <= Duration.ofHours(1).toMillis()) {
            return 30L;
        }
        if (rangeMillis <= Duration.ofHours(6).toMillis()) {
            return 60L;
        }
        return 300L;
    }

    private String resolveSeriesLimit(String requestedLimit, int maxSeries) {
        String normalized = StringUtils.trimWhitespace(requestedLimit);
        if (!StringUtils.hasText(normalized)) {
            return Integer.toString(maxSeries);
        }
        if (!normalized.matches("[1-9]\\d*")) {
            throw new ObservabilityQueryRequestException();
        }
        try {
            return Integer.toString(Math.min(Integer.parseInt(normalized), maxSeries));
        } catch (NumberFormatException exception) {
            throw new ObservabilityQueryRequestException();
        }
    }

    private void sanitizeAndBoundResponse(OtlpMetricsConsoleDto result, int maxSeries) {
        if (result == null) {
            return;
        }
        result.setErrorMessage(null);
        if (result.getResults() == null) {
            return;
        }
        DatasourceQueryData results = result.getResults();
        results.setMsg(null);
        List<DatasourceQueryData.SchemaData> frames = results.getFrames();
        if (frames == null) {
            return;
        }
        long totalPoints = frames.stream().filter(java.util.Objects::nonNull)
                .filter(frame -> frame.getData() != null).mapToLong(frame -> frame.getData().size()).sum();
        if (frames.size() > maxSeries || totalPoints > MAX_TOTAL_POINTS
                || frames.stream().anyMatch(this::exceedsPointBudget)) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    private boolean exceedsPointBudget(DatasourceQueryData.SchemaData frame) {
        return frame != null && frame.getData() != null && frame.getData().size() > MAX_POINTS_PER_SERIES;
    }
}
