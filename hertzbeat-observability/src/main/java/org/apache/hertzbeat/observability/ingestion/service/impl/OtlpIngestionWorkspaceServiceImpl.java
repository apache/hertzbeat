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

package org.apache.hertzbeat.observability.ingestion.service.impl;

import static org.apache.hertzbeat.observability.metrics.service.MetricConsoleStatistics.buildMetricsConsoleStats;
import static org.apache.hertzbeat.observability.metrics.service.MetricConsoleStatistics.deriveMetricsEmptyStateReason;

import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService.LabelsRequest;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricLabelsDto;
import org.apache.hertzbeat.observability.metrics.inventory.MetricCardinality;
import org.apache.hertzbeat.observability.metrics.exemplars.MetricExemplars;
import org.apache.hertzbeat.observability.shared.util.SignalFilterScanner;

import jakarta.servlet.http.HttpServletRequest;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.observability.dto.binding.OtlpEntityBindingSummaryDto;
import org.apache.hertzbeat.common.observability.dto.binding.TelemetryIdentitySnapshot;
import org.apache.hertzbeat.common.observability.dto.ingestion.OtlpIngestionGuideDto;
import org.apache.hertzbeat.common.observability.dto.ingestion.OtlpIngestionOverviewDto;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.query.MetricWindowSelection;
import org.apache.hertzbeat.common.observability.query.MetricInterpolation;
import org.apache.hertzbeat.common.observability.query.MetricTypeModifier;
import org.apache.hertzbeat.observability.metrics.interpolation.MetricInterpolationReader;
import org.apache.hertzbeat.observability.metrics.rank.MetricRankPopulation;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpRelatedMetricsDto;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageSchemaIncompatibleException;
import org.apache.hertzbeat.common.observability.model.EntityCanonicalIdentityRegistry;
import org.apache.hertzbeat.common.observability.dto.trace.TraceListItemDto;
import org.apache.hertzbeat.common.observability.gateway.ObservabilitySignalIntakeGateway;
import org.apache.hertzbeat.common.observability.gateway.ObservabilityWorkspaceQueryGateway;
import org.apache.hertzbeat.common.observability.dto.trace.TraceOverviewDto;
import org.apache.hertzbeat.observability.ingestion.service.OtlpIngestionWorkspaceService;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpMetricSemanticLabels;
import org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryRepository;
import org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryTypes;
import org.apache.hertzbeat.observability.metrics.inventory.MetricTagPolicy;
import org.apache.hertzbeat.observability.metrics.governance.MetricGovernance;
import org.apache.hertzbeat.observability.metrics.derived.DerivedMetric;
import org.apache.hertzbeat.observability.metrics.derived.DerivedMetricReader;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricLabels;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeCounterEpochs;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeCumulativeDistribution;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeDistributionWindow;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricRollups;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeSemanticGauges;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.MetricEquivalences;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricCardinality;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricExemplars;
import org.apache.hertzbeat.observability.metrics.rollup.MetricRollupPlan;
import org.apache.hertzbeat.observability.metrics.rollup.MetricTypeBuckets;
import org.apache.hertzbeat.observability.metrics.rollup.MetricGaugeCadence;
import org.apache.hertzbeat.observability.metrics.rollup.MetricWeightedGauge;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.observability.traces.service.EntityTraceQueryService;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.LogQueryRepository;
import org.apache.hertzbeat.warehouse.repository.MetricQueryRepository;
import org.apache.hertzbeat.warehouse.store.history.tsdb.HistoryDataReader;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;
import org.springframework.util.StringUtils;

/**
 * Unified OTLP ingestion workspace service.
 */
@Service
@Slf4j
public class OtlpIngestionWorkspaceServiceImpl implements OtlpIngestionWorkspaceService {

    private static final long LOOKBACK_MILLIS = Duration.ofHours(24).toMillis();
    private static final long DEFAULT_CONSOLE_LOOKBACK_MILLIS = Duration.ofHours(1).toMillis();
    private static final int SAMPLE_LIMIT = 20;
    private static final List<String> METRICS_ENTITY_CONTEXT_GROUP_LABELS = List.of(
            "__name__",
            "service_name",
            "service_namespace",
            "deployment_environment_name",
            "hertzbeat_entity_id",
            "hertzbeat_entity_type",
            "hertzbeat_entity_name"
    );
    private static final String DEFAULT_METRICS_GROUP_BY = String.join(", ", METRICS_ENTITY_CONTEXT_GROUP_LABELS);
    private static final String DEFAULT_METRICS_AGGREGATION = "sum";
    private static final String METRICS_CONSOLE_REF_ID = "otlp-metrics-console";
    private static final String RELATED_METRICS_REF_ID = "otlp-related-metrics";
    private static final Pattern METRICS_FILTER_MATCHER = Pattern.compile(
            "\\s*([A-Za-z_:][A-Za-z0-9_.:-]*)\\s*(=~|!~|!=|=)\\s*(?:\"((?:\\\\.|[^\"\\\\])*)\"|'((?:\\\\.|[^'\\\\])*)'|([^,\\s]+))\\s*"
    );
    private static final Pattern METRICS_COLON_FILTER_MATCHER = Pattern.compile(
            "([A-Za-z_][A-Za-z0-9_.-]*)\\s*:\\s*(.+)"
    );
    private static final Pattern METRICS_FILTER_LIST_OPERATOR_PATTERN = Pattern.compile(
            "\\s*([A-Za-z_:][A-Za-z0-9_.:-]*)\\s+(NOT\\s+IN|IN)\\s*(\\(.+\\))\\s*",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern METRICS_FILTER_TEXT_OPERATOR_PATTERN = Pattern.compile(
            "\\s*([A-Za-z_:][A-Za-z0-9_.:-]*)\\s+(NOT\\s+CONTAINS|CONTAINS)\\s+(.+)\\s*",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern METRICS_FILTER_PRESENCE_OPERATOR_PATTERN = Pattern.compile(
            "\\s*([A-Za-z_:][A-Za-z0-9_.:-]*)\\s+(NOT\\s+EXISTS|EXISTS)\\s*",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern SIMPLE_METRIC_NAME = Pattern.compile("[A-Za-z_:][A-Za-z0-9_:.-]*");
    private static final int DEFAULT_RECENT_SERVICE_LIMIT = 6;
    private static final int DEFAULT_RECENT_UNBOUND_CANDIDATE_LIMIT = 6;
    private static final int DEFAULT_RECENT_METRIC_NAME_LIMIT = 64;
    private static final int DEFAULT_METRICS_QUERY_CANDIDATE_LIMIT = 64;
    private static final int MAX_METRICS_SERIES_LIMIT = 100;
    private static final int DEFAULT_METRICS_SERIES_LIMIT = MAX_METRICS_SERIES_LIMIT;
    private static final int DEFAULT_RELATED_METRICS_LIMIT = 8;
    private static final int MAX_RELATED_METRICS_LIMIT = 32;
    private static final Set<String> WORKSPACE_INFRA_SERVICE_NAMES = Set.of(
            "otelcol-contrib",
            "otel-collector",
            "opentelemetry-collector",
            "jaeger",
            "prometheus",
            "grafana",
            "opensearch",
            "frontend-proxy"
    );

    private final EntityTraceQueryService entityTraceQueryService;
    private final ObservabilityWorkspaceQueryGateway workspaceQueryGateway;
    private final ObservabilitySignalIntakeGateway observabilitySignalIntakeGateway;
    private final OtlpIngestionGuideFactory guideFactory;
    private final LogQueryRepository logQueryRepository;
    private final MetricQueryRepository metricQueryRepository;
    private final List<MetricInventoryRepository> metricInventoryRepositories;
    private final List<HistoryDataReader> historyDataReaders;
    private final List<GreptimeSqlQueryExecutor> greptimeSqlQueryExecutors;
    private final List<GreptimeProperties> greptimeProperties;

    private MetricGovernance metricGovernance = (workspace, kind, keys) -> Map.of();

    @Autowired(required = false)
    void setMetricGovernance(MetricGovernance governance) {
        this.metricGovernance = governance;
    }

    @Autowired(required = false)
    private DerivedMetric.Source derivedMetrics;

    private MetricTagPolicy.Source tagPolicies = (workspace, metric) -> MetricTagPolicy.ALL;

    @Autowired(required = false)
    void setTagPolicies(MetricTagPolicy.Source source) {
        this.tagPolicies = source;
    }

    private MetricTagPolicy tagPolicy(OtlpMetricsConsoleDto.Context context, String name) {
        return TelemetrySourceContext.isSelf() ? MetricTagPolicy.ALL : tagPolicies.current(context.getWorkspaceId(), name);
    }

    public OtlpIngestionWorkspaceServiceImpl(EntityTraceQueryService entityTraceQueryService,
                                             ObservabilityWorkspaceQueryGateway workspaceQueryGateway,
                                             @Qualifier("telemetryIntakeServiceImpl")
                                             ObservabilitySignalIntakeGateway observabilitySignalIntakeGateway,
                                             OtlpIngestionGuideFactory guideFactory,
                                             LogQueryRepository logQueryRepository,
                                             MetricQueryRepository metricQueryRepository,
                                             List<MetricInventoryRepository> metricInventoryRepositories,
                                             List<HistoryDataReader> historyDataReaders,
                                             List<GreptimeSqlQueryExecutor> greptimeSqlQueryExecutors,
                                             List<GreptimeProperties> greptimeProperties) {
        this.entityTraceQueryService = entityTraceQueryService;
        this.workspaceQueryGateway = workspaceQueryGateway;
        this.observabilitySignalIntakeGateway = observabilitySignalIntakeGateway;
        this.guideFactory = guideFactory;
        this.logQueryRepository = logQueryRepository;
        this.metricQueryRepository = metricQueryRepository;
        this.metricInventoryRepositories = safeBeanList(metricInventoryRepositories);
        this.historyDataReaders = safeBeanList(historyDataReaders);
        this.greptimeSqlQueryExecutors = safeBeanList(greptimeSqlQueryExecutors);
        this.greptimeProperties = safeBeanList(greptimeProperties);
    }

    OtlpIngestionOverviewDto getOverview() {
        return getOverview(AuthTokenScopes.DEFAULT_WORKSPACE_ID);
    }

    @Override
    public OtlpIngestionOverviewDto getOverview(String workspaceId) {
        String workspace = requireWorkspace(workspaceId);
        long now = System.currentTimeMillis();
        long start = now - LOOKBACK_MILLIS;
        List<LogEntry> recentLogs = queryRecentLogs(workspace, start, now);
        List<LogEntry> externalLogs = recentLogs.stream().filter(this::isExternalLog).toList();
        List<TraceListItemDto> recentTraces = entityTraceQueryService
                .queryRecentTraces(workspace, start, now, SAMPLE_LIMIT)
                .getContent();
        List<TraceListItemDto> externalTraces = recentTraces.stream().filter(this::isExternalTrace).toList();
        TraceOverviewDto traceOverview = new TraceOverviewDto(
                externalTraces.size(),
                (int) externalTraces.stream().filter(item -> "error".equalsIgnoreCase(item.getStatus())).count(),
                externalTraces.stream().map(TraceListItemDto::getObservedEndTime).filter(Objects::nonNull).max(Long::compareTo).orElse(null),
                externalTraces.stream().anyMatch(item -> item.getObservedEndTime() != null && item.getObservedEndTime() >= now - LOOKBACK_MILLIS)
        );
        List<TelemetryIdentitySnapshot> identitySnapshots =
                observabilitySignalIntakeGateway.collectRecentExternalIdentitySnapshots(
                        workspace, externalLogs, externalTraces, List.of());
        List<TelemetryIdentitySnapshot> otlpMetricSnapshots = identitySnapshots.stream()
                .filter(this::isOtlpSnapshot)
                .filter(snapshot -> "metrics".equals(snapshot.getSignal()))
                .toList();
        long otlpMetricCount = otlpMetricSnapshots.size();

        Set<String> services = new LinkedHashSet<>();
        identitySnapshots.stream()
                .map(TelemetryIdentitySnapshot::getServiceName)
                .filter(StringUtils::hasText)
                .forEach(services::add);

        long logTotalCount = externalLogs.size();
        TelemetryIdentitySnapshot latestMetricSnapshot = otlpMetricSnapshots.stream()
                .filter(snapshot -> snapshot.getObservedAt() != null)
                .max(Comparator.comparing(TelemetryIdentitySnapshot::getObservedAt))
                .orElse(null);
        Long metricsLatestObservedAt = latestMetricSnapshot == null ? null : latestMetricSnapshot.getObservedAt();
        Long logsLatestObservedAt = externalLogs.stream()
                .map(LogEntry::getTimeUnixNano)
                .filter(Objects::nonNull)
                .map(value -> value / 1_000_000L)
                .max(Long::compareTo)
                .orElse(null);

        List<OtlpIngestionOverviewDto.RecentSignalEvent> recentEvents = new ArrayList<>();
        TraceListItemDto latestTrace = externalTraces.isEmpty() ? null : externalTraces.getFirst();
        if (latestTrace != null) {
            recentEvents.add(new OtlpIngestionOverviewDto.RecentSignalEvent(
                    "traces",
                    defaultText(latestTrace.getRootSpanName(), latestTrace.getTraceId()),
                    defaultText(latestTrace.getServiceName(), latestTrace.getTraceId()),
                    latestTrace.getObservedEndTime()
            ));
        }
        LogEntry latestLog = externalLogs.stream()
                .filter(log -> log.getTimeUnixNano() != null)
                .max(Comparator.comparing(LogEntry::getTimeUnixNano))
                .orElse(null);
        if (latestLog != null) {
            recentEvents.add(new OtlpIngestionOverviewDto.RecentSignalEvent(
                    "logs",
                    defaultText(latestLog.getSeverityText(), "log"),
                    truncateLogBody(latestLog.getBody()),
                    latestLog.getTimeUnixNano() == null ? null : latestLog.getTimeUnixNano() / 1_000_000L
            ));
        }
        if (latestMetricSnapshot != null) {
            recentEvents.add(new OtlpIngestionOverviewDto.RecentSignalEvent(
                    "metrics",
                    defaultText(latestMetricSnapshot.getServiceName(),
                            message("observability.otlp.overview.event.metrics.title")),
                    defaultText(latestMetricSnapshot.getServiceNamespace(),
                            message("observability.otlp.overview.event.metrics.copy")),
                    latestMetricSnapshot.getObservedAt()
            ));
        }
        int activeSignalCount = 0;
        boolean metricsActive = metricsLatestObservedAt != null && metricsLatestObservedAt >= start;
        if (metricsActive) {
            activeSignalCount++;
        }
        if (logTotalCount > 0) {
            activeSignalCount++;
        }
        if (traceOverview.getTotalTraceCount() > 0) {
            activeSignalCount++;
        }
        Long latestObservedAt = java.util.stream.Stream.of(metricsLatestObservedAt, logsLatestObservedAt, traceOverview.getLatestObservedAt())
                .filter(Objects::nonNull)
                .max(Long::compareTo)
                .orElse(null);

        return new OtlpIngestionOverviewDto(
                new OtlpIngestionOverviewDto.SignalOverview(
                        "metrics",
                        metricsActive,
                        otlpMetricCount,
                        metricsLatestObservedAt,
                        "OTLP",
                        metricsActive
                                ? message("observability.otlp.overview.metrics.active")
                                : message("observability.otlp.overview.metrics.inactive")
                ),
                new OtlpIngestionOverviewDto.SignalOverview(
                        "logs",
                        logTotalCount > 0,
                        logTotalCount,
                        logsLatestObservedAt,
                        "OTLP",
                        logTotalCount > 0
                                ? message("observability.otlp.overview.logs.active")
                                : message("observability.otlp.overview.logs.inactive")
                ),
                new OtlpIngestionOverviewDto.SignalOverview(
                        "traces",
                        traceOverview.getTotalTraceCount() > 0,
                        traceOverview.getTotalTraceCount(),
                        traceOverview.getLatestObservedAt(),
                        "OTLP",
                        traceOverview.getTotalTraceCount() > 0
                                ? message("observability.otlp.overview.traces.active")
                                : message("observability.otlp.overview.traces.inactive")
                ),
                activeSignalCount,
                latestObservedAt,
                services.size(),
                workspaceQueryGateway.countDistinctBoundEntityIdsByIdentityKeys(workspace, canonicalIdentityKeySet()),
                recentEvents,
                buildReadinessChecks(now)
        );
    }

    private List<OtlpIngestionOverviewDto.ReadinessCheck> buildReadinessChecks(long checkedAt) {
        return List.of(
                buildCollectorReadiness(checkedAt),
                buildStorageReadiness(checkedAt),
                buildQueryReadiness(checkedAt),
                buildGreptimeReadiness(checkedAt)
        );
    }

    private OtlpIngestionOverviewDto.ReadinessCheck buildCollectorReadiness(long checkedAt) {
        long total = workspaceQueryGateway.countCollectors();
        long online = workspaceQueryGateway.countCollectorsByStatus(CommonConstants.COLLECTOR_STATUS_ONLINE);
        if (total <= 0) {
            return readinessCheck("collector", message("observability.otlp.readiness.collector.title"), "warning",
                    message("observability.otlp.readiness.collector.unregistered"),
                    message("observability.otlp.readiness.collector.deploy"), checkedAt);
        }
        if (online >= total) {
            return readinessCheck("collector", message("observability.otlp.readiness.collector.title"), "success",
                    message("observability.otlp.readiness.collector.online", online, total),
                    message("observability.otlp.readiness.collector.accepting"), checkedAt);
        }
        if (online > 0) {
            return readinessCheck("collector", message("observability.otlp.readiness.collector.title"), "warning",
                    message("observability.otlp.readiness.collector.online", online, total),
                    message("observability.otlp.readiness.collector.offline", total - online), checkedAt);
        }
        return readinessCheck("collector", message("observability.otlp.readiness.collector.title"), "danger",
                message("observability.otlp.readiness.collector.online", 0, total),
                message("observability.otlp.readiness.collector.all-offline"), checkedAt);
    }

    private OtlpIngestionOverviewDto.ReadinessCheck buildStorageReadiness(long checkedAt) {
        int total = historyDataReaders.size();
        long available = countAvailableHistoryReaders();
        if (total <= 0) {
            return readinessCheck("storage", message("observability.otlp.readiness.storage.title"), "warning",
                    message("observability.otlp.readiness.storage.disabled"),
                    message("observability.otlp.readiness.storage.check-config"), checkedAt);
        }
        if (available >= total) {
            return readinessCheck("storage", message("observability.otlp.readiness.storage.title"), "success",
                    message("observability.otlp.readiness.storage.available", available, total),
                    message("observability.otlp.readiness.storage.reader-available"), checkedAt);
        }
        if (available > 0) {
            return readinessCheck("storage", message("observability.otlp.readiness.storage.title"), "warning",
                    message("observability.otlp.readiness.storage.available", available, total),
                    message("observability.otlp.readiness.storage.partial"), checkedAt);
        }
        return readinessCheck("storage", message("observability.otlp.readiness.storage.title"), "danger",
                message("observability.otlp.readiness.storage.available", 0, total),
                message("observability.otlp.readiness.storage.check-config"), checkedAt);
    }

    private OtlpIngestionOverviewDto.ReadinessCheck buildQueryReadiness(long checkedAt) {
        boolean promqlAvailable = hasPromqlExecutor();
        boolean historyAvailable = countAvailableHistoryReaders() > 0;
        if (promqlAvailable && historyAvailable) {
            return readinessCheck("query", message("observability.otlp.readiness.query.title"), "success",
                    message("observability.otlp.readiness.query.available"),
                    message("observability.otlp.readiness.query.promql-history"), checkedAt);
        }
        if (promqlAvailable || historyAvailable) {
            return readinessCheck("query", message("observability.otlp.readiness.query.title"), "warning",
                    message("observability.otlp.readiness.query.partial"),
                    promqlAvailable
                            ? message("observability.otlp.readiness.query.promql-only")
                            : message("observability.otlp.readiness.query.history-only"), checkedAt);
        }
        return readinessCheck("query", message("observability.otlp.readiness.query.title"), "danger",
                message("observability.otlp.readiness.query.unavailable"),
                message("observability.otlp.readiness.query.check-config"), checkedAt);
    }

    private OtlpIngestionOverviewDto.ReadinessCheck buildGreptimeReadiness(long checkedAt) {
        boolean greptimeEnabled = greptimeProperties.stream().anyMatch(GreptimeProperties::enabled);
        if (!greptimeEnabled) {
            return readinessCheck("greptime", "GreptimeDB", "neutral",
                    message("observability.otlp.readiness.greptime.disabled"),
                    message("observability.otlp.readiness.greptime.other-storage"), checkedAt);
        }
        if (greptimeSqlQueryExecutors.isEmpty()) {
            return readinessCheck("greptime", "GreptimeDB", "warning",
                    message("observability.otlp.readiness.greptime.sql-not-ready"),
                    message("observability.otlp.readiness.greptime.check-http"), checkedAt);
        }
        try {
            greptimeSqlQueryExecutors.getFirst().execute("SELECT 1");
            return readinessCheck("greptime", "GreptimeDB", "success",
                    message("observability.otlp.readiness.greptime.sql-ok"),
                    message("observability.otlp.readiness.greptime.select-ok"), checkedAt);
        } catch (RuntimeException exception) {
            return readinessCheck("greptime", "GreptimeDB", "danger",
                    message("observability.otlp.readiness.greptime.sql-failed"),
                    defaultText(exception.getMessage(),
                            message("observability.otlp.readiness.greptime.check-connection")), checkedAt);
        }
    }

    private OtlpIngestionOverviewDto.ReadinessCheck readinessCheck(String key, String title, String status,
                                                                   String summary, String detail, long checkedAt) {
        return new OtlpIngestionOverviewDto.ReadinessCheck(key, title, status, summary, detail, checkedAt);
    }

    private long countAvailableHistoryReaders() {
        return historyDataReaders.stream()
                .filter(this::isHistoryReaderAvailable)
                .count();
    }

    private boolean isHistoryReaderAvailable(HistoryDataReader reader) {
        try {
            return reader.isServerAvailable();
        } catch (RuntimeException exception) {
            log.debug("History data reader readiness check failed: {}", exception.getMessage(), exception);
            return false;
        }
    }

    private boolean hasPromqlExecutor() {
        try {
            return metricQueryRepository.hasPromqlExecutor();
        } catch (RuntimeException exception) {
            log.debug("PromQL readiness check failed: {}", exception.getMessage(), exception);
            return false;
        }
    }

    @Override
    public OtlpIngestionGuideDto getGuide(HttpServletRequest request) {
        return guideFactory.create(request);
    }

    OtlpEntityBindingSummaryDto getBindingSummary() {
        return getBindingSummary(AuthTokenScopes.DEFAULT_WORKSPACE_ID);
    }

    @Override
    public OtlpEntityBindingSummaryDto getBindingSummary(String workspaceId) {
        String workspace = requireWorkspace(workspaceId);
        long now = System.currentTimeMillis();
        long start = now - LOOKBACK_MILLIS;
        List<LogEntry> recentLogs = queryRecentLogs(workspace, start, now);
        List<TraceListItemDto> recentTraces = entityTraceQueryService
                .queryRecentTraces(workspace, start, now, SAMPLE_LIMIT)
                .getContent();
        List<TelemetryIdentitySnapshot> identitySnapshots =
                observabilitySignalIntakeGateway.collectRecentExternalIdentitySnapshots(
                        workspace,
                        recentLogs.stream().filter(this::isExternalLog).toList(),
                        recentTraces.stream().filter(this::isExternalTrace).toList(),
                        List.of()).stream()
                        .filter(this::isOtlpSnapshot)
                        .toList();

        List<OtlpEntityBindingSummaryDto.CanonicalIdentitySample> samples = new ArrayList<>();
        appendIdentitySamples(samples, identitySnapshots);
        samples = samples.stream().limit(12).toList();
        List<String> recentServices = collectRecentServices(identitySnapshots, DEFAULT_RECENT_SERVICE_LIMIT);

        Map<Long, List<EntityIdentity>> entityIdentityMap = collectRecentBoundEntityIdentities(workspace, identitySnapshots);
        Set<String> boundIdentityMatches = boundIdentityMatchKeys(entityIdentityMap);
        List<OtlpEntityBindingSummaryDto.UnboundEntityCandidate> unboundCandidates =
                buildUnboundEntityCandidates(identitySnapshots, boundIdentityMatches);

        Map<Long, ObserveEntity> entityMap = workspaceQueryGateway.findEntitiesByIds(workspace, entityIdentityMap.keySet());
        List<OtlpEntityBindingSummaryDto.BoundEntity> boundEntities = new ArrayList<>();
        for (Map.Entry<Long, List<EntityIdentity>> entry : entityIdentityMap.entrySet()) {
            ObserveEntity entity = entityMap.get(entry.getKey());
            if (entity == null) {
                continue;
            }
            EntityIdentity primaryIdentity = entry.getValue().stream()
                    .sorted(Comparator.comparing(EntityIdentity::isPrimaryIdentity).reversed()
                            .thenComparing(EntityIdentity::getPriority, Comparator.nullsLast(Comparator.reverseOrder()))
                            .thenComparing(EntityIdentity::getId, Comparator.nullsLast(Comparator.reverseOrder())))
                    .findFirst()
                    .orElse(null);
            boundEntities.add(new OtlpEntityBindingSummaryDto.BoundEntity(
                    entity.getId(),
                    entity.getType(),
                    entity.getName(),
                    entity.getDisplayName(),
                    entity.getNamespace(),
                    primaryIdentity == null ? null : primaryIdentity.getIdentityKey(),
                    primaryIdentity == null ? null : primaryIdentity.getIdentityValue(),
                    workspaceQueryGateway.countMonitorBindsByEntityId(workspace, entity.getId())
            ));
            if (boundEntities.size() >= 6) {
                break;
            }
        }

        return new OtlpEntityBindingSummaryDto(
                EntityCanonicalIdentityRegistry.CANONICAL_OTEL_RESOURCE_KEYS,
                recentServices,
                samples,
                boundEntities,
                unboundCandidates
        );
    }

    public OtlpMetricsConsoleDto getMetricsConsole(Long entityId, String entityType, Long start, Long end,
                                                   String serviceName, String serviceNamespace, String environment,
                                                   String query, String filter, String groupBy, String aggregation,
                                                   String temporalAggregation, String step, String limit) {
        return getMetricsConsole(AuthTokenScopes.DEFAULT_WORKSPACE_ID, entityId, entityType, start, end, serviceName,
                serviceNamespace, environment, query,
                filter, groupBy, aggregation, temporalAggregation, step, limit, null);
    }

    OtlpMetricsConsoleDto getMetricsConsole(Long entityId, String entityType, Long start, Long end,
                                            String serviceName, String serviceNamespace, String environment,
                                            String query, String filter, String groupBy, String aggregation,
                                            String temporalAggregation, String step, String limit,
                                            String operationName) {
        return getMetricsConsole(AuthTokenScopes.DEFAULT_WORKSPACE_ID, entityId, entityType, start, end, serviceName,
                serviceNamespace, environment, query, filter, groupBy, aggregation, temporalAggregation, step, limit,
                operationName);
    }

    OtlpMetricsConsoleDto getMetricsConsole(Long entityId, String entityType, Long start, Long end,
                                            String serviceName, String serviceNamespace, String environment,
                                            String collectorId, String instance, String endpoint, String query,
                                            String filter, String groupBy, String aggregation,
                                            String temporalAggregation, String step, String limit,
                                            String operationName) {
        return getMetricsConsole(AuthTokenScopes.DEFAULT_WORKSPACE_ID, entityId, entityType, start, end, serviceName,
                serviceNamespace, environment, collectorId, instance, endpoint, query, filter, groupBy, aggregation,
                temporalAggregation, step, limit, operationName);
    }

    @Override
    public OtlpMetricsConsoleDto getMetricsConsole(String workspaceId, Long entityId, String entityType, Long start,
                                                   Long end,
                                                   String serviceName, String serviceNamespace, String environment,
                                                   String query, String filter, String groupBy, String aggregation,
                                                   String temporalAggregation, String step, String limit,
                                                   String operationName) {
        return getMetricsConsole(
                workspaceId, entityId, entityType, start, end, serviceName, serviceNamespace, environment,
                null, null, null, query, filter, groupBy, aggregation, temporalAggregation, step, limit,
                operationName);
    }

    @Override
    public OtlpMetricsConsoleDto getMetricsConsole(
            String workspaceId,
            Long entityId,
            String entityType,
            Long start,
            Long end,
            String serviceName,
            String serviceNamespace,
            String environment,
            String collectorId,
            String instance,
            String endpoint,
            String query,
            String filter,
            String groupBy,
            String aggregation,
            String temporalAggregation,
            String step,
            String limit,
            String operationName) {
        return getMetricsConsole(
                workspaceId, entityId, entityType, start, end, serviceName, serviceNamespace, environment,
                collectorId, instance, endpoint, query, filter, groupBy, aggregation, temporalAggregation, step, limit,
                operationName, false, false);
    }

    @Override
    public OtlpMetricsConsoleDto getBoundedMetricsConsole(
            String workspaceId,
            Long entityId,
            String entityType,
            Long start,
            Long end,
            String serviceName,
            String serviceNamespace,
            String environment,
            String collectorId,
            String instance,
            String endpoint,
            String query,
            String filter,
            String groupBy,
            String aggregation,
            String temporalAggregation,
            String step,
            String limit,
            String operationName) {
        return getMetricsConsole(
                workspaceId, entityId, entityType, start, end, serviceName, serviceNamespace, environment,
                collectorId, instance, endpoint, query, filter, groupBy, aggregation, temporalAggregation, step, limit,
                operationName, true, false);
    }

    @Override
    public OtlpMetricsConsoleDto getMetricsConsoleWithGreptimeFallback(CollectorScopedMetricsQueryService.Request request) {
        return getMetricsConsole(request.workspaceId(), request.entityId(), request.entityType(), request.start(), request.end(),
                request.serviceName(), request.serviceNamespace(), request.environment(), request.collectorId(), request.instance(),
                request.endpoint(), request.query(), request.filter(), request.groupBy(), request.aggregation(),
                request.temporalAggregation(), request.step(), request.limit(), request.operationName(), true, true);
    }

    private OtlpMetricsConsoleDto getMetricsConsole(
            String workspaceId,
            Long entityId,
            String entityType,
            Long start,
            Long end,
            String serviceName,
            String serviceNamespace,
            String environment,
            String collectorId,
            String instance,
            String endpoint,
            String query,
            String filter,
            String groupBy,
            String aggregation,
            String temporalAggregation,
            String step,
            String limit,
            String operationName,
            boolean sourceSeriesLimit, boolean greptimeFallback) {
        String trustedWorkspaceId = requireMetricsWorkspace(workspaceId);
        long resolvedEnd = end == null ? System.currentTimeMillis() : end;
        long resolvedStart = start == null ? Math.max(0L, resolvedEnd - DEFAULT_CONSOLE_LOOKBACK_MILLIS) : start;
        if (resolvedStart < 0 || resolvedEnd < resolvedStart) {
            throw new ObservabilityQueryRequestException();
        }
        String resolvedStep = resolvePromqlStep(resolvedStart, resolvedEnd, step);
        int resolvedSeriesLimit = resolveMetricsSeriesLimit(limit);
        boolean explicitContextRequested = entityId != null
                || StringUtils.hasText(trimToNull(entityType))
                || StringUtils.hasText(trimToNull(serviceName))
                || StringUtils.hasText(trimToNull(serviceNamespace))
                || StringUtils.hasText(trimToNull(environment));
        OtlpMetricsConsoleDto.Context context = resolveMetricsConsoleContext(
                trustedWorkspaceId, entityId, entityType, resolvedStart, resolvedEnd,
                serviceName, serviceNamespace, environment, !StringUtils.hasText(query)
        );
        context.setWorkspaceId(trustedWorkspaceId);
        context.setCollectorId(trimToNull(collectorId));
        context.setInstance(trimToNull(instance));
        context.setEndpoint(trimToNull(endpoint));
        String resolvedQuery = trimToNull(query);
        if (DerivedMetric.named(resolvedQuery)) {
            if (derivedMetrics == null || !sourceSeriesLimit || TelemetrySourceContext.isSelf()
                    || StringUtils.hasText(operationName) || !DerivedMetricReader.raw(temporalAggregation, aggregation)
                    || !Set.of("sum", "min", "max", "avg", "count").contains(aggregation)) {
                throw new ObservabilityQueryRequestException();
            }
            return DerivedMetricReader.read(context, resolvedQuery, derivedMetrics.find(trustedWorkspaceId, resolvedQuery), metricQueryRepository,
                    name -> buildMetricsQueryForMetric(context, name, filter, groupBy, aggregation, "raw"), resolvedStep, resolvedSeriesLimit);
        }
        if (StringUtils.hasText(resolvedQuery) && !SIMPLE_METRIC_NAME.matcher(resolvedQuery).matches()) {
            return unsupportedMetricsQuery(context, resolvedQuery);
        }
        String normalizedOperationName = trimToNull(operationName);
        context.setOperationName(normalizedOperationName);
        if (MetricGovernance.DISTRIBUTION_WINDOW.equals(temporalAggregation)) {
            if (!sourceSeriesLimit || resolvedQuery == null || TelemetrySourceContext.isSelf()) {
                throw new ObservabilityQueryRequestException();
            }
            return distributionWindow(context, normalizePromqlMetricName(resolvedQuery), filter, groupBy, aggregation, resolvedSeriesLimit);
        }
        var weighting = MetricWeightedGauge.read(temporalAggregation);
        if (weighting != null) {
            if (!sourceSeriesLimit || resolvedQuery == null) { throw new ObservabilityQueryRequestException(); }
            String name = normalizePromqlMetricName(resolvedQuery);
            int seconds = MetricWeightedGauge.seconds(weighting.temporal(), step, normalizeAggregation(aggregation));
            var weighted = weightedGauges(context, name, filter, groupBy, temporalAggregation, seconds, resolvedSeriesLimit, weighting.automatic());
            if (weighted != null) { return weighted; }
            temporalAggregation = weighting.temporal();
        }
        var modifier = MetricTypeModifier.read(temporalAggregation);
        if (modifier != null) {
            if (!sourceSeriesLimit || resolvedQuery == null) { throw new ObservabilityQueryRequestException(); }
            String name = normalizePromqlMetricName(resolvedQuery);
            var metadata = reportedMetricMetadata(context, name);
            boolean declared = MetricConsoleSampleUnits.declared(metadata);
            if (declared && ("gauge".equals(metadata.declaredType())
                    || "updown_counter".equals(metadata.declaredType()) && "cumulative".equals(metadata.temporality()))) {
                var gauge = getBoundedMetricsConsole(workspaceId, entityId, entityType, start, end, serviceName, serviceNamespace, environment,
                        collectorId, instance, endpoint, query, filter, groupBy, aggregation, modifier.temporal(), step, limit, operationName);
                gauge.setQueryMode("type-modifier");
                gauge.setQuery(temporalAggregation);
                return gauge;
            }
            int seconds = MetricTypeBuckets.seconds(modifier.temporal(), step);
            return modifiedCounts(context, name, filter, groupBy, aggregation, temporalAggregation, metadata,
                    new MetricTypeBuckets.Window(resolvedEnd, seconds, modifier.rate(), normalizeAggregation(aggregation).toLowerCase(Locale.ROOT)),
                    resolvedSeriesLimit);
        }
        var interpolation = MetricInterpolation.read(temporalAggregation);
        if (interpolation != null) {
            if (!sourceSeriesLimit || resolvedQuery == null) { throw new ObservabilityQueryRequestException(); }
            if (greptimeSqlQueryExecutors.isEmpty()) { throw new TelemetryStorageUnavailableException(); }
            String name = normalizePromqlMetricName(resolvedQuery);
            var alternatives = evidenceMatchers(context, name, filter);
            String groups = normalizeGroupBy(groupBy, name);
            tagPolicy(context, name).requireQueryable(alternatives, groups);
            var data = MetricInterpolationReader.query(greptimeSqlQueryExecutors.getFirst(), name, alternatives,
                    groups, normalizeAggregation(aggregation).toLowerCase(Locale.ROOT),
                    resolvedStart, resolvedEnd, step, interpolation,
                    visible -> MetricConsoleSampleUnits.interpolationMeasurement(visible, discoverMetricMetadata(List.of(visible)).get(visible)));
            if (data.getFrames().size() > resolvedSeriesLimit) {
                data.setFrames(data.getFrames().subList(0, resolvedSeriesLimit));
            }
            var stats = MetricInterpolationReader.statistics(data);
            return new OtlpMetricsConsoleDto(context, temporalAggregation, "greptime-sql", "interpolation", data, stats,
                    deriveMetricsEmptyStateReason(data, stats), null);
        }
        var selection = MetricWindowSelection.read(temporalAggregation);
        if (selection != null) {
            if (!sourceSeriesLimit || resolvedQuery == null) { throw new ObservabilityQueryRequestException(); }
            if (selection.temporal().startsWith(MetricRollupPlan.PREFIX)) {
                return explicitRollups(context, resolvedQuery, filter, groupBy, aggregation, selection.temporal(), step, selection.selection().limit(), selection.selection());
            }
            String expression = buildMetricsQueryForMetric(context, resolvedQuery, filter, groupBy, aggregation, selection.temporal());
            return selectedPromql(context, expression, resolvedQuery, aggregation, selection, step);
        }
        if (temporalAggregation != null && (temporalAggregation.startsWith(MetricRollupPlan.PREFIX)
                || temporalAggregation.startsWith(MetricRollupPlan.OBSERVATIONS))) {
            return explicitRollups(context, resolvedQuery, filter, groupBy, aggregation, temporalAggregation, step, resolvedSeriesLimit, null);
        }
        String metricName = resolvedQuery;
        if (!StringUtils.hasText(resolvedQuery)) {
            OtlpMetricsConsoleDto autoResolvedConsole = queryDefaultMetricsConsole(
                    context,
                    explicitContextRequested,
                    filter,
                    groupBy,
                    aggregation,
                    temporalAggregation,
                    resolvedStart,
                    resolvedEnd,
                    resolvedStep,
                    resolvedSeriesLimit
            );
            if (autoResolvedConsole != null) {
                return autoResolvedConsole;
            }
            metricName = defaultMetricName(context);
        }
        resolvedQuery = buildMetricsQueryForMetric(context, metricName, filter, groupBy, aggregation, temporalAggregation);
        if (resolvedQuery == null) {
            return new OtlpMetricsConsoleDto(
                    context,
                    null,
                    null,
                    WarehouseConstants.PROMQL,
                    null,
                    new OtlpMetricsConsoleDto.Stats(0, 0, null),
                    "no_context",
                    message("observability.otlp.metrics-console.no-context")
            );
        }
        if (!metricQueryRepository.hasPromqlExecutor()) {
            return new OtlpMetricsConsoleDto(
                    context,
                    resolvedQuery,
                    null,
                    WarehouseConstants.PROMQL,
                    null,
                    new OtlpMetricsConsoleDto.Stats(0, 0, null),
                    "load_failed",
                    message("observability.otlp.metrics-console.promql-unavailable")
            );
        }
        MetricsQueryExecution execution = executeMetricsConsoleQuery(resolvedQuery, resolvedStart, resolvedEnd,
                resolvedStep, resolvedSeriesLimit, sourceSeriesLimit, greptimeFallback);
        if (execution.errorMessage() != null) {
            return new OtlpMetricsConsoleDto(context, resolvedQuery, null, WarehouseConstants.PROMQL, null,
                    new OtlpMetricsConsoleDto.Stats(0, 0, null), "load_failed", execution.errorMessage());
        }
        var results = execution.results();
        if (execution.stats().getNonEmptySeries() > 0) {
            results = MetricConsoleSampleUnits.resolve(execution.datasource(), results, normalizePromqlMetricName(metricName),
                    normalizeAggregation(aggregation), temporalAggregation, this::discoverMetricMetadata,
                    name -> sourceSeriesLimit && !TelemetrySourceContext.isSelf()
                            && evidenceMatchers(context, name, filter).stream().flatMap(List::stream).noneMatch(matcher -> matcher.matches("le[=!~].*"))
                            ? metricGovernance.windowPercentiles(context.getWorkspaceId(), name) : "");
        }
        return new OtlpMetricsConsoleDto(context, resolvedQuery, execution.datasource(), WarehouseConstants.PROMQL, results,
                execution.stats(), deriveMetricsEmptyStateReason(results, execution.stats()), results == null ? null : trimToNull(results.getMsg()));
    }

    @Override
    public OtlpMetricsConsoleDto getCombinedMetricsConsole(CollectorScopedMetricsQueryService.Request request) {
        if (!"raw".equals(request.temporalAggregation()) || !"combined".equals(request.semanticMode())) {
            throw new ObservabilityQueryRequestException();
        }
        var context = metricEvidenceContext(new LabelsRequest(request.workspaceId(), request.entityId(), request.entityType(),
                request.start(), request.end(), request.serviceName(), request.serviceNamespace(), request.environment(),
                request.collectorId(), request.instance(), request.endpoint(), request.query(), request.filter(), null, null, request.operationName()), false);
        String name = normalizePromqlMetricName(request.query());
        var names = MetricEquivalences.names(name);
        if (names.isEmpty()) {
            var single = getBoundedMetricsConsole(context.getWorkspaceId(), request.entityId(), request.entityType(),
                    request.start(), request.end(), request.serviceName(), request.serviceNamespace(), request.environment(), request.collectorId(),
                    request.instance(), request.endpoint(), request.query(), request.filter(), request.groupBy(), request.aggregation(),
                    request.temporalAggregation(), request.step(), request.limit(), request.operationName());
            single.getContext().setSemanticMode("combined");
            single.getContext().setSemanticMetric(name);
            single.getContext().setEquivalentMetrics(List.of(name));
            single.setQueryMode("semantic");
            return single;
        }
        if (greptimeSqlQueryExecutors.isEmpty()) { throw new TelemetryStorageUnavailableException(); }
        String groups = normalizeGroupBy(request.groupBy(), name);
        Map<String, List<List<String>>> inputs = new LinkedHashMap<>();
        var data = GreptimeSemanticGauges.read(greptimeSqlQueryExecutors.getFirst(), name, member -> {
            var matchers = evidenceMatchers(context, member, request.filter());
            inputs.put(member, matchers);
            return new GreptimeSemanticGauges.Scope(matchers, tagPolicy(context, member));
        }, groups, request.aggregation(), request.start(), request.end(), 1000L * Integer.parseInt(request.step()), resolveMetricsSeriesLimit(request.limit()));
        context.setSemanticMode("combined");
        context.setSemanticMetric(name);
        context.setEquivalentMetrics(names);
        var stats = buildMetricsConsoleStats(data);
        String query = JsonUtil.toJson(Map.of("semantic_mode", "combined", "metric", name, "aggregation", request.aggregation(),
                "groupBy", groups, "stepSeconds", Integer.parseInt(request.step()), "inputs", inputs));
        return new OtlpMetricsConsoleDto(context, query, "greptime-sql", "semantic", data, stats, deriveMetricsEmptyStateReason(data, stats), null);
    }

    private OtlpMetricsConsoleDto weightedGauges(OtlpMetricsConsoleDto.Context context, String name, String filter, String groupBy,
                                                  String control, int seconds, int limit, boolean automatic) {
        if (greptimeSqlQueryExecutors.isEmpty()) {
            if (automatic) { return null; }
            throw new TelemetryStorageUnavailableException();
        }
        var db = greptimeSqlQueryExecutors.getFirst();
        var alternatives = evidenceMatchers(context, name, filter);
        String groups = normalizeGroupBy(groupBy, name);
        var policy = tagPolicy(context, name);
        policy.requireQueryable(alternatives, groups);
        String declaration = null;
        if (automatic) {
            var catalog = GreptimeMetricLabels.query(db, name, alternatives, context.getStart(), context.getEnd(),
                    MetricTypeBuckets.SUBMISSION, 1, policy);
            declaration = MetricGaugeCadence.declaration(catalog);
            if (declaration == null) { return null; }
        }
        boolean grouped = List.of(groups.split(", *")).contains(MetricTypeBuckets.SUBMISSION);
        String tags = grouped ? groups : groups + ", " + MetricTypeBuckets.SUBMISSION;
        List<DatasourceQueryData.SchemaData> raw;
        try {
            raw = GreptimeMetricRollups.interpolationInputs(db, name, alternatives, tags, context.getStart(), context.getEnd()).getFrames();
        } catch (TelemetryStorageUnavailableException incomplete) {
            if (automatic) { return null; }
            throw incomplete;
        }
        if (automatic && !MetricGaugeCadence.confirmed(declaration, raw)) { return null; }
        var metadata = raw.isEmpty() ? null : discoverMetricMetadata(List.of(name)).get(name);
        if (automatic && (!MetricConsoleSampleUnits.declared(metadata) || !"gauge".equals(metadata.declaredType()))) { return null; }
        if (!raw.isEmpty()) {
            if (!MetricConsoleSampleUnits.declared(metadata)) { throw new TelemetryStorageUnavailableException(); }
            if (!"gauge".equals(metadata.declaredType())) { throw new ObservabilityQueryRequestException(); }
        }
        var data = MetricWeightedGauge.evaluate(name, metadata == null ? null : metadata.declaredUnit(), raw, seconds, grouped, limit);
        return measuredModifier(context, control, "weighted", data);
    }

    private OtlpMetricsConsoleDto modifiedCounts(OtlpMetricsConsoleDto.Context context, String name, String filter, String groupBy,
            String aggregation, String control, OtlpMetricsInventoryDto.Metadata metadata, MetricTypeBuckets.Window window, int limit) {
        if (greptimeSqlQueryExecutors.isEmpty()) { throw new TelemetryStorageUnavailableException(); }
        var db = greptimeSqlQueryExecutors.getFirst();
        var alternatives = evidenceMatchers(context, name, filter);
        String groups = normalizeGroupBy(groupBy, name);
        tagPolicy(context, name).requireQueryable(alternatives, groups);
        String tags = groups.isEmpty() ? MetricTypeBuckets.SUBMISSION : groups + "," + MetricTypeBuckets.SUBMISSION;
        List<DatasourceQueryData.SchemaData> raw = metadata == null ? List.of()
                : GreptimeMetricRollups.interpolationInputs(db, name, alternatives, tags, context.getStart(), context.getEnd()).getFrames();
        boolean cumulative = MetricConsoleSampleUnits.declared(metadata) && "counter".equals(metadata.declaredType()) && "cumulative".equals(metadata.temporality());
        boolean delta = MetricConsoleSampleUnits.declared(metadata) && ("counter".equals(metadata.declaredType()) || "updown_counter".equals(metadata.declaredType()))
                && "delta".equals(metadata.temporality());
        if (!raw.isEmpty() && !cumulative && !delta) { throw new TelemetryStorageUnavailableException(); }
        var history = cumulative ? GreptimeCounterEpochs.read(db, context.getWorkspaceId(), name, metadata, alternatives,
                raw, context.getStart(), context.getEnd()) : null;
        var data = MetricTypeBuckets.evaluate(name, MetricConsoleSampleUnits.typeModifierUnit(name, metadata), raw, window, history, limit);
        return measuredModifier(context, control, "type-modifier", data);
    }

    private OtlpMetricsConsoleDto measuredModifier(OtlpMetricsConsoleDto.Context context, String control, String mode, DatasourceQueryData data) {
        var frames = data.getFrames();
        var latest = frames.stream().map(frame -> Long.valueOf(frame.getSchema().getMeta().get(MetricTypeBuckets.LAST_OBSERVATION))).max(Long::compare).orElse(null);
        var stats = new OtlpMetricsConsoleDto.Stats(frames.size(), frames.size(), latest);
        return new OtlpMetricsConsoleDto(context, control, "greptime-sql", mode, data, stats, deriveMetricsEmptyStateReason(data, stats), null);
    }

    private OtlpMetricsConsoleDto selectedPromql(OtlpMetricsConsoleDto.Context context, String query, String metric,
                                               String aggregation, MetricWindowSelection.Request request, String step) {
        long stride = 1000L * Integer.parseInt(step);
        boolean nativePercentile = MetricGovernance.QUANTILES.containsKey(normalizeAggregation(aggregation))
                && !normalizePromqlMetricName(metric).endsWith("_bucket");
        // Project native buckets before ranking. The extra group detects a truncated population across the whole range.
        int sentinel = nativePercentile ? 0 : MetricRankPopulation.sentinel(context.getStart(), context.getEnd(), stride);
        var result = nativePercentile
                ? metricQueryRepository.queryRankPopulation(query, context.getStart(), context.getEnd(), step + "s", MetricRankPopulation.MAX_GROUPS + 1)
                : metricQueryRepository.queryRankPopulation("topk(" + sentinel + ", " + query + ")", context.getStart(), context.getEnd(), step + "s");
        if (result == null || result.errorMessage() != null || !WarehouseConstants.GREPTIME_PROMQL.equals(result.datasource())) {
            throw new TelemetryStorageUnavailableException();
        }
        var read = MetricRankPopulation.select(result.results(), request.selection(), stride, sentinel);
        read = MetricConsoleSampleUnits.resolve(result.datasource(), read, normalizePromqlMetricName(metric),
                normalizeAggregation(aggregation), request.temporal(), this::discoverMetricMetadata);
        var stats = buildMetricsConsoleStats(read);
        return new OtlpMetricsConsoleDto(context, query, result.datasource(), request.selection().mode(), read, stats,
                deriveMetricsEmptyStateReason(read, stats), null);
    }

    private OtlpMetricsConsoleDto distributionWindow(OtlpMetricsConsoleDto.Context context, String name, String filter,
                                                     String groupBy, String aggregation, int limit) {
        if (!MetricGovernance.QUANTILES.containsKey(aggregation)
                || !metricGovernance.permitsPercentile(context.getWorkspaceId(), name, aggregation)) {
            throw new ObservabilityQueryRequestException();
        }
        var metadata = reportedMetricMetadata(context, name);
        if (greptimeSqlQueryExecutors.isEmpty()) {
            throw new TelemetryStorageUnavailableException();
        }
        var alternatives = evidenceMatchers(context, name, filter);
        String group = normalizeGroupBy(groupBy, name);
        tagPolicy(context, name).requireQueryable(alternatives, group);
        long end = context.getEnd();
        int maximum = Math.min(32, limit);
        if (MetricConsoleSampleUnits.cumulativeHistogram(metadata)) {
            var data = GreptimeCumulativeDistribution.read(greptimeSqlQueryExecutors.getFirst(), context.getWorkspaceId(), name, metadata,
                    alternatives, group, context.getStart(), end, maximum, Double.parseDouble(MetricGovernance.QUANTILES.get(aggregation)));
            return distributionResult(context, name, groupBy, aggregation, data);
        }
        if (!MetricConsoleSampleUnits.deltaHistogram(metadata)) {
            throw new TelemetryStorageUnavailableException();
        }
        var data = GreptimeDistributionWindow.read(greptimeSqlQueryExecutors.getFirst(), name, alternatives, group, context.getStart(), end, maximum,
                Double.parseDouble(MetricGovernance.QUANTILES.get(aggregation)), trimToNull(metadata.declaredUnit()));
        return distributionResult(context, name, groupBy, aggregation, data);
    }

    private OtlpMetricsConsoleDto distributionResult(OtlpMetricsConsoleDto.Context context, String name, String groupBy, String aggregation, DatasourceQueryData data) {
        Map<String, String> summary = new LinkedHashMap<>();
        summary.put("query", name);
        summary.put("temporalAggregation", MetricGovernance.DISTRIBUTION_WINDOW);
        summary.put("aggregation", aggregation);
        if (StringUtils.hasText(groupBy)) {
            summary.put("groupBy", groupBy);
        }
        var stats = buildMetricsConsoleStats(data);
        return new OtlpMetricsConsoleDto(context, JsonUtil.toJson(summary), "greptime-sql", MetricGovernance.DISTRIBUTION_WINDOW,
                data, stats, deriveMetricsEmptyStateReason(data, stats), null);
    }

    private OtlpMetricsConsoleDto explicitRollups(OtlpMetricsConsoleDto.Context context, String metric, String filter,
                                                 String groupBy, String aggregation, String control, String step, int limit, MetricWindowSelection selection) {
        if (!StringUtils.hasText(metric)) { throw new ObservabilityQueryRequestException(); }
        if (greptimeSqlQueryExecutors.isEmpty()) { throw new TelemetryStorageUnavailableException(); }
        String name = normalizePromqlMetricName(metric);
        String space = normalizeAggregation(aggregation).toLowerCase(Locale.ROOT);
        var plan = MetricRollupPlan.forRead(control);
        boolean observations = control.startsWith(MetricRollupPlan.OBSERVATIONS);
        plan.validate(space, groupBy, step);
        var alternatives = evidenceMatchers(context, name, filter);
        String groups = normalizeGroupBy(groupBy, name);
        tagPolicy(context, name).requireQueryable(alternatives, groups);
        var read = GreptimeMetricRollups.query(greptimeSqlQueryExecutors.getFirst(), plan, name, alternatives,
                groups, space, context.getStart(), context.getEnd(),
                "moving".equals(plan.mode()) ? Integer.parseInt(step.trim()) : 0, limit, observations, selection != null);
        if (selection != null) { read = MetricRankPopulation.select(read, selection, 0, 0); }
        read = MetricConsoleSampleUnits.nativeScalar(read, name, plan, space, observations, this::discoverMetricMetadata);
        var stats = buildMetricsConsoleStats(read);
        // Native series grouping references every table tag, including tags used only in other workspaces.
        Map<String, Object> requested = new LinkedHashMap<>();
        requested.put("query", name);
        requested.put("aggregation", space);
        requested.put("temporalAggregation", control);
        requested.put("limit", limit);
        if (StringUtils.hasText(groupBy)) {
            requested.put("groupBy", groupBy);
        }
        if (StringUtils.hasText(filter)) {
            requested.put("filter", filter);
        }
        if (StringUtils.hasText(step)) {
            requested.put("step", step);
        }
        return new OtlpMetricsConsoleDto(context, org.apache.hertzbeat.common.util.JsonUtil.toJson(requested),
                "greptime-sql", selection != null ? selection.mode() : observations ? "observations" : "rollup", read, stats, deriveMetricsEmptyStateReason(read, stats), null);
    }

    OtlpMetricsConsoleDto getMetricsConsole(Long entityId, Long start, Long end,
                                            String serviceName, String serviceNamespace, String environment,
                                            String query, String filter, String groupBy, String aggregation) {
        return getMetricsConsole(AuthTokenScopes.DEFAULT_WORKSPACE_ID, entityId, null, start, end, serviceName,
                serviceNamespace, environment, query, filter,
                groupBy, aggregation, null, null, null, null);
    }

    OtlpMetricsConsoleDto getMetricsConsole(Long entityId, Long start, Long end,
                                            String serviceName, String serviceNamespace, String environment,
                                            String query, String filter, String groupBy, String aggregation,
                                            String temporalAggregation, String step, String limit) {
        return getMetricsConsole(AuthTokenScopes.DEFAULT_WORKSPACE_ID, entityId, null, start, end, serviceName,
                serviceNamespace, environment, query, filter,
                groupBy, aggregation, temporalAggregation, step, limit, null);
    }

    @Override
    public OtlpMetricsInventoryDto getMetricsInventory(CollectorScopedMetricsQueryService.InventoryRequest request, Long unqueriedSince) {
        String trustedWorkspaceId = requireMetricsWorkspace(request.workspaceId());
        if (request.runtimeOnly() && (request.start() == null || request.end() == null || request.end() <= request.start()
                || !StringUtils.hasText(request.serviceName()))) {
            throw new ObservabilityQueryRequestException();
        }
        long resolvedEnd = request.end() == null ? System.currentTimeMillis() : request.end();
        long resolvedStart = request.start() == null ? Math.max(0L, resolvedEnd - DEFAULT_CONSOLE_LOOKBACK_MILLIS) : request.start();
        if (resolvedStart < 0 || resolvedEnd < resolvedStart) {
            throw new ObservabilityQueryRequestException();
        }
        String resolvedSearch = trimToNull(request.search());
        if (resolvedSearch != null && resolvedSearch.length() > 128) {
            throw new ObservabilityQueryRequestException();
        }
        int resolvedLimit = resolveMetricInventoryLimit(request.limit());
        OtlpMetricsConsoleDto.Context context = resolveMetricsConsoleContext(
                trustedWorkspaceId, request.entityId(), request.entityType(), resolvedStart, resolvedEnd,
                request.serviceName(), request.serviceNamespace(), request.environment(), false
        );
        context.setWorkspaceId(trustedWorkspaceId);
        context.setCollectorId(trimToNull(request.collectorId()));
        context.setInstance(trimToNull(request.instance()));
        context.setEndpoint(trimToNull(request.endpoint()));
        MetricInventoryRepository.Result persistent =
                discoverPersistentMetricNames(context, resolvedStart, resolvedEnd, resolvedSearch, resolvedLimit + 1,
                        request.runtimeOnly(), request.after(), unqueriedSince, true);
        if (persistent.status() == MetricInventoryRepository.Status.SUCCESS) {
            var metadata = discoverMetricMetadata(persistent.names().stream().limit(resolvedLimit).toList());
            List<OtlpMetricsInventoryDto.Item> items = persistent.names().stream()
                    .limit(resolvedLimit)
                    .map(metricName -> {
                        var table = metadata.getOrDefault(metricName, OtlpMetricsInventoryDto.Metadata.unavailable());
                        var observed = persistent.observedTypes().get(metricName);
                        var declared = MetricInventoryTypes.inventoryMetadata(table, observed == null ? null : observed.confirmedName());
                        return new OtlpMetricsInventoryDto.Item(metricName, relatedMetricFamily(metricName), declared,
                                persistent.lastSampleTimes().get(metricName), null, observed == null ? null : observed.describe(metricName, declared),
                                "mixed".equals(table.originalName()));
                    })
                    .toList();
            return new OtlpMetricsInventoryDto(context, "greptime-inventory", resolvedLimit,
                    persistent.names().size() > resolvedLimit, items);
        }
        if (MetricInventoryRepository.Result.INVENTORY_SCHEMA_INCOMPATIBLE.equals(persistent.errorMessage())) {
            throw new TelemetryStorageSchemaIncompatibleException();
        }
        throw new TelemetryStorageUnavailableException();
    }

    OtlpMetricsInventoryDto getMetricsInventory(Long entityId, String entityType, Long start, Long end,
                                                String serviceName, String serviceNamespace, String environment,
                                                String collectorId, String instance, String endpoint, String search, String limit) {
        return getMetricsInventory(AuthTokenScopes.DEFAULT_WORKSPACE_ID, entityId, entityType, start, end, serviceName,
                serviceNamespace, environment, collectorId, instance, endpoint, search, limit);
    }

    @Override
    public MetricExemplars getMetricExemplars(LabelsRequest request) {
        var context = metricEvidenceContext(request, true);
        String name = normalizePromqlMetricName(request.query());
        var alternatives = evidenceMatchers(context, name, request.filter());
        if (greptimeSqlQueryExecutors.isEmpty()) {
            throw new TelemetryStorageUnavailableException();
        }
        tagPolicy(context, name).requireQueryable(alternatives, null);
        try {
            return GreptimeMetricExemplars.read(greptimeSqlQueryExecutors.getFirst(), context.getWorkspaceId(), name, alternatives, request.start(), request.end());
        } catch (RuntimeException error) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    @Override
    public MetricCardinality getMetricCardinality(LabelsRequest request) {
        var context = metricEvidenceContext(request, false);
        String name = normalizePromqlMetricName(request.query());
        var alternatives = evidenceMatchers(context, name, request.filter());
        if (greptimeSqlQueryExecutors.isEmpty()) {
            throw new TelemetryStorageUnavailableException();
        }
        tagPolicy(context, name).requireQueryable(alternatives, null);
        try {
            return GreptimeMetricCardinality.read(greptimeSqlQueryExecutors.getFirst(), name, alternatives, request.start(), request.end());
        } catch (RuntimeException failure) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    private List<List<String>> evidenceMatchers(OtlpMetricsConsoleDto.Context context, String name, String filter) {
        String operation = context.getOperationName();
        if (!StringUtils.hasText(operation) || operation.equals(context.getEndpoint())) {
            return metricMatcherAlternatives(context, name, filter, null, null);
        }
        var alternatives = metricMatcherAlternatives(context, name, filter, "operation_name", operation);
        if (StringUtils.hasText(context.getEndpoint())) {
            // A different locked HTTP route can match this operation only through its operation_name.
            return alternatives;
        }
        var union = new ArrayList<>(alternatives);
        union.addAll(metricMatcherAlternatives(context, name, filter, "http_route", operation));
        return union;
    }

    private OtlpMetricsConsoleDto.Context metricEvidenceContext(LabelsRequest request, boolean allowInstant) {
        String workspace = requireMetricsWorkspace(request.workspaceId());
        if (!request.validEvidenceWindow(allowInstant)
                || !StringUtils.hasText(request.query()) || !SIMPLE_METRIC_NAME.matcher(request.query()).matches()
                || (request.label() != null && !request.label().matches("[A-Za-z_][A-Za-z0-9_]*"))) {
            throw new ObservabilityQueryRequestException();
        }
        var context = resolveMetricsConsoleContext(workspace, request.entityId(), request.entityType(),
                request.start(), request.end(), request.serviceName(), request.serviceNamespace(), request.environment(), false);
        context.setWorkspaceId(workspace);
        context.setCollectorId(request.collectorId());
        context.setInstance(request.instance());
        context.setEndpoint(request.endpoint());
        context.setOperationName(trimToNull(request.operationName()));
        return context;
    }

    @Override
    public OtlpMetricLabelsDto getMetricLabels(
            LabelsRequest request) {
        var context = metricEvidenceContext(request, false);
        int limit = resolveMetricInventoryLimit(request.limit());
        if (limit > 100) {
            throw new ObservabilityQueryRequestException();
        }
        if (StringUtils.hasText(request.operationName())) {
            return new OtlpMetricLabelsDto(
                    context, "greptime-labels", "unavailable", limit, false, List.of());
        }
        String metric = normalizePromqlMetricName(request.query());
        var alternatives = metricMatcherAlternatives(context, metric, request.filter(), null, null);
        var policy = tagPolicy(context, metric);
        if (!MetricTagPolicy.ALL.equals(policy)) {
            var executor = greptimeSqlQueryExecutors.isEmpty() ? null : greptimeSqlQueryExecutors.getFirst();
            var result = GreptimeMetricLabels.query(executor, metric, alternatives,
                    request.start(), request.end(), request.label(), limit, policy);
            return new OtlpMetricLabelsDto(context, "greptime-labels", result.state(), limit, result.truncated(), result.items());
        }
        for (var repository : metricInventoryRepositories) {
            if (repository != null) {
                var result = repository.findLabelsMatchingAny(metric, alternatives, request.start(), request.end(), request.label(), limit);
                if (result != null) {
                    return new OtlpMetricLabelsDto(
                            context, "greptime-labels", result.state(), limit, result.truncated(), result.items());
                }
            }
        }
        return new OtlpMetricLabelsDto(
                context, "greptime-labels", "unavailable", limit, false, List.of());
    }

    private OtlpMetricsInventoryDto.Metadata reportedMetricMetadata(OtlpMetricsConsoleDto.Context context, String name) {
        if (metricInventoryRepositories.isEmpty()) {
            throw new TelemetryStorageUnavailableException();
        }
        return metricInventoryRepositories.stream()
                .map(repository -> repository.findReportedMetadata(context.getWorkspaceId(), name))
                .flatMap(Optional::stream).findFirst().orElse(null);
    }

    private Map<String, OtlpMetricsInventoryDto.Metadata> discoverMetricMetadata(List<String> names) {
        for (var repository : metricInventoryRepositories) {
            if (repository != null) {
                var metadata = repository.findMetadata(names);
                if (metadata != null && !metadata.isEmpty()) {
                    return metadata;
                }
            }
        }
        return Map.of();
    }

    private int resolveMetricInventoryLimit(String limit) {
        if (limit == null) {
            return 100;
        }
        try {
            int parsed = Integer.parseInt(limit.trim());
            if (parsed >= 1 && parsed <= 200) {
                return parsed;
            }
        } catch (NumberFormatException ignored) {
            // Reject invalid explicit limits rather than silently changing the request.
        }
        throw new ObservabilityQueryRequestException();
    }

    @Override
    public OtlpRelatedMetricsDto getRelatedMetrics(String workspaceId, Long entityId, String entityType, Long start,
                                                   Long end, String serviceName,
                                                   String serviceNamespace, String environment,
                                                   String filter, String operationName, String limit) {
        String trustedWorkspaceId = requireMetricsWorkspace(workspaceId);
        long resolvedEnd = end == null || end <= 0 ? System.currentTimeMillis() : end;
        long resolvedStart = start == null || start <= 0 || start >= resolvedEnd
                ? resolvedEnd - DEFAULT_CONSOLE_LOOKBACK_MILLIS
                : start;
        int resolvedLimit = resolveRelatedMetricsLimit(limit);
        OtlpMetricsConsoleDto.Context context = resolveMetricsConsoleContext(
                trustedWorkspaceId, entityId, entityType, resolvedStart, resolvedEnd,
                serviceName, serviceNamespace, environment
        );
        context.setWorkspaceId(trustedWorkspaceId);
        String normalizedFilter = trimToNull(filter);
        String normalizedOperationName = trimToNull(operationName);
        context.setOperationName(normalizedOperationName);
        List<OtlpRelatedMetricsDto.ResourceMatcher> resourceMatchers = parseRelatedMetricResourceMatchers(normalizedFilter);
        List<OtlpRelatedMetricsDto.Candidate> candidates = buildRelatedMetricCandidates(
                context, resourceMatchers, normalizedOperationName, resolvedStart, resolvedEnd, resolvedLimit
        );
        return new OtlpRelatedMetricsDto(
                context,
                normalizedFilter,
                normalizedOperationName,
                "backend-related-metrics",
                candidates.size(),
                resourceMatchers,
                candidates
        );
    }

    OtlpRelatedMetricsDto getRelatedMetrics(Long entityId, String entityType, Long start, Long end, String serviceName,
                                            String serviceNamespace, String environment, String filter,
                                            String operationName, String limit) {
        return getRelatedMetrics(AuthTokenScopes.DEFAULT_WORKSPACE_ID, entityId, entityType, start, end, serviceName,
                serviceNamespace, environment, filter, operationName, limit);
    }

    OtlpRelatedMetricsDto getRelatedMetrics(Long entityId, Long start, Long end, String serviceName,
                                            String serviceNamespace, String environment,
                                            String filter, String limit) {
        return getRelatedMetrics(AuthTokenScopes.DEFAULT_WORKSPACE_ID, entityId, null, start, end, serviceName,
                serviceNamespace, environment, filter, null, limit);
    }

    private List<OtlpRelatedMetricsDto.Candidate> buildRelatedMetricCandidates(
            OtlpMetricsConsoleDto.Context context,
            List<OtlpRelatedMetricsDto.ResourceMatcher> resourceMatchers,
            String operationName,
            long start,
            long end,
            int limit) {
        LinkedHashMap<String, OtlpRelatedMetricsDto.Candidate> candidates = new LinkedHashMap<>();
        Map<String, String> resourceMatch = resourceMatcherValueMap(resourceMatchers);
        List<String> podLabels = matchedLabels(resourceMatchers, Set.of(
                "k8s_pod_name",
                "k8s_namespace_name",
                "k8s_container_name",
                "container_name"
        ));
        if (!podLabels.isEmpty()) {
            addRelatedMetricCandidate(candidates, "container.cpu.usage", "pod", "cpu",
                    "resource-filter", podLabels, resourceMatch);
            addRelatedMetricCandidate(candidates, "container.memory.working_set", "pod", "memory",
                    "resource-filter", podLabels, resourceMatch);
        }
        List<String> hostLabels = matchedLabels(resourceMatchers, Set.of("host_name", "k8s_node_name"));
        if (!hostLabels.isEmpty()) {
            addRelatedMetricCandidate(candidates, "system.cpu.utilization", "host", "cpu",
                    "resource-filter", hostLabels, resourceMatch);
            addRelatedMetricCandidate(candidates, "system.memory.usage", "host", "memory",
                    "resource-filter", hostLabels, resourceMatch);
        }
        for (String metricName : relatedMetricCandidateNames(context, start, end)) {
            addRelatedMetricCandidate(
                    candidates,
                    normalizePromqlMetricName(metricName),
                    StringUtils.hasText(operationName) ? "operation" : "service",
                    relatedMetricFamily(metricName),
                    StringUtils.hasText(operationName) ? "operation-context" : "service-context",
                    StringUtils.hasText(operationName)
                            ? operationContextLabels(context, operationName)
                            : serviceContextLabels(context),
                    StringUtils.hasText(operationName)
                            ? operationContextResourceMatch(context, operationName)
                            : serviceContextResourceMatch(context)
            );
        }
        List<OtlpRelatedMetricsDto.Candidate> rawCandidates = candidates.values().stream()
                .limit(MAX_RELATED_METRICS_LIMIT)
                .toList();
        if (metricQueryRepository.hasPromqlExecutor()) {
            List<OtlpRelatedMetricsDto.Candidate> availableCandidates =
                    filterPromqlAvailableRelatedMetricCandidates(
                            context.getWorkspaceId(), rawCandidates, start, end, limit);
            if (!availableCandidates.isEmpty()) {
                return mergeAvailableRelatedMetricCandidates(availableCandidates, rawCandidates, limit);
            }
        }
        return rawCandidates.stream().limit(limit).toList();
    }

    private List<OtlpRelatedMetricsDto.Candidate> mergeAvailableRelatedMetricCandidates(
            List<OtlpRelatedMetricsDto.Candidate> availableCandidates,
            List<OtlpRelatedMetricsDto.Candidate> rawCandidates,
            int limit) {
        if (limit <= 0) {
            return List.of();
        }
        LinkedHashMap<String, OtlpRelatedMetricsDto.Candidate> merged = new LinkedHashMap<>();
        for (OtlpRelatedMetricsDto.Candidate candidate : availableCandidates) {
            putRelatedMetricCandidate(merged, candidate, limit);
        }
        for (OtlpRelatedMetricsDto.Candidate candidate : rawCandidates) {
            if (!"resource-filter".equals(candidate.getReason())) {
                continue;
            }
            putRelatedMetricCandidate(merged, candidate, limit);
        }
        return merged.values().stream().limit(limit).toList();
    }

    private void putRelatedMetricCandidate(LinkedHashMap<String, OtlpRelatedMetricsDto.Candidate> candidates,
                                           OtlpRelatedMetricsDto.Candidate candidate,
                                           int limit) {
        if (candidate == null || candidates.size() >= limit) {
            return;
        }
        String query = trimToNull(candidate.getQuery());
        if (!StringUtils.hasText(query)) {
            return;
        }
        candidates.putIfAbsent(candidate.getSource() + ":" + normalizePromqlMetricName(query), candidate);
    }

    private List<String> relatedMetricCandidateNames(OtlpMetricsConsoleDto.Context context, long start, long end) {
        return discoverMetricCandidates(context, start, end).names();
    }

    private MetricCandidateDiscovery discoverMetricCandidates(
            OtlpMetricsConsoleDto.Context context, long start, long end) {
        MetricInventoryRepository.Result persistent = discoverPersistentMetricNames(
                context, start, end, DEFAULT_METRICS_QUERY_CANDIDATE_LIMIT);
        List<String> candidates = new ArrayList<>();
        if (persistent.status() == MetricInventoryRepository.Status.SUCCESS) {
            candidates.addAll(persistent.names());
        }
        candidates.addAll(serviceContextMetricCandidateNames(context));
        if (persistent.status() == MetricInventoryRepository.Status.UNSUPPORTED) {
            candidates.addAll(globalRecentMetricCandidateNames(context.getWorkspaceId()));
        }
        return new MetricCandidateDiscovery(
                normalizeCandidateMetricNames(candidates), persistent.status(), persistent.errorMessage());
    }

    private MetricInventoryRepository.Result discoverPersistentMetricNames(
            OtlpMetricsConsoleDto.Context context,
            long start,
            long end,
            int limit) {
        return discoverPersistentMetricNames(context, start, end, null, limit, false, null, null, false);
    }

    private MetricInventoryRepository.Result discoverPersistentMetricNames(
            OtlpMetricsConsoleDto.Context context,
            long start,
            long end,
            String search,
            int limit,
            boolean runtimeOnly,
            String after, Long unqueriedSince, boolean includeTypes) {
        if (context == null || metricInventoryRepositories.isEmpty()) {
            return MetricInventoryRepository.Result.unsupported();
        }
        MetricInventoryRepository.Query query = new MetricInventoryRepository.Query(
                context.getWorkspaceId(),
                trimToNull(context.getServiceName()),
                trimToNull(context.getServiceNamespace()),
                trimToNull(context.getEnvironment()),
                trimToNull(context.getCollectorId()),
                trimToNull(context.getInstance()),
                trimToNull(context.getEndpoint()),
                start,
                end,
                search,
                limit,
                runtimeOnly,
                after, unqueriedSince, includeTypes
        );
        for (MetricInventoryRepository repository : metricInventoryRepositories) {
            if (repository == null) {
                continue;
            }
            MetricInventoryRepository.Result result;
            try {
                result = repository.findMetricNames(query);
            } catch (RuntimeException exception) {
                log.warn("{}: {}", MetricInventoryRepository.Result.INVENTORY_UNAVAILABLE,
                        exception.getClass().getSimpleName());
                return MetricInventoryRepository.Result.failure();
            }
            if (result != null && result.status() != MetricInventoryRepository.Status.UNSUPPORTED) {
                return result;
            }
        }
        return MetricInventoryRepository.Result.unsupported();
    }

    private List<OtlpRelatedMetricsDto.Candidate> filterPromqlAvailableRelatedMetricCandidates(
            String workspaceId,
            List<OtlpRelatedMetricsDto.Candidate> candidates,
            long start,
            long end,
            int limit) {
        if (CollectionUtils.isEmpty(candidates) || limit <= 0) {
            return List.of();
        }
        String step = resolvePromqlStep(start, end, null);
        List<OtlpRelatedMetricsDto.Candidate> available = new ArrayList<>();
        for (OtlpRelatedMetricsDto.Candidate candidate : candidates) {
            for (RelatedMetricAvailabilityProbe probe :
                    buildRelatedMetricAvailabilityProbes(workspaceId, candidate)) {
                MetricQueryRepository.PromqlRangeQueryResult result = metricQueryRepository.queryPromqlRange(
                        RELATED_METRICS_REF_ID,
                        probe.query(),
                        start,
                        end,
                        step
                );
                if (result == null) {
                    continue;
                }
                if (result.errorMessage() != null) {
                    log.debug("query related metric candidate failed: {}", result.errorMessage());
                    continue;
                }
                if (buildMetricsConsoleStats(result.results()).getNonEmptySeries() > 0) {
                    available.add(new OtlpRelatedMetricsDto.Candidate(
                            candidate.getQuery(),
                            candidate.getSource(),
                            candidate.getFamily(),
                            "promql-series",
                            probe.matchedLabels(),
                            probe.resourceMatch()
                    ));
                    break;
                }
            }
            if (available.size() >= limit) {
                break;
            }
        }
        return available;
    }

    private List<RelatedMetricAvailabilityProbe> buildRelatedMetricAvailabilityProbes(
            String workspaceId, OtlpRelatedMetricsDto.Candidate candidate) {
        if (candidate == null || !StringUtils.hasText(candidate.getQuery())) {
            return List.of();
        }
        String metricName = normalizePromqlMetricName(candidate.getQuery());
        if (!StringUtils.hasText(metricName)) {
            return List.of();
        }
        Map<String, String> resourceMatch = candidate.getResourceMatch() == null
                ? Map.of()
                : candidate.getResourceMatch();
        if ("operation".equals(candidate.getSource())
                && StringUtils.hasText(resourceMatch.get("operation_name"))
                && StringUtils.hasText(resourceMatch.get("http_route"))) {
            LinkedHashMap<String, String> operationNameMatch = new LinkedHashMap<>(resourceMatch);
            operationNameMatch.remove("http_route");
            LinkedHashMap<String, String> httpRouteMatch = new LinkedHashMap<>(resourceMatch);
            httpRouteMatch.remove("operation_name");
            LinkedHashMap<String, String> serviceMatch = new LinkedHashMap<>(resourceMatch);
            serviceMatch.remove("operation_name");
            serviceMatch.remove("http_route");
            return List.of(
                    buildRelatedMetricAvailabilityProbe(workspaceId, metricName, candidate, operationNameMatch),
                    buildRelatedMetricAvailabilityProbe(workspaceId, metricName, candidate, httpRouteMatch),
                    buildRelatedMetricAvailabilityProbe(workspaceId, metricName, candidate, serviceMatch)
            );
        }
        return List.of(buildRelatedMetricAvailabilityProbe(workspaceId, metricName, candidate, resourceMatch));
    }

    private RelatedMetricAvailabilityProbe buildRelatedMetricAvailabilityProbe(
            String workspaceId,
            String metricName,
            OtlpRelatedMetricsDto.Candidate candidate,
            Map<String, String> resourceMatch) {
        return new RelatedMetricAvailabilityProbe(
                buildRelatedMetricAvailabilityQuery(workspaceId, metricName, resourceMatch),
                matchedAvailabilityLabels(candidate, resourceMatch),
                resourceMatch
        );
    }

    private String buildRelatedMetricAvailabilityQuery(
            String workspaceId, String metricName, Map<String, String> resourceMatch) {
        List<String> matchers = new ArrayList<>();
        matchers.add("__name__=\"" + escapePromqlLabelValue(metricName) + "\"");
        matchers.add(OtlpMetricSemanticLabels.HERTZBEAT_WORKSPACE_ID + "=\""
                + escapePromqlLabelValue(requireMetricsWorkspace(workspaceId)) + "\"");
        if (!CollectionUtils.isEmpty(resourceMatch)) {
            for (Map.Entry<String, String> entry : resourceMatch.entrySet()) {
                String label = normalizePromqlLabelName(entry.getKey());
                String value = trimToNull(entry.getValue());
                if (!isPromqlLabelName(label) || !StringUtils.hasText(value)) {
                    continue;
                }
                matchers.add(label + "=\"" + escapePromqlLabelValue(value) + "\"");
            }
        }
        return "sum by (__name__) ({" + String.join(", ", matchers) + "})";
    }

    private List<String> matchedAvailabilityLabels(OtlpRelatedMetricsDto.Candidate candidate, Map<String, String> resourceMatch) {
        if (candidate == null || CollectionUtils.isEmpty(candidate.getMatchedLabels()) || CollectionUtils.isEmpty(resourceMatch)) {
            return List.of();
        }
        Set<String> resourceLabels = resourceMatch.keySet();
        return candidate.getMatchedLabels().stream()
                .filter(resourceLabels::contains)
                .toList();
    }

    private void addRelatedMetricCandidate(LinkedHashMap<String, OtlpRelatedMetricsDto.Candidate> candidates,
                                           String query,
                                           String source,
                                           String family,
                                           String reason,
                                           List<String> matchedLabels,
                                           Map<String, String> resourceMatch) {
        String normalizedQuery = trimToNull(query);
        if (!StringUtils.hasText(normalizedQuery)) {
            return;
        }
        String key = source + ":" + normalizePromqlMetricName(normalizedQuery);
        if (candidates.containsKey(key)) {
            return;
        }
        candidates.put(key, new OtlpRelatedMetricsDto.Candidate(
                normalizedQuery,
                source,
                family,
                reason,
                matchedLabels == null ? List.of() : matchedLabels,
                resourceMatch == null ? Map.of() : resourceMatch
        ));
    }

    private List<OtlpRelatedMetricsDto.ResourceMatcher> parseRelatedMetricResourceMatchers(String filter) {
        String normalized = trimToNull(filter);
        if (!StringUtils.hasText(normalized)) {
            return List.of();
        }
        List<OtlpRelatedMetricsDto.ResourceMatcher> matchers = new ArrayList<>();
        for (String rawClause : SignalFilterScanner.splitClauses(normalized)) {
            String clause = trimToNull(rawClause);
            if (!StringUtils.hasText(clause)) {
                continue;
            }
            String parsedMatcher = parseMetricsFriendlyFilterMatcher(clause, Set.of());
            Matcher matcher = METRICS_FILTER_MATCHER.matcher(StringUtils.hasText(parsedMatcher) ? parsedMatcher : clause);
            if (!matcher.matches()) {
                continue;
            }
            String labelName = normalizePromqlLabelName(matcher.group(1));
            if (!isPromqlLabelName(labelName)) {
                continue;
            }
            if (OtlpMetricSemanticLabels.isWorkspaceIdentifier(labelName)) {
                throw new IllegalArgumentException("Workspace must use the authenticated query scope");
            }
            String labelValue = firstText(matcher.group(3), matcher.group(4), matcher.group(5));
            if (!StringUtils.hasText(labelValue)) {
                continue;
            }
            matchers.add(new OtlpRelatedMetricsDto.ResourceMatcher(labelName, matcher.group(2), labelValue));
        }
        return matchers;
    }

    private Map<String, String> resourceMatcherValueMap(List<OtlpRelatedMetricsDto.ResourceMatcher> matchers) {
        if (CollectionUtils.isEmpty(matchers)) {
            return Map.of();
        }
        LinkedHashMap<String, String> values = new LinkedHashMap<>();
        for (OtlpRelatedMetricsDto.ResourceMatcher matcher : matchers) {
            if (matcher == null || !StringUtils.hasText(matcher.getLabel()) || !StringUtils.hasText(matcher.getValue())) {
                continue;
            }
            values.putIfAbsent(matcher.getLabel(), matcher.getValue());
        }
        return values;
    }

    private List<String> matchedLabels(List<OtlpRelatedMetricsDto.ResourceMatcher> matchers, Set<String> labels) {
        if (CollectionUtils.isEmpty(matchers) || CollectionUtils.isEmpty(labels)) {
            return List.of();
        }
        LinkedHashSet<String> matched = new LinkedHashSet<>();
        for (OtlpRelatedMetricsDto.ResourceMatcher matcher : matchers) {
            if (matcher != null && labels.contains(matcher.getLabel())) {
                matched.add(matcher.getLabel());
            }
        }
        return List.copyOf(matched);
    }

    private List<String> serviceContextLabels(OtlpMetricsConsoleDto.Context context) {
        if (context == null || !StringUtils.hasText(context.getServiceName())) {
            return List.of();
        }
        List<String> labels = new ArrayList<>();
        labels.add("service_name");
        if (StringUtils.hasText(context.getServiceNamespace())) {
            labels.add("service_namespace");
        }
        if (StringUtils.hasText(context.getEnvironment())) {
            labels.add("deployment_environment_name");
        }
        if (context.getEntityId() != null) {
            labels.add("hertzbeat_entity_id");
        }
        if (StringUtils.hasText(context.getEntityType())) {
            labels.add("hertzbeat_entity_type");
        }
        return List.copyOf(labels);
    }

    private List<String> operationContextLabels(OtlpMetricsConsoleDto.Context context, String operationName) {
        List<String> labels = new ArrayList<>(serviceContextLabels(context));
        if (StringUtils.hasText(operationName)) {
            labels.add("operation_name");
            labels.add("http_route");
        }
        return List.copyOf(new LinkedHashSet<>(labels));
    }

    private Map<String, String> serviceContextResourceMatch(OtlpMetricsConsoleDto.Context context) {
        if (context == null || !StringUtils.hasText(context.getServiceName())) {
            return Map.of();
        }
        LinkedHashMap<String, String> values = new LinkedHashMap<>();
        values.put("service_name", context.getServiceName());
        if (StringUtils.hasText(context.getServiceNamespace())) {
            values.put("service_namespace", context.getServiceNamespace());
        }
        if (StringUtils.hasText(context.getEnvironment())) {
            values.put("deployment_environment_name", context.getEnvironment());
        }
        if (context.getEntityId() != null) {
            values.put("hertzbeat_entity_id", String.valueOf(context.getEntityId()));
        }
        if (StringUtils.hasText(context.getEntityType())) {
            values.put("hertzbeat_entity_type", context.getEntityType());
        }
        return values;
    }

    private Map<String, String> operationContextResourceMatch(OtlpMetricsConsoleDto.Context context, String operationName) {
        LinkedHashMap<String, String> values = new LinkedHashMap<>(serviceContextResourceMatch(context));
        String normalizedOperationName = trimToNull(operationName);
        if (StringUtils.hasText(normalizedOperationName)) {
            values.put("operation_name", normalizedOperationName);
            values.put("http_route", normalizedOperationName);
        }
        return values;
    }

    private String relatedMetricFamily(String metricName) {
        String normalized = trimToNull(metricName);
        if (!StringUtils.hasText(normalized)) {
            return "other";
        }
        String lower = normalized.toLowerCase(Locale.ROOT);
        if (lower.contains("cpu")) {
            return "cpu";
        }
        if (lower.contains("memory") || lower.contains("mem") || lower.contains("working_set") || lower.contains("rss")) {
            return "memory";
        }
        if (lower.contains("duration") || lower.contains("latency")) {
            return "latency";
        }
        if (lower.endsWith("_count") || lower.contains("request") || lower.contains("rpc")) {
            return "throughput";
        }
        return "other";
    }

    private int resolveRelatedMetricsLimit(String requestedLimit) {
        String normalizedLimit = trimToNull(requestedLimit);
        if (!StringUtils.hasText(normalizedLimit) || !normalizedLimit.matches("\\d+")) {
            return DEFAULT_RELATED_METRICS_LIMIT;
        }
        try {
            int parsed = Integer.parseInt(normalizedLimit);
            return parsed > 0 ? Math.min(parsed, MAX_RELATED_METRICS_LIMIT) : DEFAULT_RELATED_METRICS_LIMIT;
        } catch (NumberFormatException ignored) {
            return DEFAULT_RELATED_METRICS_LIMIT;
        }
    }

    private List<LogEntry> queryRecentLogs(long start, long end) {
        return logQueryRepository.queryRecentLogs(start, end, SAMPLE_LIMIT);
    }

    private List<LogEntry> queryRecentLogs(String workspaceId, long start, long end) {
        return logQueryRepository.queryRecentLogs(workspaceId, start, end, SAMPLE_LIMIT);
    }

    private <T> List<T> safeBeanList(List<T> items) {
        if (items == null) {
            return List.of();
        }
        return items.stream().filter(Objects::nonNull).toList();
    }

    private TelemetryIdentitySnapshot resolveRecentExternalSignalContext(String workspaceId,
                                                                        String serviceName, String serviceNamespace,
                                                                        String environment) {
        if (TelemetrySourceContext.isSelf()) { return null; }
        String requiredServiceName = trimToNull(serviceName);
        String requiredServiceNamespace = trimToNull(serviceNamespace);
        String requiredEnvironment = trimToNull(environment);
        return observabilitySignalIntakeGateway.collectRecentExternalIdentitySnapshots(
                        workspaceId, List.of(), List.of(), List.of()).stream()
                .filter(snapshot -> StringUtils.hasText(trimToNull(snapshot.getServiceName())))
                .filter(snapshot -> requiredServiceName == null
                        || requiredServiceName.equals(trimToNull(snapshot.getServiceName())))
                .filter(snapshot -> requiredServiceNamespace == null
                        || requiredServiceNamespace.equals(trimToNull(snapshot.getServiceNamespace())))
                .filter(snapshot -> requiredEnvironment == null
                        || requiredEnvironment.equals(trimToNull(snapshot.getEnvironmentName())))
                .sorted(Comparator
                        .comparingInt((TelemetryIdentitySnapshot snapshot) -> signalContextPriority(snapshot.getSignal()))
                        .thenComparing(TelemetryIdentitySnapshot::getObservedAt,
                                Comparator.nullsLast(Comparator.reverseOrder())))
                .findFirst()
                .orElse(null);
    }

    private int signalContextPriority(String signal) {
        if ("traces".equalsIgnoreCase(signal)) {
            return 0;
        }
        if ("logs".equalsIgnoreCase(signal)) {
            return 1;
        }
        return 2;
    }

    private boolean isOtlpSnapshot(TelemetryIdentitySnapshot snapshot) {
        return snapshot != null && TelemetryIdentitySnapshot.SOURCE_OTLP.equals(snapshot.getSource());
    }


    private void appendIdentitySamples(List<OtlpEntityBindingSummaryDto.CanonicalIdentitySample> samples,
                                       List<TelemetryIdentitySnapshot> snapshots) {
        Set<String> seen = new LinkedHashSet<>();
        for (TelemetryIdentitySnapshot snapshot : snapshots) {
            if (snapshot == null || CollectionUtils.isEmpty(snapshot.getCanonicalIdentities())) {
                continue;
            }
            for (String key : EntityCanonicalIdentityRegistry.CANONICAL_OTEL_RESOURCE_KEYS) {
                String value = snapshot.getCanonicalIdentities().get(key);
                if (!StringUtils.hasText(value) || !seen.add(snapshot.getSignal() + ":" + key + ":" + value)) {
                    continue;
                }
                samples.add(new OtlpEntityBindingSummaryDto.CanonicalIdentitySample(key, value, snapshot.getSignal()));
                if (samples.size() >= 12) {
                    return;
                }
            }
        }
    }

    private boolean isExternalLog(LogEntry logEntry) {
        if (logEntry == null || CollectionUtils.isEmpty(logEntry.getResource())) {
            return true;
        }
        return !isWorkspaceNoiseResource(logEntry.getResource());
    }

    private boolean isExternalTrace(TraceListItemDto traceItem) {
        if (traceItem == null) {
            return false;
        }
        if (!CollectionUtils.isEmpty(traceItem.getServiceStats())) {
            return traceItem.getServiceStats().keySet().stream()
                    .anyMatch(service -> !isSelfTelemetryResource(Map.of("service.name", service))
                            && !isWorkspaceNoiseService(service));
        }
        return !CollectionUtils.isEmpty(traceItem.getResourceAttributes())
                && !isWorkspaceNoiseResource(traceItem.getResourceAttributes())
                && !isSelfTelemetryResource(traceItem.getResourceAttributes());
    }

    private boolean isSelfTelemetryResource(Map<?, ?> resourceAttributes) {
        if (CollectionUtils.isEmpty(resourceAttributes)) {
            return false;
        }
        String serviceName = normalizeValue(resourceAttributes.get("service.name"));
        String serviceNamespace = normalizeValue(resourceAttributes.get("service.namespace"));
        return "hertzbeat".equals(serviceName)
                || "apache-hertzbeat".equals(serviceName)
                || "hertzbeat".equals(serviceNamespace)
                || "apache-hertzbeat".equals(serviceNamespace);
    }

    private boolean isWorkspaceNoiseResource(Map<?, ?> resourceAttributes) {
        if (isSelfTelemetryResource(resourceAttributes)) {
            return true;
        }
        if (CollectionUtils.isEmpty(resourceAttributes)) {
            return false;
        }
        String serviceName = normalizeValue(resourceAttributes.get("service.name"));
        return isWorkspaceNoiseService(serviceName);
    }

    private boolean isWorkspaceNoiseService(String serviceName) {
        if (TelemetrySourceContext.isSelf()) { return false; }
        String normalized = normalizeValue(serviceName);
        return StringUtils.hasText(normalized) && WORKSPACE_INFRA_SERVICE_NAMES.contains(normalized);
    }

    private String normalizeValue(Object value) {
        if (value == null) {
            return null;
        }
        String text = String.valueOf(value).trim();
        return text.isEmpty() ? null : text.toLowerCase(Locale.ROOT);
    }

    private Set<String> canonicalIdentityKeySet() {
        return new LinkedHashSet<>(EntityCanonicalIdentityRegistry.CANONICAL_OTEL_RESOURCE_KEYS);
    }

    private Map<Long, List<EntityIdentity>> collectRecentBoundEntityIdentities(
            String workspaceId, List<TelemetryIdentitySnapshot> snapshots) {
        if (CollectionUtils.isEmpty(snapshots)) {
            return Collections.emptyMap();
        }
        Set<String> identityKeys = canonicalIdentityKeySet();
        Set<String> normalizedValues = new LinkedHashSet<>();
        Map<String, Integer> matchOrder = new HashMap<>();
        int order = 0;
        for (TelemetryIdentitySnapshot snapshot : snapshots) {
            if (snapshot == null || CollectionUtils.isEmpty(snapshot.getCanonicalIdentities())) {
                continue;
            }
            for (Map.Entry<String, String> entry : snapshot.getCanonicalIdentities().entrySet()) {
                if (!identityKeys.contains(entry.getKey())) {
                    continue;
                }
                String normalizedValue = normalizeIdentityValue(entry.getValue());
                if (!StringUtils.hasText(normalizedValue)) {
                    continue;
                }
                normalizedValues.add(normalizedValue);
                matchOrder.putIfAbsent(entry.getKey() + "\u0000" + normalizedValue, order++);
            }
        }
        if (normalizedValues.isEmpty()) {
            return Collections.emptyMap();
        }
        List<EntityIdentity> matchedIdentities =
                workspaceQueryGateway.findIdentitiesByKeysAndNormalizedValues(
                        workspaceId, identityKeys, normalizedValues);
        if (CollectionUtils.isEmpty(matchedIdentities)) {
            return Collections.emptyMap();
        }

        Map<Long, Integer> entityOrder = new HashMap<>();
        Map<Long, List<EntityIdentity>> groupedIdentities = new LinkedHashMap<>();
        for (EntityIdentity identity : matchedIdentities) {
            if (identity == null || identity.getEntityId() == null) {
                continue;
            }
            String normalizedValue = normalizeIdentityValue(defaultText(identity.getNormalizedValue(), identity.getIdentityValue()));
            if (!StringUtils.hasText(normalizedValue)) {
                continue;
            }
            int currentOrder = matchOrder.getOrDefault(identity.getIdentityKey() + "\u0000" + normalizedValue, Integer.MAX_VALUE);
            entityOrder.merge(identity.getEntityId(), currentOrder, Math::min);
            groupedIdentities.computeIfAbsent(identity.getEntityId(), key -> new ArrayList<>()).add(identity);
        }

        return groupedIdentities.entrySet().stream()
                .sorted(Comparator.comparingInt(entry -> entityOrder.getOrDefault(entry.getKey(), Integer.MAX_VALUE)))
                .limit(6)
                .collect(LinkedHashMap::new, (map, entry) -> map.put(entry.getKey(), entry.getValue()), Map::putAll);
    }

    private String normalizeIdentityValue(String value) {
        return StringUtils.hasText(value) ? value.trim().toLowerCase(Locale.ROOT) : null;
    }

    private Set<String> boundIdentityMatchKeys(Map<Long, List<EntityIdentity>> entityIdentityMap) {
        if (CollectionUtils.isEmpty(entityIdentityMap)) {
            return Collections.emptySet();
        }
        Set<String> matches = new LinkedHashSet<>();
        for (List<EntityIdentity> identities : entityIdentityMap.values()) {
            if (CollectionUtils.isEmpty(identities)) {
                continue;
            }
            for (EntityIdentity identity : identities) {
                if (identity == null || !StringUtils.hasText(identity.getIdentityKey())) {
                    continue;
                }
                String normalizedValue = normalizeIdentityValue(
                        defaultText(identity.getNormalizedValue(), identity.getIdentityValue())
                );
                if (!StringUtils.hasText(normalizedValue)) {
                    continue;
                }
                matches.add(identity.getIdentityKey() + "\u0000" + normalizedValue);
            }
        }
        return matches;
    }

    private List<OtlpEntityBindingSummaryDto.UnboundEntityCandidate> buildUnboundEntityCandidates(
            List<TelemetryIdentitySnapshot> snapshots, Set<String> boundIdentityMatches) {
        if (CollectionUtils.isEmpty(snapshots)) {
            return Collections.emptyList();
        }
        Map<String, CandidateAccumulator> candidates = new LinkedHashMap<>();
        for (TelemetryIdentitySnapshot snapshot : snapshots) {
            if (snapshot == null || CollectionUtils.isEmpty(snapshot.getCanonicalIdentities())) {
                continue;
            }
            if (matchesKnownEntityIdentity(snapshot.getCanonicalIdentities(), boundIdentityMatches)) {
                continue;
            }
            String serviceName = trimToNull(firstText(
                    snapshot.getServiceName(),
                    snapshot.getCanonicalIdentities().get("service.name")
            ));
            if (!StringUtils.hasText(serviceName) || isWorkspaceNoiseService(serviceName)) {
                continue;
            }
            String namespace = trimToNull(firstText(
                    snapshot.getServiceNamespace(),
                    snapshot.getCanonicalIdentities().get("service.namespace")
            ));
            String environment = trimToNull(firstText(
                    snapshot.getEnvironmentName(),
                    snapshot.getCanonicalIdentities().get("deployment.environment.name")
            ));
            String candidateKey = normalizeIdentityValue(serviceName) + "|"
                    + defaultText(normalizeIdentityValue(namespace), "") + "|"
                    + defaultText(normalizeIdentityValue(environment), "");
            CandidateAccumulator accumulator = candidates.computeIfAbsent(candidateKey,
                    ignored -> new CandidateAccumulator(serviceName, namespace, environment,
                            snapshot.getCanonicalIdentities()));
            accumulator.add(snapshot.getSignal(), snapshot.getObservedAt(), snapshot.getCanonicalIdentities());
        }
        return candidates.values().stream()
                .sorted(Comparator.comparing(
                        CandidateAccumulator::latestObservedAt,
                        Comparator.nullsLast(Comparator.reverseOrder())
                ))
                .limit(DEFAULT_RECENT_UNBOUND_CANDIDATE_LIMIT)
                .map(CandidateAccumulator::toDto)
                .toList();
    }

    private boolean matchesKnownEntityIdentity(Map<String, String> canonicalIdentities, Set<String> boundIdentityMatches) {
        if (CollectionUtils.isEmpty(canonicalIdentities) || CollectionUtils.isEmpty(boundIdentityMatches)) {
            return false;
        }
        Set<String> identityKeys = canonicalIdentityKeySet();
        for (Map.Entry<String, String> entry : canonicalIdentities.entrySet()) {
            if (!identityKeys.contains(entry.getKey())) {
                continue;
            }
            String normalizedValue = normalizeIdentityValue(entry.getValue());
            if (StringUtils.hasText(normalizedValue)
                    && boundIdentityMatches.contains(entry.getKey() + "\u0000" + normalizedValue)) {
                return true;
            }
        }
        return false;
    }

    private String truncateLogBody(Object body) {
        if (body == null) {
            return null;
        }
        String text = String.valueOf(body).trim();
        if (text.length() <= 80) {
            return text;
        }
        return text.substring(0, 77) + "...";
    }

    private Long toEpochMillis(LocalDateTime localDateTime) {
        if (localDateTime == null) {
            return null;
        }
        return localDateTime.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
    }

    private String firstText(String... candidates) {
        for (String candidate : candidates) {
            if (StringUtils.hasText(candidate)) {
                return trimForwardedValue(candidate);
            }
        }
        return null;
    }

    private String trimForwardedValue(String value) {
        if (!StringUtils.hasText(value)) {
            return value;
        }
        String trimmed = value.trim();
        if (trimmed.startsWith("\"") && trimmed.endsWith("\"") && trimmed.length() > 1) {
            trimmed = trimmed.substring(1, trimmed.length() - 1);
        }
        int commaIndex = trimmed.indexOf(',');
        if (commaIndex > 0) {
            trimmed = trimmed.substring(0, commaIndex);
        }
        return trimmed.trim();
    }


    private static String message(String key) {
        return OtlpIngestionMessages.get(key);
    }

    private static String message(String key, Object... args) {
        return OtlpIngestionMessages.format(key, args);
    }

    private String defaultText(String primary, String fallback) {
        return StringUtils.hasText(primary) ? primary : fallback;
    }

    private OtlpMetricsConsoleDto.Context resolveMetricsConsoleContext(
                                                                       String workspaceId,
                                                                       Long entityId, String requestedEntityType,
                                                                       long start, long end,
                                                                       String serviceName, String serviceNamespace,
                                                                       String environment) {
        return resolveMetricsConsoleContext(workspaceId, entityId, requestedEntityType, start, end,
                serviceName, serviceNamespace, environment, true);
    }

    private OtlpMetricsConsoleDto.Context resolveMetricsConsoleContext(
            String workspaceId, Long entityId, String requestedEntityType, long start, long end,
            String serviceName, String serviceNamespace, String environment, boolean inferRecentContext) {
        String resolvedServiceName = trimToNull(serviceName);
        String resolvedServiceNamespace = trimToNull(serviceNamespace);
        String resolvedEnvironment = trimToNull(environment);
        String entityType = trimToNull(requestedEntityType);
        String entityName = null;
        if (entityId != null) {
            Optional<ObserveEntity> entity = workspaceQueryGateway.findEntityById(workspaceId, entityId);
            if (entity.isEmpty()) {
                throw new TelemetryStorageUnavailableException();
            }
            if (!StringUtils.hasText(entityType)) {
                entityType = entity.map(ObserveEntity::getType).map(this::trimToNull).orElse(null);
            }
            entityName = entity
                    .map(value -> StringUtils.hasText(value.getDisplayName()) ? value.getDisplayName() : value.getName())
                    .orElse(null);
            List<EntityIdentity> identities = workspaceQueryGateway.findIdentitiesByEntityId(workspaceId, entityId);
            Set<String> resolvedIdentityKeys = new LinkedHashSet<>();
            for (EntityIdentity identity : rankedEntityIdentities(identities)) {
                if (!StringUtils.hasText(identity.getIdentityKey()) || !StringUtils.hasText(identity.getIdentityValue())) {
                    continue;
                }
                if (!resolvedIdentityKeys.add(identity.getIdentityKey())) {
                    continue;
                }
                switch (identity.getIdentityKey()) {
                    case "service.name" -> resolvedServiceName = trimToNull(identity.getIdentityValue());
                    case "service.namespace" -> resolvedServiceNamespace = trimToNull(identity.getIdentityValue());
                    case "deployment.environment.name" -> resolvedEnvironment = trimToNull(identity.getIdentityValue());
                    default -> {
                    }
                }
            }
            if (!StringUtils.hasText(resolvedServiceName) && entity.isPresent()
                    && "service".equalsIgnoreCase(trimToNull(entity.get().getType()))) {
                resolvedServiceName = trimToNull(entity.get().getName());
            }
            if (!StringUtils.hasText(resolvedServiceNamespace) && entity.isPresent()) {
                resolvedServiceNamespace = trimToNull(entity.get().getNamespace());
            }
            if (!StringUtils.hasText(resolvedEnvironment) && entity.isPresent()) {
                resolvedEnvironment = trimToNull(entity.get().getEnvironment());
            }
        }
        OtlpMetricsConsoleDto.Context context = new OtlpMetricsConsoleDto.Context(
                entityId, entityType, entityName, resolvedServiceName, resolvedServiceNamespace, resolvedEnvironment,
                null, null, start, end);
        if (!inferRecentContext || TelemetrySourceContext.isSelf()) {
            return context;
        }
        TelemetryIdentitySnapshot recentMetricContext = observabilitySignalIntakeGateway.resolveRecentOtlpMetricContext(
                workspaceId, resolvedServiceName, resolvedServiceNamespace, resolvedEnvironment
        );
        if (recentMetricContext != null) {
            if (!StringUtils.hasText(resolvedServiceName)) {
                resolvedServiceName = trimToNull(recentMetricContext.getServiceName());
            }
            if (!StringUtils.hasText(resolvedServiceNamespace)) {
                resolvedServiceNamespace = trimToNull(recentMetricContext.getServiceNamespace());
            }
            if (!StringUtils.hasText(resolvedEnvironment)) {
                resolvedEnvironment = trimToNull(recentMetricContext.getEnvironmentName());
            }
        }
        if (isWorkspaceNoiseService(resolvedServiceName)) {
            resolvedServiceName = null;
            resolvedServiceNamespace = null;
            resolvedEnvironment = null;
        }
        if (!StringUtils.hasText(resolvedServiceName)
                || !StringUtils.hasText(resolvedServiceNamespace)
                || !StringUtils.hasText(resolvedEnvironment)) {
            TelemetryIdentitySnapshot fallbackSignalContext = resolveRecentExternalSignalContext(
                    workspaceId, resolvedServiceName, resolvedServiceNamespace, resolvedEnvironment
            );
            if (fallbackSignalContext != null) {
                if (!StringUtils.hasText(resolvedServiceName)) {
                    resolvedServiceName = trimToNull(fallbackSignalContext.getServiceName());
                }
                if (!StringUtils.hasText(resolvedServiceNamespace)) {
                    resolvedServiceNamespace = trimToNull(fallbackSignalContext.getServiceNamespace());
                }
                if (!StringUtils.hasText(resolvedEnvironment)) {
                    resolvedEnvironment = trimToNull(fallbackSignalContext.getEnvironmentName());
                }
            }
        }
        context.setServiceName(resolvedServiceName);
        context.setServiceNamespace(resolvedServiceNamespace);
        context.setEnvironment(resolvedEnvironment);
        return context;
    }

    private List<EntityIdentity> rankedEntityIdentities(List<EntityIdentity> identities) {
        if (CollectionUtils.isEmpty(identities)) {
            return List.of();
        }
        return identities.stream()
                .sorted(Comparator.comparing(EntityIdentity::isPrimaryIdentity).reversed()
                        .thenComparing(EntityIdentity::getPriority, Comparator.nullsLast(Comparator.reverseOrder()))
                        .thenComparing(EntityIdentity::getId, Comparator.nullsLast(Comparator.reverseOrder())))
                .toList();
    }

    private OtlpMetricsConsoleDto queryDefaultMetricsConsole(OtlpMetricsConsoleDto.Context initialContext,
                                                             boolean explicitContextRequested,
                                                             String filter,
                                                             String groupBy,
                                                             String aggregation,
                                                             String temporalAggregation,
                                                             long resolvedStart,
                                                             long resolvedEnd,
                                                             String resolvedStep,
                                                             int resolvedSeriesLimit) {
        if (!metricQueryRepository.hasPromqlExecutor()) {
            return null;
        }
        List<OtlpMetricsConsoleDto.Context> candidateContexts = new ArrayList<>();
        addCandidateMetricsContext(candidateContexts, initialContext, resolvedStart, resolvedEnd);
        if (!explicitContextRequested && !TelemetrySourceContext.isSelf()) {
            observabilitySignalIntakeGateway.collectRecentOtlpMetricContexts(
                            initialContext.getWorkspaceId(), DEFAULT_RECENT_SERVICE_LIMIT).stream()
                    .map(snapshot -> {
                        OtlpMetricsConsoleDto.Context recent = new OtlpMetricsConsoleDto.Context(
                                null,
                                null,
                                null,
                                trimToNull(snapshot.getServiceName()),
                                trimToNull(snapshot.getServiceNamespace()),
                                trimToNull(snapshot.getEnvironmentName()),
                                initialContext.getCollectorId(),
                                initialContext.getOperationName(),
                                resolvedStart,
                                resolvedEnd
                        );
                        recent.setWorkspaceId(initialContext.getWorkspaceId());
                        recent.setInstance(initialContext.getInstance());
                        recent.setEndpoint(initialContext.getEndpoint());
                        return recent;
                    })
                    .forEach(context -> addCandidateMetricsContext(
                            candidateContexts, context, resolvedStart, resolvedEnd));
        }
        OtlpMetricsConsoleDto firstEmptyConsole = null;
        String lastErrorMessage = null;
        String inventoryFailureMessage = null;
        OtlpMetricsConsoleDto.Context successfulInventoryContext = null;
        for (OtlpMetricsConsoleDto.Context candidateContext : candidateContexts) {
            MetricCandidateDiscovery discovery =
                    discoverMetricCandidates(candidateContext, resolvedStart, resolvedEnd);
            if (discovery.status() == MetricInventoryRepository.Status.FAILURE) {
                inventoryFailureMessage = discovery.errorMessage();
            } else if (discovery.status() == MetricInventoryRepository.Status.SUCCESS) {
                successfulInventoryContext = candidateContext;
            }
            for (String metricName : discovery.names()) {
                String candidateQuery = buildMetricsQueryForMetric(candidateContext, metricName, filter, groupBy, aggregation, temporalAggregation);
                if (candidateQuery == null) {
                    continue;
                }
                MetricsQueryExecution execution = executeMetricsConsoleQuery(candidateQuery, resolvedStart,
                        resolvedEnd, resolvedStep, resolvedSeriesLimit);
                if (execution.errorMessage() != null) {
                    lastErrorMessage = execution.errorMessage();
                    continue;
                }
                OtlpMetricsConsoleDto console = new OtlpMetricsConsoleDto(
                        candidateContext,
                        candidateQuery,
                        execution.datasource(),
                        WarehouseConstants.PROMQL,
                        execution.results(),
                        execution.stats(),
                        deriveMetricsEmptyStateReason(execution.results(), execution.stats()),
                        execution.results() == null ? null : trimToNull(execution.results().getMsg())
                );
                if (execution.stats().getNonEmptySeries() > 0) {
                    console.setResults(MetricConsoleSampleUnits.resolve(execution.datasource(), execution.results(),
                            normalizePromqlMetricName(metricName), normalizeAggregation(aggregation), temporalAggregation,
                            this::discoverMetricMetadata));
                    return console;
                }
                if (firstEmptyConsole == null) {
                    firstEmptyConsole = console;
                }
            }
        }
        if (inventoryFailureMessage != null) {
            return new OtlpMetricsConsoleDto(
                    initialContext,
                    null,
                    null,
                    WarehouseConstants.PROMQL,
                    null,
                    new OtlpMetricsConsoleDto.Stats(0, 0, null),
                    "load_failed",
                    inventoryFailureMessage
            );
        }
        if (firstEmptyConsole != null) {
            return firstEmptyConsole;
        }
        if (successfulInventoryContext != null) {
            return new OtlpMetricsConsoleDto(
                    successfulInventoryContext,
                    null,
                    null,
                    WarehouseConstants.PROMQL,
                    null,
                    new OtlpMetricsConsoleDto.Stats(0, 0, null),
                    "no_data",
                    null
            );
        }
        if (lastErrorMessage != null) {
            return new OtlpMetricsConsoleDto(
                    initialContext,
                    null,
                    null,
                    WarehouseConstants.PROMQL,
                    null,
                    new OtlpMetricsConsoleDto.Stats(0, 0, null),
                    "load_failed",
                    lastErrorMessage
            );
        }
        return null;
    }


    private OtlpMetricsConsoleDto unsupportedMetricsQuery(
            OtlpMetricsConsoleDto.Context context, String query) {
        return new OtlpMetricsConsoleDto(
                context,
                query,
                null,
                WarehouseConstants.PROMQL,
                null,
                new OtlpMetricsConsoleDto.Stats(0, 0, null),
                "unsupported_query",
                null
        );
    }

    private String defaultMetricName(OtlpMetricsConsoleDto.Context context) {
        if (context == null || !StringUtils.hasText(context.getServiceName())) {
            return null;
        }
        return candidateMetricNames(context).stream().findFirst().orElse(null);
    }

    private List<String> candidateMetricNames(OtlpMetricsConsoleDto.Context context) {
        List<String> contextCandidates = serviceContextMetricCandidateNames(context);
        if (!CollectionUtils.isEmpty(contextCandidates)) {
            return contextCandidates;
        }
        return globalRecentMetricCandidateNames(context.getWorkspaceId());
    }

    private List<String> serviceContextMetricCandidateNames(OtlpMetricsConsoleDto.Context context) {
        if (context == null || !StringUtils.hasText(context.getServiceName())) {
            return List.of();
        }
        if (TelemetrySourceContext.isSelf()) { return List.of(); }
        List<String> candidates = new ArrayList<>(contextServiceExperienceMetricNames(context));
        candidates.addAll(observabilitySignalIntakeGateway.collectRecentOtlpMetricNames(
                context.getWorkspaceId(),
                context.getServiceName(),
                context.getServiceNamespace(),
                context.getEnvironment(),
                DEFAULT_RECENT_METRIC_NAME_LIMIT
        ));
        return normalizeCandidateMetricNames(candidates);
    }

    private List<String> globalRecentMetricCandidateNames(String workspaceId) {
        if (TelemetrySourceContext.isSelf()) { return List.of(); }
        return normalizeCandidateMetricNames(observabilitySignalIntakeGateway.collectRecentOtlpMetricNames(
                workspaceId,
                null,
                null,
                null,
                DEFAULT_RECENT_METRIC_NAME_LIMIT
        ));
    }

    private List<String> contextServiceExperienceMetricNames(OtlpMetricsConsoleDto.Context context) {
        if (context == null || !"hertzbeat-demo".equalsIgnoreCase(trimToNull(context.getServiceNamespace()))) {
            return List.of();
        }
        String serviceMetricSegment = normalizePromqlMetricName(context.getServiceName());
        if (!StringUtils.hasText(serviceMetricSegment)) {
            return List.of("rpc_server_duration_milliseconds");
        }
        return List.of(
                "rpc_server_duration_milliseconds",
                "hertzbeat_demo_" + serviceMetricSegment + "_latency_ms_milliseconds"
        );
    }

    private List<String> normalizeCandidateMetricNames(List<String> metricNames) {
        if (CollectionUtils.isEmpty(metricNames)) {
            return List.of();
        }
        return metricNames.stream()
                .map(this::normalizePromqlMetricName)
                .filter(StringUtils::hasText)
                .filter(metricName -> !isWorkspaceNoiseMetric(metricName))
                .distinct()
                .limit(DEFAULT_METRICS_QUERY_CANDIDATE_LIMIT)
                .toList();
    }

    private String buildMetricsQueryForMetric(OtlpMetricsConsoleDto.Context context,
                                              String metricName,
                                              String filter,
                                              String groupBy,
                                              String aggregation,
                                              String temporalAggregation) {
        if (context == null || !StringUtils.hasText(context.getWorkspaceId())) {
            return null;
        }
        String normalizedMetricName = normalizePromqlMetricName(metricName);
        if (!StringUtils.hasText(normalizedMetricName)) {
            return null;
        }
        var alternatives = evidenceMatchers(context, normalizedMetricName, filter);
        String group = normalizeGroupBy(groupBy, normalizedMetricName);
        tagPolicy(context, normalizedMetricName).requireQueryable(alternatives, group);
        List<String> selectors = alternatives.stream().distinct().map(matchers -> "{" + String.join(", ", matchers) + "}").toList();
        String spaceAggregation = normalizeAggregation(aggregation);
        if (MetricGovernance.QUANTILES.containsKey(spaceAggregation)) {
            boolean allowed = TelemetrySourceContext.isSelf() ? "histogram_p95".equals(spaceAggregation)
                    : metricGovernance.permitsPercentile(context.getWorkspaceId(), normalizedMetricName, spaceAggregation);
            if (!allowed) {
                throw new ObservabilityQueryRequestException();
            }
        }
        String normalizedTemporal = trimToNull(temporalAggregation);
        if (StringUtils.hasText(normalizedTemporal) && normalizedTemporal.toLowerCase(Locale.ROOT).startsWith("nested_")) {
            String control = normalizedTemporal.toLowerCase(Locale.ROOT);
            if (!control.matches("nested_(avg|sum|min|max|count)_[1-9][0-9]{0,4}_after_"
                    + "(avg|sum|min|max|count)_[1-9][0-9]{0,4}")) {
                throw new ObservabilityQueryRequestException();
            }
            String[] parts = control.split("_");
            long outer = Long.parseLong(parts[2]);
            long inner = Long.parseLong(parts[5]);
            if (outer > 86400 || inner > 86400 || outer <= inner) {
                throw new ObservabilityQueryRequestException();
            }
            String firstStage = aggregateMetricSeries(spaceAggregation, group,
                    combineMetricExpressions(selectors, "rollup_" + parts[4] + "_" + inner));
            return parts[1] + "_over_time((" + firstStage + ")[" + outer + "s:" + inner + "s])";
        }
        return aggregateMetricSeries(spaceAggregation, group, combineMetricExpressions(selectors, temporalAggregation));
    }

    private static String aggregateMetricSeries(String aggregation, String group, String expression) {
        String grouped = " by (" + group + ") (" + expression + ")";
        String quantile = MetricGovernance.QUANTILES.get(aggregation);
        return quantile == null ? aggregation + grouped : "histogram_quantile(" + quantile + ", sum" + grouped + ")";
    }

    private List<List<String>> metricMatcherAlternatives(OtlpMetricsConsoleDto.Context context, String metricName,
                                                         String filter, String operationLabel, String operationName) {
        String normalized = trimToNull(filter);
        if (!StringUtils.hasText(normalized)) {
            return List.of(metricScopeMatchers(context, metricName, null, operationLabel, operationName));
        }
        if (normalized.length() > 8192) {
            throw new ObservabilityQueryRequestException();
        }
        List<String> alternatives;
        try {
            alternatives = SignalFilterScanner.splitDisjunctionsPreservingEmpty(normalized);
        } catch (IllegalArgumentException exception) {
            throw new ObservabilityQueryRequestException();
        }
        if (alternatives.size() > 16) {
            throw new ObservabilityQueryRequestException();
        }
        List<List<String>> branches = new ArrayList<>();
        int clauseCount = 0;
        for (String alternative : alternatives) {
            if (!StringUtils.hasText(alternative)) {
                throw new ObservabilityQueryRequestException();
            }
            clauseCount += SignalFilterScanner.splitClausesPreservingEmpty(alternative).size();
            if (clauseCount > 100) {
                throw new ObservabilityQueryRequestException();
            }
            branches.add(metricScopeMatchers(context, metricName, alternative, operationLabel, operationName));
        }
        return branches;
    }

    private String combineMetricExpressions(List<String> selectors, String temporalAggregation) {
        List<String> expressions = selectors.stream()
                .map(selector -> wrapMetricSelectorForTemporalAggregation(selector, temporalAggregation))
                .toList();
        return expressions.size() == 1 ? expressions.getFirst() : "(" + String.join(" or ", expressions) + ")";
    }


    private List<String> metricScopeMatchers(OtlpMetricsConsoleDto.Context context, String normalizedMetricName,
                                             String filter, String operationLabel, String operationName) {
        List<String> matchers = new ArrayList<>();
        Set<String> scopedLabels = new LinkedHashSet<>();
        addExactMetricMatcher(matchers, scopedLabels, OtlpMetricSemanticLabels.HERTZBEAT_WORKSPACE_ID,
                context.getWorkspaceId());
        matchers.add("__name__=\"" + escapePromqlLabelValue(normalizedMetricName) + "\"");
        scopedLabels.add("__name__");
        if (StringUtils.hasText(context.getServiceName())) {
            matchers.add("service_name=\"" + escapePromqlLabelValue(context.getServiceName()) + "\"");
            scopedLabels.add("service_name");
        }
        if (StringUtils.hasText(context.getServiceNamespace())) {
            matchers.add("service_namespace=\"" + escapePromqlLabelValue(context.getServiceNamespace()) + "\"");
            scopedLabels.add("service_namespace");
        }
        if (StringUtils.hasText(context.getEnvironment())) {
            matchers.add("deployment_environment_name=\"" + escapePromqlLabelValue(context.getEnvironment()) + "\"");
            scopedLabels.add("deployment_environment_name");
        }
        if (context.getEntityId() != null) {
            matchers.add("hertzbeat_entity_id=\"" + escapePromqlLabelValue(String.valueOf(context.getEntityId())) + "\"");
            scopedLabels.add("hertzbeat_entity_id");
        }
        if (StringUtils.hasText(context.getEntityType())) {
            matchers.add("hertzbeat_entity_type=\"" + escapePromqlLabelValue(context.getEntityType()) + "\"");
            scopedLabels.add("hertzbeat_entity_type");
        }
        addDedicatedMetricsScope(matchers, scopedLabels, context);
        String normalizedOperationName = trimToNull(operationName);
        if (StringUtils.hasText(operationLabel) && StringUtils.hasText(normalizedOperationName)) {
            matchers.add(operationLabel + "=\"" + escapePromqlLabelValue(normalizedOperationName) + "\"");
            scopedLabels.add(operationLabel);
        }
        matchers.addAll(parseMetricsFilterMatchers(filter, scopedLabels, matchers));
        return matchers;
    }

    private void addDedicatedMetricsScope(
            List<String> matchers,
            Set<String> scopedLabels,
            OtlpMetricsConsoleDto.Context context) {
        addExactMetricMatcher(matchers, scopedLabels, "hertzbeat_collector_id", context.getCollectorId());
        addExactMetricMatcher(matchers, scopedLabels, "service_instance_id", context.getInstance());
        addExactMetricMatcher(matchers, scopedLabels, "http_route", context.getEndpoint());
    }

    private void addExactMetricMatcher(
            List<String> matchers,
            Set<String> scopedLabels,
            String label,
            String value) {
        if (!StringUtils.hasText(value)) {
            return;
        }
        matchers.add(label + "=\"" + escapePromqlLabelValue(value) + "\"");
        scopedLabels.add(label);
    }


    private List<String> parseMetricsFilterMatchers(String filter) {
        return parseMetricsFilterMatchers(filter, Set.of(), List.of());
    }

    private String normalizeMetricsColonFilter(String clause) {
        if (!StringUtils.hasText(clause)) {
            return clause;
        }
        boolean exclude = false;
        if (clause.regionMatches(true, 0, "NOT ", 0, 4)) {
            clause = trimToNull(clause.substring(4));
            exclude = true;
        } else if (clause.startsWith("!")) {
            clause = trimToNull(clause.substring(1));
            exclude = true;
        }
        Matcher matcher = METRICS_COLON_FILTER_MATCHER.matcher(clause == null ? "" : clause);
        if (matcher.matches()) {
            return matcher.group(1) + (exclude ? "!=" : "=") + matcher.group(2);
        }
        if (exclude) {
            throw new ObservabilityQueryRequestException();
        }
        return clause;
    }

    private List<String> parseMetricsFilterMatchers(String filter, Set<String> excludedLabels,
                                                    List<String> lockedMatchers) {
        String normalized = trimToNull(filter);
        if (!StringUtils.hasText(normalized)) {
            return List.of();
        }
        List<String> matchers = new ArrayList<>();
        for (String rawClause : SignalFilterScanner.splitClausesPreservingEmpty(normalized)) {
            String clause = normalizeMetricsColonFilter(trimToNull(rawClause));
            if (!StringUtils.hasText(clause)) {
                throw new ObservabilityQueryRequestException();
            }
            String parsedMatcher = parseMetricsFriendlyFilterMatcher(clause, excludedLabels);
            if (StringUtils.hasText(parsedMatcher)) {
                matchers.add(parsedMatcher);
                continue;
            }
            Matcher matcher = METRICS_FILTER_MATCHER.matcher(clause);
            if (!matcher.matches()) {
                throw new ObservabilityQueryRequestException();
            }
            String labelName = normalizePromqlLabelName(matcher.group(1));
            if (!isPromqlLabelName(labelName)) {
                throw new ObservabilityQueryRequestException();
            }
            String quoted = matcher.group(3) != null ? matcher.group(3) : matcher.group(4);
            String labelValue = quoted == null ? matcher.group(5) : decodeMetricLiteral(quoted, matcher.group(4) != null);
            if (labelValue == null) {
                throw new ObservabilityQueryRequestException();
            }
            String operator = matcher.group(2);
            if (quoted == null && labelValue.contains("*") && ("=".equals(operator) || "!=".equals(operator))) {
                labelValue = "^" + escapePromqlRegexValue(labelValue).replace("\\*", ".*") + "$";
                operator = "=".equals(operator) ? "=~" : "!~";
            }
            String parsed = labelName + operator + "\"" + escapePromqlLabelValue(labelValue) + "\"";
            if (excludedLabels.contains(labelName)) {
                if ("=".equals(matcher.group(2)) && lockedMatchers.contains(parsed)) {
                    continue;
                }
                throw new ObservabilityQueryRequestException();
            }
            matchers.add(parsed);
        }
        return matchers;
    }

    private String parseMetricsFriendlyFilterMatcher(String clause, Set<String> excludedLabels) {
        String listMatcher = parseMetricsListFilterMatcher(clause, excludedLabels);
        if (StringUtils.hasText(listMatcher)) {
            return listMatcher;
        }
        String textMatcher = parseMetricsTextFilterMatcher(clause, excludedLabels);
        if (StringUtils.hasText(textMatcher)) {
            return textMatcher;
        }
        return parseMetricsPresenceFilterMatcher(clause, excludedLabels);
    }

    private String parseMetricsListFilterMatcher(String clause, Set<String> excludedLabels) {
        Matcher matcher = METRICS_FILTER_LIST_OPERATOR_PATTERN.matcher(clause);
        if (!matcher.matches()) {
            return null;
        }
        String labelName = normalizePromqlLabelName(matcher.group(1));
        if (!isPromqlLabelName(labelName) || excludedLabels.contains(labelName)) {
            return null;
        }
        String valueList = trimToNull(matcher.group(3));
        if (!StringUtils.hasText(valueList) || valueList.length() < 2
                || !valueList.startsWith("(") || !valueList.endsWith(")")) {
            return null;
        }
        List<String> values = SignalFilterScanner.splitListValuesPreservingEmpty(
                        valueList.substring(1, valueList.length() - 1)).stream()
                .map(value -> stripMetricsFilterQuotes(trimToNull(value)))
                .toList();
        if (values.isEmpty() || values.stream().anyMatch(value -> !StringUtils.hasText(value))) {
            return null;
        }
        String regex = "^(?:" + values.stream()
                .map(this::escapePromqlRegexValue)
                .collect(java.util.stream.Collectors.joining("|")) + ")$";
        String operator = trimToNull(matcher.group(2));
        String promqlOperator = operator != null && operator.replaceAll("\\s+", " ").equalsIgnoreCase("not in")
                ? "!~"
                : "=~";
        return labelName + promqlOperator + "\"" + escapePromqlLabelValue(regex) + "\"";
    }

    private String parseMetricsTextFilterMatcher(String clause, Set<String> excludedLabels) {
        Matcher matcher = METRICS_FILTER_TEXT_OPERATOR_PATTERN.matcher(clause);
        if (!matcher.matches()) {
            return null;
        }
        String labelName = normalizePromqlLabelName(matcher.group(1));
        if (!isPromqlLabelName(labelName) || excludedLabels.contains(labelName)) {
            return null;
        }
        String value = stripMetricsFilterQuotes(trimToNull(matcher.group(3)));
        if (!StringUtils.hasText(value)) {
            return null;
        }
        String regex = ".*" + escapePromqlRegexValue(value) + ".*";
        String operator = trimToNull(matcher.group(2));
        String promqlOperator = operator != null && operator.replaceAll("\\s+", " ").equalsIgnoreCase("not contains")
                ? "!~"
                : "=~";
        return labelName + promqlOperator + "\"" + escapePromqlLabelValue(regex) + "\"";
    }

    private String parseMetricsPresenceFilterMatcher(String clause, Set<String> excludedLabels) {
        Matcher matcher = METRICS_FILTER_PRESENCE_OPERATOR_PATTERN.matcher(clause);
        if (!matcher.matches()) {
            return null;
        }
        String labelName = normalizePromqlLabelName(matcher.group(1));
        if (!isPromqlLabelName(labelName) || excludedLabels.contains(labelName)) {
            return null;
        }
        String operator = trimToNull(matcher.group(2));
        String promqlOperator = operator != null && operator.replaceAll("\\s+", " ").equalsIgnoreCase("not exists")
                ? "!~"
                : "=~";
        return labelName + promqlOperator + "\".+\"";
    }





    private String stripMetricsFilterQuotes(String value) {
        if (value == null || value.length() < 2) {
            return value;
        }
        char first = value.charAt(0);
        char last = value.charAt(value.length() - 1);
        if ((first == '"' && last == '"') || (first == '\'' && last == '\'')) {
            return trimToNull(value.substring(1, value.length() - 1));
        }
        return value;
    }

    private String escapePromqlRegexValue(String value) {
        String normalized = trimToNull(value);
        if (!StringUtils.hasText(normalized)) {
            return "";
        }
        StringBuilder escaped = new StringBuilder();
        for (int index = 0; index < normalized.length(); index++) {
            char character = normalized.charAt(index);
            if ("\\.^$|?*+()[]{}".indexOf(character) >= 0) {
                escaped.append('\\');
            }
            escaped.append(character);
        }
        return escaped.toString();
    }

    private String normalizePromqlLabelName(String label) {
        String normalized = trimToNull(label);
        if (!StringUtils.hasText(normalized)) {
            return null;
        }
        normalized = normalized.replaceAll("[^A-Za-z0-9_:]", "_");
        if (!normalized.isEmpty() && Character.isDigit(normalized.charAt(0))) {
            normalized = "_" + normalized;
        }
        return normalized;
    }

    private void addCandidateMetricsContext(List<OtlpMetricsConsoleDto.Context> contexts,
                                            OtlpMetricsConsoleDto.Context candidate,
                                            long resolvedStart,
                                            long resolvedEnd) {
        if (candidate == null || !StringUtils.hasText(candidate.getServiceName())) {
            return;
        }
        OtlpMetricsConsoleDto.Context normalized = new OtlpMetricsConsoleDto.Context(
                candidate.getEntityId(),
                trimToNull(candidate.getEntityType()),
                candidate.getEntityName(),
                trimToNull(candidate.getServiceName()),
                trimToNull(candidate.getServiceNamespace()),
                trimToNull(candidate.getEnvironment()),
                trimToNull(candidate.getCollectorId()),
                trimToNull(candidate.getOperationName()),
                resolvedStart,
                resolvedEnd
        );
        normalized.setWorkspaceId(candidate.getWorkspaceId());
        normalized.setInstance(trimToNull(candidate.getInstance()));
        normalized.setEndpoint(trimToNull(candidate.getEndpoint()));
        boolean duplicated = contexts.stream().anyMatch(existing ->
                Objects.equals(trimToNull(existing.getServiceName()), trimToNull(normalized.getServiceName()))
                        && Objects.equals(trimToNull(existing.getServiceNamespace()), trimToNull(normalized.getServiceNamespace()))
                        && Objects.equals(trimToNull(existing.getEnvironment()), trimToNull(normalized.getEnvironment()))
                        && Objects.equals(trimToNull(existing.getCollectorId()), trimToNull(normalized.getCollectorId()))
                        && Objects.equals(trimToNull(existing.getInstance()), trimToNull(normalized.getInstance()))
                        && Objects.equals(trimToNull(existing.getEndpoint()), trimToNull(normalized.getEndpoint()))
        );
        if (!duplicated) {
            contexts.add(normalized);
        }
    }

    private MetricsQueryExecution executeMetricsConsoleQuery(String query,
                                                             long resolvedStart,
                                                             long resolvedEnd,
                                                             String resolvedStep,
                                                             int resolvedSeriesLimit) {
        return executeMetricsConsoleQuery(
                query, resolvedStart, resolvedEnd, resolvedStep, resolvedSeriesLimit, false, false);
    }

    private MetricsQueryExecution executeMetricsConsoleQuery(String query,
                                                             long resolvedStart,
                                                             long resolvedEnd,
                                                             String resolvedStep,
                                                             int resolvedSeriesLimit,
                                                             boolean sourceSeriesLimit, boolean greptimeFallback) {
        MetricQueryRepository.PromqlRangeQueryResult queryResult;
        if (greptimeFallback) {
            queryResult = metricQueryRepository.queryGreptimePromqlRange(METRICS_CONSOLE_REF_ID, query, resolvedStart, resolvedEnd,
                    resolvedStep, resolvedSeriesLimit);
        } else if (sourceSeriesLimit) {
            queryResult = metricQueryRepository.queryPromqlRange(METRICS_CONSOLE_REF_ID, query, resolvedStart, resolvedEnd,
                    resolvedStep, resolvedSeriesLimit);
        } else {
            queryResult = metricQueryRepository.queryPromqlRange(METRICS_CONSOLE_REF_ID, query, resolvedStart, resolvedEnd, resolvedStep);
        }
        if (queryResult == null) {
            log.warn(MetricQueryRepository.PROMQL_QUERY_FAILED);
            return new MetricsQueryExecution(
                    null,
                    null,
                    new OtlpMetricsConsoleDto.Stats(0, 0, null),
                    MetricQueryRepository.PROMQL_QUERY_FAILED
            );
        }
        if (MetricQueryRepository.PROMQL_QUERY_INVALID.equals(queryResult.errorMessage())) {
            throw new ObservabilityQueryRequestException();
        }
        if (queryResult.errorMessage() != null) {
            log.warn(queryResult.errorMessage());
            return new MetricsQueryExecution(
                    queryResult.datasource(),
                    null,
                    new OtlpMetricsConsoleDto.Stats(0, 0, null),
                    queryResult.errorMessage()
            );
        }
        DatasourceQueryData results = sourceSeriesLimit
                ? queryResult.results()
                : limitMetricsConsoleResults(queryResult.results(), resolvedSeriesLimit);
        return new MetricsQueryExecution(
                queryResult.datasource(),
                results,
                buildMetricsConsoleStats(results),
                null
        );
    }

    private List<String> collectRecentServices(List<TelemetryIdentitySnapshot> snapshots, int limit) {
        if (CollectionUtils.isEmpty(snapshots) || limit <= 0) {
            return List.of();
        }
        LinkedHashSet<String> services = new LinkedHashSet<>();
        snapshots.stream()
                .filter(Objects::nonNull)
                .sorted(Comparator.comparing(
                        TelemetryIdentitySnapshot::getObservedAt,
                        Comparator.nullsLast(Comparator.reverseOrder())
                ))
                .map(snapshot -> firstText(snapshot.getServiceName(),
                        snapshot.getCanonicalIdentities() == null ? null : snapshot.getCanonicalIdentities().get("service.name")))
                .filter(StringUtils::hasText)
                .forEach(serviceName -> {
                    if (services.size() < limit) {
                        services.add(serviceName);
                    }
                });
        return List.copyOf(services);
    }


    private int metricNamePriority(String metricName) {
        String normalized = trimToNull(metricName);
        if (!StringUtils.hasText(normalized)) {
            return Integer.MAX_VALUE;
        }
        normalized = normalized.toLowerCase(Locale.ROOT);
        if (normalized.contains("http_server") && normalized.endsWith("_count")) {
            return 0;
        }
        if (normalized.contains("rpc_server") && normalized.endsWith("_count")) {
            return 1;
        }
        if (normalized.contains("request_duration_count")) {
            return 2;
        }
        if (normalized.contains("duration_count")) {
            return 3;
        }
        if (normalized.endsWith("_count")) {
            return 4;
        }
        if (normalized.contains("active_requests")) {
            return 5;
        }
        if (normalized.endsWith("_sum")) {
            return 6;
        }
        if (normalized.endsWith("_bucket")) {
            return 8;
        }
        return 7;
    }

    private String normalizePromqlMetricName(String metricName) {
        String normalized = trimToNull(metricName);
        if (!StringUtils.hasText(normalized)) {
            return null;
        }
        normalized = normalized.replaceAll("[^A-Za-z0-9_:]", "_");
        normalized = normalized.replaceAll("_+", "_");
        if (!normalized.isEmpty() && Character.isDigit(normalized.charAt(0))) {
            normalized = "_" + normalized;
        }
        return normalized;
    }

    private boolean isWorkspaceNoiseMetric(String metricName) {
        String normalized = trimToNull(metricName);
        if (!StringUtils.hasText(normalized)) {
            return true;
        }
        if (TelemetrySourceContext.isSelf()) { return false; }
        String lower = normalized.toLowerCase(Locale.ROOT);
        return lower.startsWith("otelcol_")
                || lower.startsWith("process_")
                || lower.startsWith("scrape_")
                || lower.startsWith("target_info")
                || lower.startsWith("otel_scope_")
                || lower.contains("exporter_send_")
                || lower.contains("receiver_accepted_")
                || lower.contains("receiver_refused_");
    }

    private String normalizeAggregation(String aggregation) {
        String normalized = trimToNull(aggregation);
        return StringUtils.hasText(normalized) ? normalized : DEFAULT_METRICS_AGGREGATION;
    }

    private String wrapMetricSelectorForTemporalAggregation(String selector, String temporalAggregation) {
        String normalized = trimToNull(temporalAggregation);
        if (!StringUtils.hasText(normalized) || "raw".equalsIgnoreCase(normalized)) {
            return selector;
        }
        String function = normalized.toLowerCase(Locale.ROOT);
        if (function.matches("rollup_(avg|sum|min|max|count)_[1-9][0-9]{0,4}")) {
            int separator = function.lastIndexOf('_');
            long seconds = Long.parseLong(function.substring(separator + 1));
            if (seconds > 86400) {
                throw new ObservabilityQueryRequestException();
            }
            return function.substring("rollup_".length(), separator) + "_over_time(" + selector + "[" + seconds + "s])";
        }
        if (!List.of("rate", "increase", "delta").contains(function)) {
            throw new ObservabilityQueryRequestException();
        }
        return function + "(" + selector + "[5m])";
    }

    private String normalizeGroupBy(String groupBy, String metricName) {
        String normalized = trimToNull(groupBy);
        if (!StringUtils.hasText(normalized) && !metricName.endsWith("_bucket")) {
            return DEFAULT_METRICS_GROUP_BY;
        }
        LinkedHashSet<String> groupLabels = new LinkedHashSet<>();
        for (String label : (normalized == null ? "" : normalized).split(",", -1)) {
            String trimmed = trimToNull(label);
            if (!StringUtils.hasText(trimmed)) {
                if (normalized != null) {
                    throw new ObservabilityQueryRequestException();
                }
                continue;
            }
            String resolvedLabel = normalizeMetricsGroupByLabel(trimmed);
            if (!isPromqlLabelName(resolvedLabel)) {
                throw new ObservabilityQueryRequestException();
            }
            groupLabels.add(resolvedLabel);
        }
        if (metricName.endsWith("_bucket")) {
            groupLabels.add("le");
        }
        groupLabels.add("__name__");
        if (normalized == null) {
            groupLabels.addAll(METRICS_ENTITY_CONTEXT_GROUP_LABELS);
        }
        return String.join(", ", groupLabels);
    }

    private String normalizeMetricsGroupByLabel(String label) {
        String normalized = trimToNull(label);
        if (!StringUtils.hasText(normalized)) {
            return null;
        }
        String resourceKey = normalized.toLowerCase(Locale.ROOT);
        if (resourceKey.startsWith("resource:")) {
            resourceKey = resourceKey.substring("resource:".length());
        }
        if (EntityCanonicalIdentityRegistry.isCanonicalOtelResourceKey(resourceKey)
                || resourceKey.startsWith("hertzbeat.")) {
            return resourceKey.replace('.', '_').replace('-', '_');
        }
        return isPromqlLabelName(normalized) ? normalized : null;
    }

    private boolean isPromqlLabelName(String label) {
        return label != null && label.matches("[A-Za-z_:][A-Za-z0-9_:]*");
    }

    private String decodeMetricLiteral(String value, boolean singleQuoted) {
        StringBuilder json = new StringBuilder("\"");
        for (int index = 0; index < value.length(); index++) {
            char character = value.charAt(index);
            if (character == '\\' && index + 1 < value.length()) {
                char escaped = value.charAt(++index);
                if (singleQuoted && escaped == '\'') {
                    json.append(escaped);
                } else {
                    json.append('\\').append(escaped);
                }
            } else {
                if (singleQuoted && character == '"') {
                    json.append('\\');
                }
                json.append(character);
            }
        }
        return org.apache.hertzbeat.common.util.JsonUtil.fromJsonQuietly(json.append('"').toString(), String.class);
    }

    private String escapePromqlLabelValue(String value) {
        String literal = org.apache.hertzbeat.common.util.JsonUtil.toJson(value == null ? "" : value);
        return literal.substring(1, literal.length() - 1);
    }

    private String resolvePromqlStep(long start, long end, String requestedStep) {
        String normalizedStep = trimToNull(requestedStep);
        if (StringUtils.hasText(normalizedStep) && normalizedStep.matches("\\d+")) {
            try {
                long seconds = Long.parseLong(normalizedStep);
                if (seconds > 0 && seconds <= Duration.ofDays(1).toSeconds()) {
                    return seconds + "s";
                }
            } catch (NumberFormatException ignored) {
                // Fall back to the automatic step for out-of-range values.
            }
        }
        long rangeMillis = Math.max(1L, end - start);
        if (rangeMillis <= Duration.ofHours(1).toMillis()) {
            return "30s";
        }
        if (rangeMillis <= Duration.ofHours(6).toMillis()) {
            return "1m";
        }
        if (rangeMillis <= Duration.ofDays(1).toMillis()) {
            return "5m";
        }
        return "15m";
    }

    private int resolveMetricsSeriesLimit(String requestedLimit) {
        String normalizedLimit = trimToNull(requestedLimit);
        if (!StringUtils.hasText(normalizedLimit) || !normalizedLimit.matches("\\d+")) {
            return DEFAULT_METRICS_SERIES_LIMIT;
        }
        try {
            int limit = Integer.parseInt(normalizedLimit);
            return limit > 0 ? Math.min(limit, MAX_METRICS_SERIES_LIMIT) : DEFAULT_METRICS_SERIES_LIMIT;
        } catch (NumberFormatException ignored) {
            return DEFAULT_METRICS_SERIES_LIMIT;
        }
    }

    private DatasourceQueryData limitMetricsConsoleResults(DatasourceQueryData results, int seriesLimit) {
        if (results == null || seriesLimit <= 0 || CollectionUtils.isEmpty(results.getFrames())
                || results.getFrames().size() <= seriesLimit) {
            return results;
        }
        return new DatasourceQueryData(
                results.getRefId(),
                results.getStatus(),
                results.getMsg(),
                results.getFrames().stream().limit(seriesLimit).toList()
        );
    }

    private String trimToNull(String value) {
        return StringUtils.hasText(value) ? value.trim() : null;
    }

    private String requireMetricsWorkspace(String workspaceId) {
        return requireWorkspace(workspaceId);
    }

    private String requireWorkspace(String workspaceId) {
        String normalized = trimToNull(workspaceId);
        if (!StringUtils.hasText(normalized)) {
            throw new TelemetryStorageUnavailableException();
        }
        return normalized;
    }

    private final class CandidateAccumulator {
        private final String suggestedName;
        private final String namespace;
        private final String environment;
        private final LinkedHashSet<String> signals = new LinkedHashSet<>();
        private final LinkedHashMap<String, String> canonicalIdentities = new LinkedHashMap<>();
        private Long latestObservedAt;

        private CandidateAccumulator(String suggestedName, String namespace, String environment,
                                     Map<String, String> canonicalIdentities) {
            this.suggestedName = suggestedName;
            this.namespace = namespace;
            this.environment = environment;
            mergeCanonicalIdentities(canonicalIdentities);
        }

        private void add(String signal, Long observedAt, Map<String, String> canonicalIdentities) {
            String normalizedSignal = trimToNull(signal);
            if (StringUtils.hasText(normalizedSignal)) {
                signals.add(normalizedSignal);
            }
            if (observedAt != null && (latestObservedAt == null || observedAt > latestObservedAt)) {
                latestObservedAt = observedAt;
            }
            mergeCanonicalIdentities(canonicalIdentities);
        }

        private Long latestObservedAt() {
            return latestObservedAt;
        }

        private OtlpEntityBindingSummaryDto.UnboundEntityCandidate toDto() {
            String primaryIdentityValue = firstText(canonicalIdentities.get("service.name"), suggestedName);
            return new OtlpEntityBindingSummaryDto.UnboundEntityCandidate(
                    suggestedName,
                    "service",
                    namespace,
                    environment,
                    "service.name",
                    primaryIdentityValue,
                    List.copyOf(signals),
                    new LinkedHashMap<>(canonicalIdentities),
                    latestObservedAt
            );
        }

        private void mergeCanonicalIdentities(Map<String, String> identities) {
            if (CollectionUtils.isEmpty(identities)) {
                return;
            }
            for (String key : EntityCanonicalIdentityRegistry.CANONICAL_OTEL_RESOURCE_KEYS) {
                String value = trimToNull(identities.get(key));
                if (StringUtils.hasText(value)) {
                    canonicalIdentities.putIfAbsent(key, value);
                }
            }
        }
    }

    private record MetricsQueryExecution(String datasource,
                                         DatasourceQueryData results,
                                         OtlpMetricsConsoleDto.Stats stats,
                                         String errorMessage) {
    }

    private record MetricCandidateDiscovery(
            List<String> names,
            MetricInventoryRepository.Status status,
            String errorMessage) {
    }

    private record RelatedMetricAvailabilityProbe(String query,
                                                  List<String> matchedLabels,
                                                  Map<String, String> resourceMatch) {
    }
}
