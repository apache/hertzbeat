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

package org.apache.hertzbeat.warehouse.store.history.tsdb.greptime;

import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;

import org.apache.hertzbeat.common.observability.dto.log.LogAnalysis;
import org.apache.hertzbeat.common.observability.dto.log.LogComparison;
import org.apache.hertzbeat.common.observability.dto.log.LogQuerySet;
import org.apache.hertzbeat.common.observability.dto.log.LogFacets;
import org.apache.hertzbeat.common.observability.dto.log.LogSeverityCategory;
import io.greptime.GreptimeDB;
import io.greptime.models.AuthInfo;
import io.greptime.models.DataType;
import io.greptime.models.Err;
import io.greptime.models.Result;
import io.greptime.models.Table;
import io.greptime.models.TableSchema;
import io.greptime.models.WriteOk;
import io.greptime.options.GreptimeOptions;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAmount;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.math.NumberUtils;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.constants.MetricDataConstants;
import org.apache.hertzbeat.common.entity.arrow.ArrowCell;
import org.apache.hertzbeat.common.entity.arrow.RowWrapper;
import org.apache.hertzbeat.common.entity.dto.Value;
import org.apache.hertzbeat.common.entity.event.CollectionExecutionEvent;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.hertzbeat.common.entity.metric.NativeMetricSystemContext;
import org.apache.hertzbeat.common.observability.dto.log.LogTrendBucket;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchQuery;
import org.apache.hertzbeat.common.observability.dto.log.LogTransactions;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.common.runtime.ConditionalOnNormalBusinessRuntime;
import org.apache.hertzbeat.common.util.Base64Util;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.common.util.TimePeriodUtil;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.db.GreptimeQueryGuard;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.store.history.tsdb.AbstractHistoryDataStorage;
import org.apache.hertzbeat.warehouse.store.history.tsdb.LogIssuePopulation;
import org.apache.hertzbeat.warehouse.store.history.tsdb.HistoryDataReader.ServerAvailability;
import org.apache.hertzbeat.warehouse.store.history.tsdb.vm.PromQlQueryContent;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.util.MultiValueMap;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponents;
import org.springframework.web.util.UriComponentsBuilder;

/**
 * GreptimeDB data storage, requires GreptimeDB 1.3.1 or later
 */
@Component
@ConditionalOnNormalBusinessRuntime
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
@Slf4j
public class GreptimeDbDataStorage extends AbstractHistoryDataStorage {

    private static final String BASIC = "Basic";
    private static final String QUERY_RANGE_PATH = "/v1/prometheus/api/v1/query_range";
    private static final String LABEL_KEY_NAME = "__name__";
    private static final String LABEL_KEY_FIELD = "__field__";
    private static final String LABEL_KEY_INSTANCE = "instance";
    private static final String LOG_TABLE_NAME = GreptimeNativeLogs.SOURCE;
    private static final String TRACE_TABLE_NAME = WarehouseConstants.TRACE_TABLE_NAME;
    private static final String COLLECTION_EVENT_TABLE_NAME = "hzb_collection_events";
    private static final TableSchema COLLECTION_EVENT_SCHEMA = TableSchema.newBuilder(COLLECTION_EVENT_TABLE_NAME)
            .addTag("monitor_id", DataType.String)
            .addTag("entity_id", DataType.String)
            .addTag("app", DataType.String)
            .addTag("metric_set", DataType.String)
            .addTag("outcome", DataType.String)
            .addTag("failure_class", DataType.String)
            .addTag("phase", DataType.String)
            .addTag("collector_id", DataType.String)
            .addTimestamp("observed_at", DataType.TimestampMillisecond)
            .addField("duration_ms", DataType.Int64)
            .addField("target", DataType.String)
            .addField("field_count", DataType.Int32)
            .addField("row_count", DataType.Int32)
            .build();

    @Override
    public LogFacets.Values logFacetValues(
            LogFacets.Scope scope,
            LogFacets.Field field, int limit) {
        return GreptimeLogFacets.values(greptimeSqlQueryExecutor, scope, field, limit, facetWhere(scope));
    }

    @Override
    public LogFacets.Values logFacetValues(LogFacets.Scope scope, LogFacets.Field field, int limit, String valueSearch) {
        return GreptimeLogFacets.values(greptimeSqlQueryExecutor, scope, field, limit, facetWhere(scope), valueSearch);
    }

    @Override
    public LogFacets.Values structuredLogFacetValues(LogSearchQuery query, LogFacets.Field field, int limit, String valueSearch) {
        return GreptimeLogFacets.values(greptimeSqlQueryExecutor, query.scope(), field, limit, structuredWhere(query), valueSearch);
    }

    @Override
    public LogFacets.Fields logFacetFields(
            LogFacets.Scope scope) {
        return GreptimeLogFacets.fields(greptimeSqlQueryExecutor, scope, facetWhere(scope));
    }


    private String structuredWhere(LogSearchQuery query) {
        return searchedWhere(query.scope(), query.expression())
                + (query.selection() == null ? "" : " AND " + GreptimeLogGroupProjection.selection(query.selection()));
    }

    @Override
    public LogFacets.Fields structuredLogFacetFields(LogSearchQuery query) {
        return GreptimeLogFacets.fields(greptimeSqlQueryExecutor, query.scope(), structuredWhere(query));
    }

    @Override
    public LogFacets.Values structuredLogFacetValues(LogSearchQuery query, LogFacets.Field field, int limit) {
        return GreptimeLogFacets.values(greptimeSqlQueryExecutor, query.scope(), field, limit, structuredWhere(query));
    }

    @Override
    public LogIssuePopulation errorIssueRecords(LogComparison.Source source, String release) {
        var scope = source.scope();
        String workspace = java.util.Objects.requireNonNull(workspaceCondition(scope.workspaceId()));
        String accepted = GreptimeNativeLogs.acceptedRows(workspace + " AND timestamp >= to_timestamp_millis(" + scope.start()
                + ") AND timestamp <= to_timestamp_millis(" + scope.end() + ") AND severity_number BETWEEN 17 AND 24");
        String releaseFilter = release == null ? "" : " AND COALESCE(json_get_string(resource_attributes, '$[\"service.version\"]'), "
                + "json_get_string(resource_attributes, '$.service.version')) = '" + safeString(release) + "'";
        String bounded = "SELECT * FROM (" + accepted + ") issue_records" + comparisonWhere(source) + releaseFilter
                + " LIMIT " + (LogIssuePopulation.LIMIT + 1);
        String sql = "SELECT " + NATIVE_LOG_SELECT_COLUMNS + ", COUNT(*) OVER () AS issue_population FROM ("
                + bounded + ") issue_window LIMIT " + LogIssuePopulation.LIMIT;
        var rows = greptimeSqlQueryExecutor.executeStrict(sql);
        long count = rows.isEmpty() ? 0 : Long.parseLong(rows.getFirst().get("issue_population").toString());
        if (count > LogIssuePopulation.LIMIT) return new LogIssuePopulation(true, List.of());
        if (count != rows.size()) throw new TelemetryStorageUnavailableException();
        return new LogIssuePopulation(false, mapRowsToLogEntries(rows));
    }

    @Override
    public List<LogEntry> queryStructuredLogs(LogSearchQuery query, int offset, int limit, String sort) {
        var scope = query.scope();
        return queryLogsByMultipleConditionsWithPagination(scope.start(), scope.end(), scope.traceId(), scope.spanId(),
                scope.severityNumber(), scope.severityText(), null, offset, limit, scope.excludedServiceNames(),
                scope.requireServiceName(), scope.workspaceId(), scope.serviceName(), scope.serviceNamespace(), scope.environment(),
                scope.resourceFilters(), scope.attributeFilters(), scope.severityCategory(), sort, structuredWhere(query));
    }

    @Override
    public org.apache.hertzbeat.common.observability.dto.log.LogCalculated.PageResult calculatedPage(
            org.apache.hertzbeat.common.observability.dto.log.LogCalculated.Query query) {
        return GreptimeLogCalculatedPage.read(greptimeSqlQueryExecutor, query, facetWhere(query.scope()), this::mapRowsToLogEntries);
    }

    @Override
    public org.apache.hertzbeat.common.observability.dto.log.LogCalculated.TrendResult calculatedTrend(
            org.apache.hertzbeat.common.observability.dto.log.LogCalculated.Query query) {
        return GreptimeLogCalculatedAggregate.trend(greptimeSqlQueryExecutor, query, facetWhere(query.scope()));
    }

    @Override
    public org.apache.hertzbeat.common.observability.dto.log.LogCalculated.FacetResult calculatedFacet(
            org.apache.hertzbeat.common.observability.dto.log.LogCalculated.Query query) {
        return GreptimeLogCalculatedAggregate.facet(greptimeSqlQueryExecutor, query, facetWhere(query.scope()));
    }

    @Override
    public org.apache.hertzbeat.common.observability.dto.log.LogCalculated.AnalysisResult calculatedAnalysis(
            org.apache.hertzbeat.common.observability.dto.log.LogCalculated.Query query) {
        return GreptimeLogCalculatedAnalysis.read(greptimeSqlQueryExecutor, query, facetWhere(query.scope()));
    }

    @Override
    public org.apache.hertzbeat.common.observability.dto.log.LogCalculated.Preview calculatedPreview(
            org.apache.hertzbeat.common.observability.dto.log.LogCalculated.Definition definition, String sample) {
        return GreptimeLogCalculatedPreview.read(greptimeSqlQueryExecutor, definition, sample);
    }

    @Override
    public void calculatedPattern(String pattern) {
        GreptimeLogCalculatedPreview.checkPattern(greptimeSqlQueryExecutor, pattern);
    }

    @Override
    public long countStructuredLogs(LogSearchQuery query) {
        var scope = query.scope();
        return countLogsByMultipleConditions(scope.start(), scope.end(), scope.traceId(), scope.spanId(), scope.severityNumber(),
                scope.severityText(), null, scope.excludedServiceNames(), scope.requireServiceName(), scope.workspaceId(),
                scope.serviceName(), scope.serviceNamespace(), scope.environment(), scope.resourceFilters(),
                scope.attributeFilters(), scope.severityCategory(), structuredWhere(query));
    }

    @Override
    public Map<String, Long> structuredLogOverview(LogSearchQuery query) {
        var scope = query.scope();
        return countLogsBySeverityBuckets(scope.start(), scope.end(), scope.traceId(), scope.spanId(), scope.severityNumber(),
                scope.severityText(), null, scope.excludedServiceNames(), scope.requireServiceName(), scope.workspaceId(),
                scope.serviceName(), scope.serviceNamespace(), scope.environment(), scope.resourceFilters(),
                scope.attributeFilters(), scope.severityCategory(), structuredWhere(query));
    }

    @Override
    public Map<String, Long> structuredLogTraceCoverage(LogSearchQuery query) {
        var scope = query.scope();
        return countLogTraceCoverage(scope.start(), scope.end(), scope.traceId(), scope.spanId(), scope.severityNumber(),
                scope.severityText(), null, scope.excludedServiceNames(), scope.requireServiceName(), scope.workspaceId(),
                scope.serviceName(), scope.serviceNamespace(), scope.environment(), scope.resourceFilters(),
                scope.attributeFilters(), scope.severityCategory(), structuredWhere(query));
    }

    @Override
    public List<LogTrendBucket> structuredLogTrend(LogSearchQuery query, long intervalMs) {
        var scope = query.scope();
        return countLogsByInterval(scope.start(), scope.end(), intervalMs, scope.traceId(), scope.spanId(), scope.severityNumber(),
                scope.severityText(), null, scope.excludedServiceNames(), scope.requireServiceName(), scope.workspaceId(),
                scope.serviceName(), scope.serviceNamespace(), scope.environment(), scope.resourceFilters(),
                scope.attributeFilters(), scope.severityCategory(), structuredWhere(query));
    }

    @Override
    public Map<String, Long> structuredLogGroups(LogSearchQuery query, String groupBy, int limit, String orderBy, long minCount) {
        if (limit < 1 || limit > 100 || minCount < 1 || minCount > 1_000_000
                || !List.of("count-asc", "count-desc").contains(orderBy)) {
            throw new IllegalArgumentException("Invalid structured grouping controls");
        }
        String expression = logGroupByExpression(groupBy);
        if (!StringUtils.hasText(expression)) {
            throw new IllegalArgumentException("Invalid log grouping field");
        }
        String sql = "SELECT COALESCE(NULLIF(" + expression + ", ''), 'unknown') as groupValue, COUNT(*) as count FROM "
                + LOG_TABLE_NAME + structuredWhere(query) + " GROUP BY groupValue HAVING COUNT(*) >= " + minCount
                + " ORDER BY count " + ("count-asc".equals(orderBy) ? "ASC" : "DESC") + ", groupValue ASC LIMIT " + limit;
        try {
            var rows = greptimeSqlQueryExecutor.executeStrict(sql);
            Map<String, Long> result = new java.util.LinkedHashMap<>();
            for (var row : rows) {
                validateScopedGroupedRow(query.scope().workspaceId(), row, "groupValue");
                result.put(String.valueOf(columnValue(row, "groupValue")),
                        aggregateLong(query.scope().workspaceId(), row, "count", false));
            }
            return result;
        } catch (RuntimeException failure) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    @Override
    public org.apache.hertzbeat.common.observability.dto.log.PreparedLogGroupSelection prepareLogGroupSelection(
            String workspaceId, org.apache.hertzbeat.common.observability.dto.log.LogGroupSelection selection) {
        if (workspaceId == null || workspaceId.isBlank()) {
            throw new IllegalArgumentException("Trusted workspace required");
        }
        try {
            return greptimeSqlQueryExecutor.prepareLogGroupSelection(selection);
        } catch (UnsupportedOperationException unsupported) {
            throw unsupported;
        } catch (RuntimeException unavailable) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    @Override
    public LogComparison.Result logComparison(LogComparison.Source a, LogComparison.Source b,
                                              LogAnalysis.Request request, long intervalMs, String formula) {
        LogComparison.validateSources(a, b);
        return GreptimeLogComparison.read(greptimeSqlQueryExecutor, a.scope().window(), request, intervalMs,
                comparisonWhere(a), comparisonWhere(b), formula);
    }

    @Override
    public LogComparison.Result logComparison(LogComparison.Source a, LogComparison.Source b,
                                              LogAnalysis.Request request, long intervalMs, String formula, Long timeShiftMs) {
        if (timeShiftMs == null) { return logComparison(a, b, request, intervalMs, formula); }
        LogComparison.validateShiftedSources(a, b, timeShiftMs);
        return GreptimeLogComparison.read(greptimeSqlQueryExecutor, a.scope().window(), request, intervalMs,
                comparisonWhere(a), comparisonWhere(b), formula, timeShiftMs);
    }

    @Override
    public LogQuerySet.Result logQuerySet(LogFacets.Window window, List<LogQuerySet.Population> sources,
                                          List<LogQuerySet.Formula> formulas, String view, long intervalMs) {
        return GreptimeLogQuerySet.read(greptimeSqlQueryExecutor, window, sources, formulas, view, intervalMs,
                sources.stream().map(population -> comparisonWhere(population.source())).toList());
    }

    @Override
    public LogTransactions.Result logTransactions(LogTransactions.Query query) {
        try {
            String sql = GreptimeLogTransactions.sql(query, facetWhere(query.population()), comparisonWhere(query.seed()), LOG_TABLE_NAME);
            return GreptimeLogTransactions.map(greptimeSqlQueryExecutor.executeStrict(sql), query);
        } catch (RuntimeException failure) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    @Override
    public LogTransactions.DetailResult logTransactionDetail(LogTransactions.Query query, LogTransactions.Detail detail) {
        var p = query.population();
        var localScope = new LogFacets.Scope(p.workspaceId(), p.start(), p.end(), p.traceId(), p.spanId(), null, null,
                detail.literal(), p.serviceName(), p.serviceNamespace(), p.environment(), p.resourceFilters(), p.attributeFilters(),
                p.excludedServiceNames(), p.requireServiceName(), null);
        var local = new LogComparison.Source(localScope, detail.expression(), null);
        try {
            String sql = GreptimeLogTransactions.detailSql(query, detail, facetWhere(p), comparisonWhere(query.seed()), comparisonWhere(local), LOG_TABLE_NAME);
            return GreptimeLogTransactions.mapDetail(greptimeSqlQueryExecutor.executeStrict(sql), query, detail, this::mapRowsToLogEntries);
        } catch (RuntimeException failure) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    @Override
    public List<LogEntry> querySortedLogs(LogComparison.Source source, int offset, int limit,
                                         org.apache.hertzbeat.common.observability.dto.log.LogSort sort) {
        String suffix = GreptimeLogSort.suffix(sort, offset, limit);
        return mapRowsToLogEntries(greptimeSqlQueryExecutor.executeStrict("SELECT " + NATIVE_LOG_SELECT_COLUMNS
                + ", " + GreptimeLogSort.projection(sort) + " FROM " + LOG_TABLE_NAME + comparisonWhere(source) + suffix));
    }

    @Override
    public long countSortedLogs(LogComparison.Source source) {
        var scope = source.scope();
        return countLogsByMultipleConditions(scope.start(), scope.end(), scope.traceId(), scope.spanId(), scope.severityNumber(),
                scope.severityText(), null, scope.excludedServiceNames(), scope.requireServiceName(), scope.workspaceId(),
                scope.serviceName(), scope.serviceNamespace(), scope.environment(), scope.resourceFilters(),
                scope.attributeFilters(), scope.severityCategory(), comparisonWhere(source));
    }

    private String comparisonWhere(LogComparison.Source source) {
        return searchedWhere(source.scope(), source.expression())
                + (source.selection() == null ? "" : " AND " + GreptimeLogGroupProjection.selection(source.selection()));
    }

    @Override
    public LogAnalysis.Result logAnalysis(LogSearchQuery query, LogAnalysis.Request request, long intervalMs) {
        return GreptimeLogAnalysis.read(greptimeSqlQueryExecutor, query.scope().window(), request, intervalMs, structuredWhere(query));
    }

    @Override
    public LogAnalysis.Result logAnalysis(LogFacets.Scope scope,
            LogSearchExpression expression,
            LogAnalysis.Request request, long intervalMs) {
        return GreptimeLogAnalysis.read(greptimeSqlQueryExecutor, scope.window(), request, intervalMs, searchedWhere(scope, expression));
    }

    private String searchedWhere(LogFacets.Scope scope, LogSearchExpression expression) {
        String where = facetWhere(scope);
        return expression == null ? where : where + " AND " + GreptimeStructuredLogPredicate.compile(expression, LOG_TABLE_NAME + where);
    }

    private String facetWhere(LogFacets.Scope scope) {
        StringBuilder sql = new StringBuilder();
        boolean complex = java.util.stream.Stream.concat(scope.resourceFilters().values().stream(),
                scope.attributeFilters().values().stream()).anyMatch(GreptimeLogFilterPredicate::complex);
        buildWhereConditions(sql, scope.start(), scope.end(), scope.traceId(), scope.spanId(),
                scope.severityNumber(), scope.severityText(), scope.search(), scope.excludedServiceNames(),
                scope.requireServiceName(), scope.workspaceId(), scope.serviceName(), scope.serviceNamespace(),
                scope.environment(), complex ? Map.of() : scope.resourceFilters(),
                complex ? Map.of() : scope.attributeFilters(), scope.severityCategory());
        if (complex) {
            scope.resourceFilters().forEach((key, value) -> sql.append(" AND ")
                    .append(GreptimeLogFilterPredicate.condition("resource_attributes", key, value)));
            scope.attributeFilters().forEach((key, value) -> sql.append(" AND ")
                    .append(GreptimeLogFilterPredicate.condition("log_attributes", key, value)));
        }
        if (scope.numericRange() != null) {
            var range = scope.numericRange();
            // Pinned Float64 ordering distinguishes signed zero; inclusive numeric bounds must admit both signs.
            sql.append(" AND (").append(GreptimeLogMeasurement.numericSample(range.field()))
                    .append(" BETWEEN ").append(range.min() == 0 ? -0.0 : range.min())
                    .append(" AND ").append(range.max() == 0 ? 0.0 : range.max()).append(")");
        }
        return sql.toString();
    }

    private static final String HTTP_ROUTE = "http.route";
    static final String NATIVE_LOG_SELECT_COLUMNS = "timestamp, observed_timestamp, event_name, trace_id, span_id, trace_flags, severity_number, "
            + "scope_name, scope_version, json_to_string(scope_attributes) AS scope_attributes, resource_schema_url, scope_schema_url, "
            + "severity_text, body, json_to_string(log_attributes) AS log_attributes, "
            + "json_to_string(resource_attributes) AS resource_attributes, hertzbeat_event_id, log_record_uid, "
            + "hertzbeat_ingest_id, hertzbeat_entity_id, hertzbeat_workspace_id, service_name";
    private static final String LABEL_KEY_START_TIME = "start";
    private static final String LABEL_KEY_END_TIME = "end";
    private static final int LOG_BATCH_SIZE = 500;
    private static final Pattern DAY_PATTERN = Pattern.compile("^(\\d+)[dD]$");
    private static final Map<Long, String> LOG_TREND_INTERVAL_LITERALS = Map.of(
            60_000L, "1 minute",
            300_000L, "5 minutes",
            900_000L, "15 minutes",
            1_800_000L, "30 minutes",
            3_600_000L, "1 hour",
            21_600_000L, "6 hours",
            86_400_000L, "1 day");
    private static final MetricQueryResolutionPlanner METRIC_QUERY_RESOLUTION_PLANNER =
            MetricQueryResolutionPlanner.defaults();

    private GreptimeDB greptimeDb;

    private final GreptimeMetricSchemaCache metricSchemaCache = new GreptimeMetricSchemaCache();

    private final GreptimeProperties greptimeProperties;

    private final RestTemplate restTemplate;

    private final GreptimeSqlQueryExecutor greptimeSqlQueryExecutor;
    private final GreptimeOtlpSignalStorage otlpStorage;
    private final GreptimeQueryGuard queryGuard;
    private final GreptimeServerAvailabilityProbe serverAvailabilityProbe;
    private final NativeMetricSystemContextResolver nativeMetricSystemContextResolver;

    public GreptimeDbDataStorage(
            GreptimeProperties greptimeProperties,
            @Qualifier(WarehouseConstants.GREPTIME_QUERY_REST_TEMPLATE) RestTemplate restTemplate,
            GreptimeSqlQueryExecutor greptimeSqlQueryExecutor,
            GreptimeQueryGuard queryGuard) {
        this(greptimeProperties, restTemplate, greptimeSqlQueryExecutor, queryGuard,
                createServerAvailabilityProbe(greptimeProperties), (metricsData, intrinsic) -> intrinsic);
    }

    public GreptimeDbDataStorage(GreptimeProperties properties, RestTemplate restTemplate,
                                 GreptimeSqlQueryExecutor executor, GreptimeQueryGuard guard,
                                 ObjectProvider<NativeMetricSystemContextResolver> contextResolver) {
        this(properties, restTemplate, executor, guard, contextResolver, new GreptimeOtlpSignalStorage(properties, restTemplate));
    }

    @Autowired
    public GreptimeDbDataStorage(
            GreptimeProperties greptimeProperties,
            @Qualifier(WarehouseConstants.GREPTIME_QUERY_REST_TEMPLATE) RestTemplate restTemplate,
            GreptimeSqlQueryExecutor greptimeSqlQueryExecutor,
            GreptimeQueryGuard queryGuard,
            ObjectProvider<NativeMetricSystemContextResolver> nativeMetricSystemContextResolverProvider,
            GreptimeOtlpSignalStorage otlpStorage) {
        this(greptimeProperties, restTemplate, greptimeSqlQueryExecutor, queryGuard,
                createServerAvailabilityProbe(greptimeProperties),
                nativeMetricSystemContextResolverProvider.getIfAvailable(() -> (metricsData, intrinsic) -> intrinsic), otlpStorage);
    }

    GreptimeDbDataStorage(GreptimeProperties greptimeProperties, RestTemplate restTemplate,
                          GreptimeSqlQueryExecutor greptimeSqlQueryExecutor,
                          GreptimeQueryGuard queryGuard,
                          GreptimeServerAvailabilityProbe serverAvailabilityProbe) {
        this(greptimeProperties, restTemplate, greptimeSqlQueryExecutor, queryGuard, serverAvailabilityProbe,
                (metricsData, intrinsic) -> intrinsic);
    }

    GreptimeDbDataStorage(GreptimeProperties greptimeProperties, RestTemplate restTemplate,
                          GreptimeSqlQueryExecutor greptimeSqlQueryExecutor,
                          GreptimeQueryGuard queryGuard,
                          GreptimeServerAvailabilityProbe serverAvailabilityProbe,
                          NativeMetricSystemContextResolver nativeMetricSystemContextResolver) {
        this(greptimeProperties, restTemplate, greptimeSqlQueryExecutor, queryGuard, serverAvailabilityProbe,
                nativeMetricSystemContextResolver, new GreptimeOtlpSignalStorage(greptimeProperties, restTemplate));
    }

    private GreptimeDbDataStorage(GreptimeProperties greptimeProperties, RestTemplate restTemplate,
                          GreptimeSqlQueryExecutor greptimeSqlQueryExecutor, GreptimeQueryGuard queryGuard,
                          GreptimeServerAvailabilityProbe serverAvailabilityProbe,
                          NativeMetricSystemContextResolver nativeMetricSystemContextResolver, GreptimeOtlpSignalStorage otlpStorage) {
        this.otlpStorage = otlpStorage;
        if (greptimeProperties == null) {
            log.error("init error, please config Warehouse GreptimeDB props in application.yml");
            throw new IllegalArgumentException("please config Warehouse GreptimeDB props");
        }
        this.restTemplate = restTemplate;
        this.greptimeProperties = greptimeProperties;
        this.greptimeSqlQueryExecutor = greptimeSqlQueryExecutor;
        this.queryGuard = Objects.requireNonNull(queryGuard);
        this.serverAvailabilityProbe = Objects.requireNonNull(serverAvailabilityProbe);
        this.nativeMetricSystemContextResolver = Objects.requireNonNull(nativeMetricSystemContextResolver);
        serverAvailable = initGreptimeDbClient(greptimeProperties);
        if (serverAvailable) {
            applyDatabaseTtlIfConfigured(greptimeProperties);
        }
    }

    private static GreptimeServerAvailabilityProbe createServerAvailabilityProbe(GreptimeProperties properties) {
        return properties == null ? null : new GreptimeServerAvailabilityProbe(properties.httpEndpoint());
    }

    @Override
    public ServerAvailability getServerAvailability() {
        if (!serverAvailable) {
            return ServerAvailability.UNAVAILABLE;
        }
        return serverAvailabilityProbe.current();
    }

    @Override
    public boolean supportsLogQuery() {
        return true;
    }

    private boolean initGreptimeDbClient(GreptimeProperties greptimeProperties) {
        String endpoints = greptimeProperties.grpcEndpoints();
        try {
            GreptimeOptions opts = GreptimeOptions.newBuilder(endpoints.split(","), greptimeProperties.database())
                    .writeMaxRetries(3)
                    .authInfo(new AuthInfo(greptimeProperties.username(), greptimeProperties.password()))
                    .routeTableRefreshPeriodSeconds(30)
                    .build();
            this.greptimeDb = GreptimeDB.create(opts);
        } catch (Throwable t) {
            log.error("[warehouse greptime] Fail to start GreptimeDB client", t);
            return false;
        }

        return true;
    }

    private void applyDatabaseTtlIfConfigured(GreptimeProperties properties) {
        String expireTime = normalizeExpireTime(properties.expireTime());
        if (expireTime == null) {
            return;
        }
        String database = properties.database();
        if (!StringUtils.hasText(database)) {
            log.warn("[warehouse greptime] skip ttl init because database is blank.");
            return;
        }
        String sql = "ALTER DATABASE " + database.trim() + " SET 'ttl'='" + expireTime + "'";
        try {
            greptimeSqlQueryExecutor.execute(sql);
            log.info("[warehouse greptime] applied database ttl {} for {}.", expireTime, database.trim());
        } catch (Exception ex) {
            log.warn("[warehouse greptime] failed to apply database ttl {} for {}: {}",
                    expireTime, database.trim(), ex.getMessage());
        }
    }

    private String normalizeExpireTime(String expireTime) {
        if (!StringUtils.hasText(expireTime)) {
            return null;
        }
        String normalized = expireTime.trim();
        if (NumberUtils.isParsable(normalized) || DAY_PATTERN.matcher(normalized).matches()) {
            return normalized;
        }
        try {
            TemporalAmount ignored = TimePeriodUtil.parseTokenTime(normalized);
            return normalized;
        } catch (Exception ex) {
            log.warn("[warehouse greptime] invalid expire-time {}, skip ttl init.", normalized);
            return null;
        }
    }

    @Override
    public void saveData(CollectRep.MetricsData metricsData) {
        if (!isServerAvailable() || metricsData.getCode() != CollectRep.Code.SUCCESS) {
            return;
        }
        if (metricsData.rowCount() == 0) {
            log.info("[warehouse greptime] metrics data {} {} is empty, ignore.",
                    metricsData.getId(), metricsData.getMetrics());
            return;
        }
        String app = metricsData.getApp();
        String tableName = getTableName(app, metricsData.getMetrics());
        List<CollectRep.Field> fields = metricsData.getFields();
        GreptimeMetricSchemaCache.ResolvedSchema resolvedSchema = metricSchemaCache.resolve(tableName, fields);
        Table table = Table.from(resolvedSchema.schema());
        if (resolvedSchema.schemaChanged() && !resolvedSchema.rejectedNames().isEmpty()) {
            log.warn("[warehouse greptime] ignored Collector fields that collide with system dimensions: {}",
                    resolvedSchema.rejectedNames());
        }
        long collectionTime = metricsData.getTime();
        long timestamp = collectionTime > 0 ? collectionTime : System.currentTimeMillis();
        Object[] systemTagValues = resolveNativeMetricSystemContext(metricsData).tagValues();
        int fieldOffset = systemTagValues.length + 1;
        RowWrapper rowWrapper = metricsData.readRow();
        while (rowWrapper.hasNextRow()) {
            rowWrapper = rowWrapper.nextRow();
            Object[] values = new Object[fieldOffset + resolvedSchema.sourceIndexes().size()];
            System.arraycopy(systemTagValues, 0, values, 0, systemTagValues.length);
            values[systemTagValues.length] = timestamp;
            int sourceIndex = 0;
            int acceptedIndex = 0;
            while (rowWrapper.hasNextCell()) {
                ArrowCell cell = rowWrapper.nextCell();
                if (acceptedIndex < resolvedSchema.sourceIndexes().size()
                        && resolvedSchema.sourceIndexes().get(acceptedIndex) == sourceIndex) {
                    values[fieldOffset + acceptedIndex] = metricCellValue(cell);
                    acceptedIndex++;
                }
                sourceIndex++;
            }

            table.addRow(values);
        }

        CompletableFuture<Result<WriteOk, Err>> writeFuture = greptimeDb.write(table);
        try {
            Result<WriteOk, Err> result = writeFuture.get(10, TimeUnit.SECONDS);
            if (result.isOk()) {
                log.debug("[warehouse greptime]-Write successful");
            } else {
                log.warn("[warehouse greptime]--Write failed: {}", result.getErr());
            }
        } catch (Throwable throwable) {
            log.error("[warehouse greptime]--Error occurred: {}", throwable.getMessage());
        }
    }

    private NativeMetricSystemContext resolveNativeMetricSystemContext(CollectRep.MetricsData metricsData) {
        NativeMetricSystemContext intrinsic = NativeMetricSystemContext.from(metricsData);
        try {
            NativeMetricSystemContext resolved = nativeMetricSystemContextResolver.resolve(metricsData, intrinsic);
            return resolved == null ? intrinsic : resolved;
        } catch (RuntimeException exception) {
            log.warn("[warehouse greptime] native metric entity authority unavailable for monitor {}: {}",
                    metricsData.getId(), exception.getClass().getSimpleName());
            return intrinsic;
        }
    }

    private Object metricCellValue(ArrowCell cell) {
        if (CommonConstants.NULL_VALUE.equals(cell.getValue())) {
            return null;
        }
        Boolean label = cell.getMetadataAsBoolean(MetricDataConstants.LABEL);
        Byte type = cell.getMetadataAsByte(MetricDataConstants.TYPE);
        if (Boolean.TRUE.equals(label) || type != null && type == CommonConstants.TYPE_STRING) {
            return cell.getValue();
        }
        if (type != null && type == CommonConstants.TYPE_NUMBER) {
            return Double.parseDouble(cell.getValue());
        }
        return null;
    }

    @Override
    public boolean supportsCollectionExecutionEvents() {
        return true;
    }

    @Override
    public boolean saveCollectionExecutionEvents(List<CollectionExecutionEvent> events) {
        if (!isServerAvailable() || events == null || events.isEmpty()) {
            return false;
        }
        try {
            Table table = Table.from(COLLECTION_EVENT_SCHEMA);
            for (CollectionExecutionEvent event : events) {
                table.addRow(collectionExecutionEventValues(event));
            }
            Result<WriteOk, Err> result = greptimeDb.write(table).get(10, TimeUnit.SECONDS);
            if (result.isOk()) {
                log.debug("[warehouse greptime-collection-event] Batch write {} events successful", events.size());
                return true;
            } else {
                log.warn("[warehouse greptime-collection-event] Batch write failed: {}", result.getErr());
            }
        } catch (Exception exception) {
            log.error("[warehouse greptime-collection-event] Error saving event batch", exception);
        }
        return false;
    }

    private static Object[] collectionExecutionEventValues(CollectionExecutionEvent event) {
        CollectionExecutionEvent.RuntimeContext runtime = event.runtime();
        CollectionExecutionEvent.Observation observation = event.observation();
        return new Object[] {
                String.valueOf(event.entity().monitorId()),
                event.entity().entityId() == null ? "" : String.valueOf(event.entity().entityId()),
                event.entity().app(),
                observation.metricSet(),
                observation.outcome().name(),
                observation.failureClass().name(),
                observation.phase().name(),
                runtime == null ? "" : runtime.collectorId(),
                observation.observedAt(),
                observation.durationMillis(),
                runtime == null ? "" : runtime.target(),
                observation.fieldCount(),
                observation.rowCount()
        };
    }

    @Override
    public Map<String, List<Value>> getHistoryMetricData(String instance, String app, String metrics, String metric,
                                                         String history) {
        return getHistoryMetricData(instance, app, metrics, metric, history, null, null, null);
    }

    @Override
    public Map<String, List<Value>> getHistoryMetricData(String instance, String app, String metrics, String metric,
                                                         String history, Long start, Long end, String step) {
        Map<String, Long> timeRange = getTimeRange(history, start, end);
        Long startTime = timeRange.get(LABEL_KEY_START_TIME);
        Long endTime = timeRange.get(LABEL_KEY_END_TIME);

        String queryStep = METRIC_QUERY_RESOLUTION_PLANNER.resolveStep(startTime, endTime, step);

        return getHistoryData(startTime, endTime, queryStep, instance, app, metrics, metric);
    }

    private String getTableName(String app, String metrics) {
        return app + "_" + metrics;
    }

    @Override
    public Map<String, List<Value>> getHistoryIntervalMetricData(String instance, String app, String metrics,
                                                                 String metric, String history) {
        return getHistoryIntervalMetricData(instance, app, metrics, metric, history, null, null, null);
    }

    @Override
    public Map<String, List<Value>> getHistoryIntervalMetricData(String instance, String app, String metrics,
                                                                 String metric, String history, Long start, Long end,
                                                                 String step) {
        Map<String, Long> timeRange = getTimeRange(history, start, end);
        Long startTime = timeRange.get(LABEL_KEY_START_TIME);
        Long endTime = timeRange.get(LABEL_KEY_END_TIME);

        String queryStep = METRIC_QUERY_RESOLUTION_PLANNER.resolveStep(startTime, endTime, step);

        Map<String, List<Value>> instanceValuesMap = getHistoryData(startTime, endTime, queryStep, instance, app,
                metrics, metric);

        if (instanceValuesMap.isEmpty()) {
            return Collections.emptyMap();
        }
        // Queries below this point may yield inconsistent results due to exceeding the valid data range.
        // Therefore, we restrict the valid range by obtaining the post-query timeframe.
        // Since Greptime's end excludes the specified time, add one query step.
        List<Value> values = instanceValuesMap.get(instanceValuesMap.keySet().iterator().next());
        // Keep explicitly requested query windows stable across the base, max, min, and avg requests.
        boolean hasAbsoluteWindow = start != null && end != null && start > 0 && end > 0 && start < end;
        long effectiveStart = hasAbsoluteWindow ? startTime : values.get(0).getTime() / 1000;
        long effectiveEnd = hasAbsoluteWindow
                ? endTime
                : values.get(values.size() - 1).getTime() / 1000 + parseStepSeconds(queryStep);

        String name = getTableName(app, metrics);
        String timeSeriesSelector = name + "{" + LABEL_KEY_INSTANCE + "=\"" + instance + "\"";
        if (!CommonConstants.PROMETHEUS.equals(app)) {
            timeSeriesSelector = timeSeriesSelector + "," + LABEL_KEY_FIELD + "=\"" + metric + "\"";
        }
        timeSeriesSelector = timeSeriesSelector + "}";

        Map<String, List<Value>> intervalValuesMap = new HashMap<>(instanceValuesMap.size());
        try {
            // max
            String finalTimeSeriesSelector = timeSeriesSelector;
            URI uri = getUri(effectiveStart, effectiveEnd, queryStep,
                    uriComponents -> "max_over_time(" + finalTimeSeriesSelector + "[" + queryStep + "])");
            requestIntervalMetricAndPutValue(uri, intervalValuesMap, Value::setMax);
            // min
            uri = getUri(effectiveStart, effectiveEnd, queryStep,
                    uriComponents -> "min_over_time(" + finalTimeSeriesSelector + "[" + queryStep + "])");
            requestIntervalMetricAndPutValue(uri, intervalValuesMap, Value::setMin);
            // avg
            uri = getUri(effectiveStart, effectiveEnd, queryStep,
                    uriComponents -> "avg_over_time(" + finalTimeSeriesSelector + "[" + queryStep + "])");
            requestIntervalMetricAndPutValue(uri, intervalValuesMap, Value::setMean);
        } catch (Exception e) {
            log.error("query interval metrics data from greptime error. {}", e.getMessage(), e);
        }

        return intervalValuesMap;
    }

    /**
     * Get time range
     *
     * @param history history range
     * @return time range
     */
    private Map<String, Long> getTimeRange(String history) {
        // Build start and end times
        Instant now = Instant.now();
        long start;
        try {
            if (NumberUtils.isParsable(history)) {
                start = NumberUtils.toLong(history);
                start = (ZonedDateTime.now().toEpochSecond() - start);
            } else {
                TemporalAmount temporalAmount = TimePeriodUtil.parseTokenTime(history);
                assert temporalAmount != null;
                Instant dateTime = now.minus(temporalAmount);
                start = dateTime.getEpochSecond();
            }
        } catch (Exception e) {
            log.error("history time error: {}. use default: 6h", e.getMessage());
            start = now.minus(6, ChronoUnit.HOURS).getEpochSecond();
        }
        long end = now.getEpochSecond();
        return Map.of("start", start, "end", end);
    }

    private Map<String, Long> getTimeRange(String history, Long start, Long end) {
        if (start != null && end != null && start > 0 && end > 0 && start < end) {
            return Map.of(LABEL_KEY_START_TIME, start / 1000, LABEL_KEY_END_TIME, end / 1000);
        }
        return getTimeRange(history);
    }

    private long parseStepSeconds(String step) {
        if (!StringUtils.hasText(step)) {
            return Duration.ofMinutes(1).getSeconds();
        }
        try {
            String normalized = step.trim().toLowerCase(Locale.ROOT);
            if (normalized.endsWith("ms")) {
                long value = Long.parseLong(normalized.substring(0, normalized.length() - 2));
                return Math.max(1L, value / 1000L);
            }
            long value = Long.parseLong(normalized.substring(0, normalized.length() - 1));
            String unit = normalized.substring(normalized.length() - 1);
            return switch (unit) {
                case "s" -> value;
                case "m" -> Duration.ofMinutes(value).getSeconds();
                case "h" -> Duration.ofHours(value).getSeconds();
                case "d" -> Duration.ofDays(value).getSeconds();
                default -> Duration.ofMinutes(1).getSeconds();
            };
        } catch (Exception e) {
            return Duration.ofMinutes(1).getSeconds();
        }
    }

    /**
     * Get history metric data
     *
     * @param start     start time
     * @param end       end time
     * @param step      step
     * @param instance  monitor instance
     * @param app       monitor type
     * @param metrics   metrics
     * @param metric    metric
     * @return history metric data
     */
    private Map<String, List<Value>> getHistoryData(long start, long end, String step, String instance, String app, String metrics, String metric) {
        String name = getTableName(app, metrics);
        String timeSeriesSelector = LABEL_KEY_NAME + "=\"" + name + "\""
                + "," + LABEL_KEY_INSTANCE + "=\"" + instance + "\"";
        if (!CommonConstants.PROMETHEUS.equals(app)) {
            timeSeriesSelector = timeSeriesSelector + "," + LABEL_KEY_FIELD + "=\"" + metric + "\"";
        }

        Map<String, List<Value>> instanceValuesMap = new HashMap<>(8);
        try {
            HttpEntity<Void> httpEntity = getHttpEntity();

            String finalTimeSeriesSelector = timeSeriesSelector;
            URI uri = getUri(start, end, step, uriComponents -> {
                MultiValueMap<String, String> queryParams = uriComponents.getQueryParams();
                if (!queryParams.isEmpty()) {
                    return "{" + finalTimeSeriesSelector + "}";
                }
                return null;
            });

            ResponseEntity<PromQlQueryContent> responseEntity = null;
            if (uri != null) {
                responseEntity = queryGuard.execute(() -> restTemplate.exchange(uri,
                        HttpMethod.GET, httpEntity, PromQlQueryContent.class));
            }
            if (responseEntity != null && responseEntity.getStatusCode().is2xxSuccessful()) {
                log.debug("query metrics data from greptime success. {}", uri);
                if (responseEntity.getBody() != null && responseEntity.getBody().getData() != null
                        && responseEntity.getBody().getData().getResult() != null) {
                    List<PromQlQueryContent.ContentData.Content> contents = responseEntity.getBody().getData().getResult();
                    for (PromQlQueryContent.ContentData.Content content : contents) {
                        Map<String, String> labels = content.getMetric();
                        labels.remove(LABEL_KEY_NAME);
                        labels.remove(LABEL_KEY_INSTANCE);
                        String labelStr = JsonUtil.toJson(labels);
                        if (content.getValues() != null && !content.getValues().isEmpty()) {
                            List<Value> valueList = instanceValuesMap.computeIfAbsent(labelStr, k -> new LinkedList<>());
                            for (Object[] valueArr : content.getValues()) {
                                long timestamp = ((Double) valueArr[0]).longValue();
                                String value = new BigDecimal(String.valueOf(valueArr[1])).setScale(4, RoundingMode.HALF_UP).stripTrailingZeros().toPlainString();
                                valueList.add(new Value(value, timestamp * 1000));
                            }
                        }
                    }
                }
            } else {
                log.error("query metrics data from greptime failed. {}", responseEntity);
            }
        } catch (Exception e) {
            log.error("query metrics data from greptime error. {}", e.getMessage(), e);
        }
        return instanceValuesMap;
    }

    /**
     * Get HTTP instance
     *
     * @return HTTP instance
     */
    private HttpEntity<Void> getHttpEntity() {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setAccept(List.of(MediaType.APPLICATION_JSON));
        if (StringUtils.hasText(greptimeProperties.username())
                && StringUtils.hasText(greptimeProperties.password())) {
            String authStr = greptimeProperties.username() + ":" + greptimeProperties.password();
            String encodedAuth = Base64Util.encode(authStr);
            headers.add(HttpHeaders.AUTHORIZATION, BASIC + " " + encodedAuth);
        }
        return new HttpEntity<>(headers);
    }

    /**
     * Get Request URI
     *
     * @param start         start time
     * @param end           end time
     * @param step          interval
     * @param queryFunction request parameters
     * @return URI
     */
    private URI getUri(long start, long end, String step, Function<UriComponents, String> queryFunction) {
        UriComponentsBuilder uriComponentsBuilder = UriComponentsBuilder.fromUriString(greptimeProperties.httpEndpoint() + QUERY_RANGE_PATH)
                .queryParam("start", start)
                .queryParam("end", end)
                .queryParam("step", step)
                .queryParam("db", TelemetrySourceContext.database(greptimeProperties.database()));
        UriComponents cloneUriComponents = uriComponentsBuilder.cloneBuilder().build(true);
        String queryValue = queryFunction.apply(cloneUriComponents);
        if (!StringUtils.hasText(queryValue)) {
            return null;
        }
        UriComponents uriComponents = uriComponentsBuilder
                .queryParam(
                        URLEncoder.encode("query", StandardCharsets.UTF_8),
                        URLEncoder.encode(queryValue, StandardCharsets.UTF_8)
                ).build(true);
        return uriComponents.toUri();
    }

    /**
     * Request greptime and assign a value
     *
     * @param uri               request URI
     * @param instanceValuesMap metrics data
     * @param valueConsumer     consumer used for assigning values
     */
    private void requestIntervalMetricAndPutValue(URI uri, Map<String, List<Value>> instanceValuesMap, BiConsumer<Value, String> valueConsumer) {
        if (uri == null) {
            return;
        }
        HttpEntity<Void> httpEntity = getHttpEntity();
        ResponseEntity<PromQlQueryContent> responseEntity = queryGuard.execute(() -> restTemplate.exchange(uri,
                HttpMethod.GET, httpEntity, PromQlQueryContent.class));
        if (!responseEntity.getStatusCode().is2xxSuccessful()) {
            log.error("query interval metrics data from greptime failed. {}", responseEntity);
            return;
        }
        log.debug("query interval metrics data from greptime success. {}", uri);
        PromQlQueryContent body = responseEntity.getBody();
        if (body == null || body.getData() == null || body.getData().getResult() == null) {
            return;
        }
        List<PromQlQueryContent.ContentData.Content> contents = body.getData().getResult();
        for (PromQlQueryContent.ContentData.Content content : contents) {
            Map<String, String> labels = content.getMetric();
            labels.remove(LABEL_KEY_NAME);
            labels.remove(LABEL_KEY_INSTANCE);
            String labelStr = JsonUtil.toJson(labels);
            if (content.getValues() == null || content.getValues().isEmpty()) {
                continue;
            }
            List<Value> valueList = instanceValuesMap.computeIfAbsent(labelStr, k -> new LinkedList<>());
            Map<Long, Value> valuesByTime = valueList.stream()
                    .collect(Collectors.toMap(Value::getTime, Function.identity(), (first, ignored) -> first));
            for (Object[] valueArr : content.getValues()) {
                long timestamp = ((Double) valueArr[0]).longValue() * 1000;
                Value value = valuesByTime.computeIfAbsent(timestamp, key -> new Value(null, key));
                String intervalValue = new BigDecimal(String.valueOf(valueArr[1]))
                        .setScale(4, RoundingMode.HALF_UP).stripTrailingZeros().toPlainString();
                valueConsumer.accept(value, intervalValue);
            }
            valueList.clear();
            valueList.addAll(valuesByTime.values().stream()
                    .sorted((left, right) -> Long.compare(left.getTime(), right.getTime()))
                    .toList());
        }
    }

    @Override
    public void destroy() {
        if (this.greptimeDb != null) {
            try {
                this.greptimeDb.shutdownGracefully();
            } catch (Throwable t) {
                log.warn("[warehouse greptime] Fail to shutdown GreptimeDB client gracefully", t);
            }
            this.greptimeDb = null;
        }
    }

    @Override
    public void saveLogData(LogEntry logEntry) {
        saveLogDataBatch(List.of(logEntry));
    }

    @Override
    public List<LogEntry> queryLogsByMultipleConditions(Long startTime, Long endTime, String traceId,
                                                        String spanId, Integer severityNumber,
                                                        String severityText, String searchContent) {
        return queryLogsByMultipleConditions(startTime, endTime, traceId, spanId, severityNumber,
                severityText, searchContent, Collections.emptySet(), false);
    }

    @Override
    public List<LogEntry> queryLogsByMultipleConditions(Long startTime, Long endTime, String traceId,
                                                        String spanId, Integer severityNumber,
                                                        String severityText, String searchContent,
                                                        Set<String> excludedServiceNames,
                                                        boolean requireServiceName) {
        return queryLogsByMultipleConditions(startTime, endTime, traceId, spanId, severityNumber,
                severityText, searchContent, excludedServiceNames, requireServiceName, null, null, null, null);
    }

    @Override
    public List<LogEntry> queryLogsByMultipleConditions(Long startTime, Long endTime, String traceId,
                                                        String spanId, Integer severityNumber,
                                                        String severityText, String searchContent,
                                                        Set<String> excludedServiceNames,
                                                        boolean requireServiceName,
                                                        String workspaceId,
                                                        String serviceName,
                                                        String serviceNamespace,
                                                        String environment) {
        return queryLogsByMultipleConditions(startTime, endTime, traceId, spanId, severityNumber,
                severityText, searchContent, excludedServiceNames, requireServiceName,
                workspaceId, serviceName, serviceNamespace, environment, Map.of(), Map.of());
    }

    @Override
    public List<LogEntry> queryLogsByMultipleConditions(Long startTime, Long endTime, String traceId,
                                                        String spanId, Integer severityNumber,
                                                        String severityText, String searchContent,
                                                        Set<String> excludedServiceNames,
                                                        boolean requireServiceName,
                                                        String workspaceId,
                                                        String serviceName,
                                                        String serviceNamespace,
                                                        String environment,
                                                        Map<String, String> resourceFilters,
                                                        Map<String, String> attributeFilters) {
        return queryLogsByMultipleConditions(startTime, endTime, traceId, spanId, severityNumber, severityText, searchContent, excludedServiceNames,
                requireServiceName, workspaceId, serviceName, serviceNamespace, environment,
                resourceFilters, attributeFilters, null);
    }

    @Override
    public List<LogEntry> queryLogsByMultipleConditions(Long startTime, Long endTime, String traceId,
                                                        String spanId, Integer severityNumber,
                                                        String severityText, String searchContent,
                                                        Set<String> excludedServiceNames,
                                                        boolean requireServiceName,
                                                        String workspaceId,
                                                        String serviceName,
                                                        String serviceNamespace,
                                                        String environment,
                                                        Map<String, String> resourceFilters,
                                                        Map<String, String> attributeFilters,
                                                        LogSeverityCategory severityCategory) {
        try {
            StringBuilder sql = new StringBuilder("SELECT ").append(NATIVE_LOG_SELECT_COLUMNS)
                    .append(" FROM ").append(LOG_TABLE_NAME);
            buildWhereConditions(sql, startTime, endTime, traceId, spanId, severityNumber, severityText,
                    searchContent, excludedServiceNames, requireServiceName, workspaceId,
                    serviceName, serviceNamespace, environment, resourceFilters, attributeFilters, severityCategory);
            sql.append(" ORDER BY timestamp DESC, log_record_uid DESC");

            List<Map<String, Object>> rows = StringUtils.hasText(workspaceId)
                    ? greptimeSqlQueryExecutor.executeStrict(sql.toString())
                    : greptimeSqlQueryExecutor.execute(sql.toString());
            return mapRowsToLogEntries(rows);
        } catch (Exception e) {
            if (StringUtils.hasText(workspaceId)) {
                throw new TelemetryStorageUnavailableException();
            }
            log.error("[warehouse greptime-log] queryLogsByMultipleConditions error: {}", e.getMessage(), e);
            return List.of();
        }
    }

    @Override
    public List<LogEntry> queryLogsByMultipleConditionsWithPagination(Long startTime, Long endTime, String traceId,
                                                                      String spanId, Integer severityNumber,
                                                                      String severityText, String searchContent,
                                                                      Integer offset, Integer limit) {
        return queryLogsByMultipleConditionsWithPagination(startTime, endTime, traceId, spanId, severityNumber,
                severityText, searchContent, offset, limit, Collections.emptySet(), false);
    }

    @Override
    public List<LogEntry> queryLogsByMultipleConditionsWithPagination(Long startTime, Long endTime, String traceId,
                                                                      String spanId, Integer severityNumber,
                                                                      String severityText, String searchContent,
                                                                      Integer offset, Integer limit,
                                                                      Set<String> excludedServiceNames,
                                                                      boolean requireServiceName) {
        return queryLogsByMultipleConditionsWithPagination(startTime, endTime, traceId, spanId, severityNumber,
                severityText, searchContent, offset, limit, excludedServiceNames, requireServiceName, null);
    }

    @Override
    public List<LogEntry> queryLogsByMultipleConditionsWithPagination(Long startTime, Long endTime, String traceId,
                                                                      String spanId, Integer severityNumber,
                                                                      String severityText, String searchContent,
                                                                      Integer offset, Integer limit,
                                                                      Set<String> excludedServiceNames,
                                                                      boolean requireServiceName,
                                                                      String workspaceId) {
        return queryLogsByMultipleConditionsWithPagination(startTime, endTime, traceId, spanId, severityNumber,
                severityText, searchContent, offset, limit, excludedServiceNames, requireServiceName,
                workspaceId, null, null, null);
    }

    @Override
    public List<LogEntry> queryLogsByMultipleConditionsWithPagination(Long startTime, Long endTime, String traceId,
                                                                      String spanId, Integer severityNumber,
                                                                      String severityText, String searchContent,
                                                                      Integer offset, Integer limit,
                                                                      Set<String> excludedServiceNames,
                                                                      boolean requireServiceName,
                                                                      String workspaceId,
                                                                      Map<String, String> resourceFilters,
                                                                      Map<String, String> attributeFilters) {
        return queryLogsByMultipleConditionsWithPagination(startTime, endTime, traceId, spanId, severityNumber,
                severityText, searchContent, offset, limit, excludedServiceNames, requireServiceName,
                workspaceId, null, null, null, resourceFilters, attributeFilters);
    }

    @Override
    public List<LogEntry> queryLogsByMultipleConditionsWithPagination(Long startTime, Long endTime, String traceId,
                                                                      String spanId, Integer severityNumber,
                                                                      String severityText, String searchContent,
                                                                      Integer offset, Integer limit,
                                                                      Set<String> excludedServiceNames,
                                                                      boolean requireServiceName,
                                                                      String workspaceId,
                                                                      String serviceName,
                                                                      String serviceNamespace,
                                                                      String environment) {
        return queryLogsByMultipleConditionsWithPagination(startTime, endTime, traceId, spanId, severityNumber,
                severityText, searchContent, offset, limit, excludedServiceNames, requireServiceName,
                workspaceId, serviceName, serviceNamespace, environment, Map.of(), Map.of());
    }

    @Override
    public List<LogEntry> queryLogsByMultipleConditionsWithPagination(Long startTime, Long endTime, String traceId,
                                                                      String spanId, Integer severityNumber,
                                                                      String severityText, String searchContent,
                                                                      Integer offset, Integer limit,
                                                                      Set<String> excludedServiceNames,
                                                                      boolean requireServiceName,
                                                                      String workspaceId,
                                                                      String serviceName,
                                                                      String serviceNamespace,
                                                                      String environment,
                                                                      Map<String, String> resourceFilters,
                                                                      Map<String, String> attributeFilters) {
        return queryLogsByMultipleConditionsWithPagination(startTime, endTime, traceId, spanId, severityNumber, severityText, searchContent, offset, limit,
                excludedServiceNames, requireServiceName, workspaceId, serviceName, serviceNamespace,
                environment, resourceFilters, attributeFilters, null);
    }

    @Override
    public List<LogEntry> queryLogsByMultipleConditionsWithPagination(Long startTime, Long endTime, String traceId,
                                                                      String spanId, Integer severityNumber,
                                                                      String severityText, String searchContent,
                                                                      Integer offset, Integer limit,
                                                                      Set<String> excludedServiceNames,
                                                                      boolean requireServiceName,
                                                                      String workspaceId,
                                                                      String serviceName,
                                                                      String serviceNamespace,
                                                                      String environment,
                                                                      Map<String, String> resourceFilters,
                                                                      Map<String, String> attributeFilters,
                                                                      LogSeverityCategory severityCategory) {
        return queryLogsByMultipleConditionsWithPagination(startTime, endTime, traceId, spanId, severityNumber,
                severityText, searchContent, offset, limit, excludedServiceNames, requireServiceName, workspaceId,
                serviceName, serviceNamespace, environment, resourceFilters, attributeFilters, severityCategory, "newest");
    }

    @Override
    public List<LogEntry> queryLogsByMultipleConditionsWithPagination(Long startTime, Long endTime, String traceId,
                                                                      String spanId, Integer severityNumber,
                                                                      String severityText, String searchContent,
                                                                      Integer offset, Integer limit,
                                                                      Set<String> excludedServiceNames,
                                                                      boolean requireServiceName,
                                                                      String workspaceId,
                                                                      String serviceName,
                                                                      String serviceNamespace,
                                                                      String environment,
                                                                      Map<String, String> resourceFilters,
                                                                      Map<String, String> attributeFilters,
                                                                      LogSeverityCategory severityCategory, String sort) {
        return queryLogsByMultipleConditionsWithPagination(startTime, endTime, traceId, spanId, severityNumber, severityText,
                searchContent, offset, limit, excludedServiceNames, requireServiceName, workspaceId, serviceName, serviceNamespace,
                environment, resourceFilters, attributeFilters, severityCategory, sort, null);
    }

    private List<LogEntry> queryLogsByMultipleConditionsWithPagination(Long startTime, Long endTime, String traceId,
                                                                      String spanId, Integer severityNumber,
                                                                      String severityText, String searchContent,
                                                                      Integer offset, Integer limit,
                                                                      Set<String> excludedServiceNames,
                                                                      boolean requireServiceName,
                                                                      String workspaceId,
                                                                      String serviceName,
                                                                      String serviceNamespace,
                                                                      String environment,
                                                                      Map<String, String> resourceFilters,
                                                                      Map<String, String> attributeFilters,
                                                                      LogSeverityCategory severityCategory, String sort, String structuredWhere) {
        if (!List.of("newest", "oldest").contains(sort)) {
            throw new IllegalArgumentException("Invalid log sort");
        }
        try {
            StringBuilder sql = new StringBuilder("SELECT ").append(NATIVE_LOG_SELECT_COLUMNS)
                    .append(" FROM ").append(LOG_TABLE_NAME);
            if (structuredWhere == null) {
                buildWhereConditions(sql, startTime, endTime, traceId, spanId, severityNumber, severityText,
                    searchContent, excludedServiceNames, requireServiceName, workspaceId,
                    serviceName, serviceNamespace, environment, resourceFilters, attributeFilters, severityCategory);
            } else {
                sql.append(structuredWhere);
            }
            String direction = "oldest".equals(sort) ? " ASC" : " DESC";
            sql.append(" ORDER BY timestamp").append(direction).append(", log_record_uid").append(direction)
                    .append(GreptimeNativeLogs.DELIVERY_TIES);

            // Add pagination
            if (limit != null && limit > 0) {
                sql.append(" LIMIT ").append(limit);
                if (offset != null && offset > 0) {
                    sql.append(" OFFSET ").append(offset);
                }
            }

            List<Map<String, Object>> rows = StringUtils.hasText(workspaceId)
                    ? greptimeSqlQueryExecutor.executeStrict(sql.toString())
                    : greptimeSqlQueryExecutor.execute(sql.toString());
            return mapRowsToLogEntries(rows);
        } catch (Exception e) {
            if (StringUtils.hasText(workspaceId)) {
                throw new TelemetryStorageUnavailableException();
            }
            log.error("[warehouse greptime-log] queryLogsByMultipleConditionsWithPagination error: {}", e.getMessage(), e);
            return List.of();
        }
    }

    @Override
    public long countLogsByMultipleConditions(Long startTime, Long endTime, String traceId,
                                             String spanId, Integer severityNumber,
                                             String severityText, String searchContent) {
        return countLogsByMultipleConditions(startTime, endTime, traceId, spanId, severityNumber,
                severityText, searchContent, Collections.emptySet(), false);
    }

    @Override
    public long countLogsByMultipleConditions(Long startTime, Long endTime, String traceId,
                                             String spanId, Integer severityNumber,
                                             String severityText, String searchContent,
                                             Set<String> excludedServiceNames,
                                             boolean requireServiceName) {
        return countLogsByMultipleConditions(startTime, endTime, traceId, spanId, severityNumber, severityText,
                searchContent, excludedServiceNames, requireServiceName, null);
    }

    @Override
    public long countLogsByMultipleConditions(Long startTime, Long endTime, String traceId,
                                             String spanId, Integer severityNumber,
                                             String severityText, String searchContent,
                                             Set<String> excludedServiceNames,
                                             boolean requireServiceName,
                                             String workspaceId) {
        return countLogsByMultipleConditions(startTime, endTime, traceId, spanId, severityNumber, severityText,
                searchContent, excludedServiceNames, requireServiceName, workspaceId, null, null, null);
    }

    @Override
    public long countLogsByMultipleConditions(Long startTime, Long endTime, String traceId,
                                             String spanId, Integer severityNumber,
                                             String severityText, String searchContent,
                                             Set<String> excludedServiceNames,
                                             boolean requireServiceName,
                                             String workspaceId,
                                             Map<String, String> resourceFilters,
                                             Map<String, String> attributeFilters) {
        return countLogsByMultipleConditions(startTime, endTime, traceId, spanId, severityNumber, severityText,
                searchContent, excludedServiceNames, requireServiceName, workspaceId,
                null, null, null, resourceFilters, attributeFilters);
    }

    @Override
    public long countLogsByMultipleConditions(Long startTime, Long endTime, String traceId,
                                             String spanId, Integer severityNumber,
                                             String severityText, String searchContent,
                                             Set<String> excludedServiceNames,
                                             boolean requireServiceName,
                                             String workspaceId,
                                             String serviceName,
                                             String serviceNamespace,
                                             String environment) {
        return countLogsByMultipleConditions(startTime, endTime, traceId, spanId, severityNumber,
                severityText, searchContent, excludedServiceNames, requireServiceName,
                workspaceId, serviceName, serviceNamespace, environment, Map.of(), Map.of());
    }

    @Override
    public long countLogsByMultipleConditions(Long startTime, Long endTime, String traceId,
                                             String spanId, Integer severityNumber,
                                             String severityText, String searchContent,
                                             Set<String> excludedServiceNames,
                                             boolean requireServiceName,
                                             String workspaceId,
                                             String serviceName,
                                             String serviceNamespace,
                                             String environment,
                                             Map<String, String> resourceFilters,
                                             Map<String, String> attributeFilters) {
        return countLogsByMultipleConditions(startTime, endTime, traceId, spanId, severityNumber, severityText, searchContent, excludedServiceNames,
                requireServiceName, workspaceId, serviceName, serviceNamespace, environment,
                resourceFilters, attributeFilters, null);
    }

    @Override
    public long countLogsByMultipleConditions(Long startTime, Long endTime, String traceId,
                                             String spanId, Integer severityNumber,
                                             String severityText, String searchContent,
                                             Set<String> excludedServiceNames,
                                             boolean requireServiceName,
                                             String workspaceId,
                                             String serviceName,
                                             String serviceNamespace,
                                             String environment,
                                             Map<String, String> resourceFilters,
                                             Map<String, String> attributeFilters,
                                             LogSeverityCategory severityCategory) {
        return countLogsByMultipleConditions(startTime, endTime, traceId, spanId, severityNumber, severityText, searchContent,
                excludedServiceNames, requireServiceName, workspaceId, serviceName, serviceNamespace, environment, resourceFilters,
                attributeFilters, severityCategory, null);
    }

    private long countLogsByMultipleConditions(Long startTime, Long endTime, String traceId,
                                             String spanId, Integer severityNumber,
                                             String severityText, String searchContent,
                                             Set<String> excludedServiceNames,
                                             boolean requireServiceName,
                                             String workspaceId,
                                             String serviceName,
                                             String serviceNamespace,
                                             String environment,
                                             Map<String, String> resourceFilters,
                                             Map<String, String> attributeFilters,
                                             LogSeverityCategory severityCategory, String structuredWhere) {
        try {
            StringBuilder sql = new StringBuilder("SELECT COUNT(*) as count FROM ").append(LOG_TABLE_NAME);
            if (structuredWhere == null) {
                buildWhereConditions(sql, startTime, endTime, traceId, spanId, severityNumber, severityText,
                    searchContent, excludedServiceNames, requireServiceName, workspaceId,
                    serviceName, serviceNamespace, environment, resourceFilters, attributeFilters, severityCategory);
            } else {
                sql.append(structuredWhere);
            }

            List<Map<String, Object>> rows = StringUtils.hasText(workspaceId)
                    ? greptimeSqlQueryExecutor.executeStrict(sql.toString())
                    : greptimeSqlQueryExecutor.execute(sql.toString());
            requireScopedAggregateRow(workspaceId, rows);
            if (StringUtils.hasText(workspaceId)) {
                Map<String, Object> row = rows.get(0);
                return requireConvertibleLong(row, "count", false);
            }
            if (rows != null && !rows.isEmpty()) {
                Object countObj = rows.get(0).get("count");
                if (countObj instanceof Number) {
                    return ((Number) countObj).longValue();
                }
            }
            return 0;
        } catch (Exception e) {
            if (StringUtils.hasText(workspaceId)) {
                throw new TelemetryStorageUnavailableException();
            }
            log.error("[warehouse greptime-log] countLogsByMultipleConditions error: {}", e.getMessage(), e);
            return 0;
        }
    }

    @Override
    public Map<String, Long> countLogsBySeverityBuckets(Long startTime, Long endTime, String traceId,
                                                        String spanId, Integer severityNumber,
                                                        String severityText, String searchContent,
                                                        Set<String> excludedServiceNames,
                                                        boolean requireServiceName) {
        return countLogsBySeverityBuckets(startTime, endTime, traceId, spanId, severityNumber, severityText,
                searchContent, excludedServiceNames, requireServiceName, null);
    }

    @Override
    public Map<String, Long> countLogsBySeverityBuckets(Long startTime, Long endTime, String traceId,
                                                        String spanId, Integer severityNumber,
                                                        String severityText, String searchContent,
                                                        Set<String> excludedServiceNames,
                                                        boolean requireServiceName,
                                                        String workspaceId) {
        return countLogsBySeverityBuckets(startTime, endTime, traceId, spanId, severityNumber, severityText,
                searchContent, excludedServiceNames, requireServiceName, workspaceId, null, null, null);
    }

    @Override
    public Map<String, Long> countLogsBySeverityBuckets(Long startTime, Long endTime, String traceId,
                                                        String spanId, Integer severityNumber,
                                                        String severityText, String searchContent,
                                                        Set<String> excludedServiceNames,
                                                        boolean requireServiceName,
                                                        String workspaceId,
                                                        String serviceName,
                                                        String serviceNamespace,
                                                        String environment) {
        return countLogsBySeverityBuckets(startTime, endTime, traceId, spanId, severityNumber,
                severityText, searchContent, excludedServiceNames, requireServiceName,
                workspaceId, serviceName, serviceNamespace, environment, Map.of(), Map.of());
    }

    @Override
    public Map<String, Long> countLogsBySeverityBuckets(Long startTime, Long endTime, String traceId,
                                                        String spanId, Integer severityNumber,
                                                        String severityText, String searchContent,
                                                        Set<String> excludedServiceNames,
                                                        boolean requireServiceName,
                                                        String workspaceId,
                                                        String serviceName,
                                                        String serviceNamespace,
                                                        String environment,
                                                        Map<String, String> resourceFilters,
                                                        Map<String, String> attributeFilters) {
        return countLogsBySeverityBuckets(startTime, endTime, traceId, spanId, severityNumber, severityText, searchContent, excludedServiceNames,
                requireServiceName, workspaceId, serviceName, serviceNamespace, environment,
                resourceFilters, attributeFilters, null);
    }

    @Override
    public Map<String, Long> countLogsBySeverityBuckets(Long startTime, Long endTime, String traceId,
                                                        String spanId, Integer severityNumber,
                                                        String severityText, String searchContent,
                                                        Set<String> excludedServiceNames,
                                                        boolean requireServiceName,
                                                        String workspaceId,
                                                        String serviceName,
                                                        String serviceNamespace,
                                                        String environment,
                                                        Map<String, String> resourceFilters,
                                                        Map<String, String> attributeFilters,
                                                        LogSeverityCategory severityCategory) {
        return countLogsBySeverityBuckets(startTime, endTime, traceId, spanId, severityNumber, severityText, searchContent,
                excludedServiceNames, requireServiceName, workspaceId, serviceName, serviceNamespace, environment, resourceFilters,
                attributeFilters, severityCategory, null);
    }

    private Map<String, Long> countLogsBySeverityBuckets(Long startTime, Long endTime, String traceId,
                                                        String spanId, Integer severityNumber,
                                                        String severityText, String searchContent,
                                                        Set<String> excludedServiceNames,
                                                        boolean requireServiceName,
                                                        String workspaceId,
                                                        String serviceName,
                                                        String serviceNamespace,
                                                        String environment,
                                                        Map<String, String> resourceFilters,
                                                        Map<String, String> attributeFilters,
                                                        LogSeverityCategory severityCategory, String structuredWhere) {
        try {
            StringBuilder sql = new StringBuilder("SELECT ")
                    .append("COUNT(*) as totalCount, ")
                    .append("SUM(CASE WHEN severity_number >= 21 AND severity_number <= 24 THEN 1 ELSE 0 END) as fatalCount, ")
                    .append("SUM(CASE WHEN severity_number >= 17 AND severity_number <= 20 THEN 1 ELSE 0 END) as errorCount, ")
                    .append("SUM(CASE WHEN severity_number >= 13 AND severity_number <= 16 THEN 1 ELSE 0 END) as warnCount, ")
                    .append("SUM(CASE WHEN severity_number >= 9 AND severity_number <= 12 THEN 1 ELSE 0 END) as infoCount, ")
                    .append("SUM(CASE WHEN severity_number >= 5 AND severity_number <= 8 THEN 1 ELSE 0 END) as debugCount, ")
                    .append("SUM(CASE WHEN severity_number >= 1 AND severity_number <= 4 THEN 1 ELSE 0 END) as traceCount, ")
                    .append("SUM(CASE WHEN trace_id IS NOT NULL AND trace_id != '' THEN 1 ELSE 0 END) as withTrace, ")
                    .append("SUM(CASE WHEN span_id IS NOT NULL AND span_id != '' THEN 1 ELSE 0 END) as withSpan, ")
                    .append("SUM(CASE WHEN trace_id IS NOT NULL AND trace_id != '' ")
                    .append("AND span_id IS NOT NULL AND span_id != '' THEN 1 ELSE 0 END) as withBothTraceAndSpan ")
                    .append("FROM ").append(LOG_TABLE_NAME);
            if (structuredWhere == null) {
                buildWhereConditions(sql, startTime, endTime, traceId, spanId, severityNumber, severityText,
                    searchContent, excludedServiceNames, requireServiceName, workspaceId,
                    serviceName, serviceNamespace, environment, resourceFilters, attributeFilters, severityCategory);
            } else {
                sql.append(structuredWhere);
            }
            List<Map<String, Object>> rows = StringUtils.hasText(workspaceId)
                    ? greptimeSqlQueryExecutor.executeStrict(sql.toString())
                    : greptimeSqlQueryExecutor.execute(sql.toString());
            if (rows == null || rows.isEmpty()) {
                requireScopedAggregateRow(workspaceId, rows);
                return Map.of();
            }
            requireScopedAggregateRow(workspaceId, rows);
            Map<String, Object> row = rows.get(0);
            Map<String, Long> result = new HashMap<>();
            result.put("totalCount", aggregateLong(workspaceId, row, "totalCount", false));
            result.put("fatalCount", aggregateLong(workspaceId, row, "fatalCount", true));
            result.put("errorCount", aggregateLong(workspaceId, row, "errorCount", true));
            result.put("warnCount", aggregateLong(workspaceId, row, "warnCount", true));
            result.put("infoCount", aggregateLong(workspaceId, row, "infoCount", true));
            result.put("debugCount", aggregateLong(workspaceId, row, "debugCount", true));
            result.put("traceCount", aggregateLong(workspaceId, row, "traceCount", true));
            long totalCount = result.get("totalCount");
            long withTrace = aggregateLong(workspaceId, row, "withTrace", true);
            result.put("withTrace", withTrace);
            result.put("withoutTrace", Math.max(totalCount - withTrace, 0));
            result.put("withSpan", aggregateLong(workspaceId, row, "withSpan", true));
            result.put("withBothTraceAndSpan",
                    aggregateLong(workspaceId, row, "withBothTraceAndSpan", true));
            return result;
        } catch (Exception e) {
            if (StringUtils.hasText(workspaceId)) {
                throw new TelemetryStorageUnavailableException();
            }
            log.error("[warehouse greptime-log] countLogsBySeverityBuckets error: {}", e.getMessage(), e);
            return Map.of();
        }
    }

    @Override
    public Map<String, Long> countLogTraceCoverage(Long startTime, Long endTime, String traceId,
                                                   String spanId, Integer severityNumber,
                                                   String severityText, String searchContent,
                                                   Set<String> excludedServiceNames,
                                                   boolean requireServiceName) {
        return countLogTraceCoverage(startTime, endTime, traceId, spanId, severityNumber, severityText,
                searchContent, excludedServiceNames, requireServiceName, null);
    }

    @Override
    public Map<String, Long> countLogTraceCoverage(Long startTime, Long endTime, String traceId,
                                                   String spanId, Integer severityNumber,
                                                   String severityText, String searchContent,
                                                   Set<String> excludedServiceNames,
                                                   boolean requireServiceName,
                                                   String workspaceId) {
        return countLogTraceCoverage(startTime, endTime, traceId, spanId, severityNumber, severityText,
                searchContent, excludedServiceNames, requireServiceName, workspaceId, null, null, null);
    }

    @Override
    public Map<String, Long> countLogTraceCoverage(Long startTime, Long endTime, String traceId,
                                                   String spanId, Integer severityNumber,
                                                   String severityText, String searchContent,
                                                   Set<String> excludedServiceNames,
                                                   boolean requireServiceName,
                                                   String workspaceId,
                                                   String serviceName,
                                                   String serviceNamespace,
                                                   String environment) {
        return countLogTraceCoverage(startTime, endTime, traceId, spanId, severityNumber,
                severityText, searchContent, excludedServiceNames, requireServiceName,
                workspaceId, serviceName, serviceNamespace, environment, Map.of(), Map.of());
    }

    @Override
    public Map<String, Long> countLogTraceCoverage(Long startTime, Long endTime, String traceId,
                                                   String spanId, Integer severityNumber,
                                                   String severityText, String searchContent,
                                                   Set<String> excludedServiceNames,
                                                   boolean requireServiceName,
                                                   String workspaceId,
                                                   String serviceName,
                                                   String serviceNamespace,
                                                   String environment,
                                                   Map<String, String> resourceFilters,
                                                   Map<String, String> attributeFilters) {
        return countLogTraceCoverage(startTime, endTime, traceId, spanId, severityNumber, severityText, searchContent, excludedServiceNames,
                requireServiceName, workspaceId, serviceName, serviceNamespace, environment,
                resourceFilters, attributeFilters, null);
    }

    @Override
    public Map<String, Long> countLogTraceCoverage(Long startTime, Long endTime, String traceId,
                                                   String spanId, Integer severityNumber,
                                                   String severityText, String searchContent,
                                                   Set<String> excludedServiceNames,
                                                   boolean requireServiceName,
                                                   String workspaceId,
                                                   String serviceName,
                                                   String serviceNamespace,
                                                   String environment,
                                                   Map<String, String> resourceFilters,
                                                   Map<String, String> attributeFilters,
                                                   LogSeverityCategory severityCategory) {
        return countLogTraceCoverage(startTime, endTime, traceId, spanId, severityNumber, severityText, searchContent,
                excludedServiceNames, requireServiceName, workspaceId, serviceName, serviceNamespace, environment, resourceFilters,
                attributeFilters, severityCategory, null);
    }

    private Map<String, Long> countLogTraceCoverage(Long startTime, Long endTime, String traceId,
                                                   String spanId, Integer severityNumber,
                                                   String severityText, String searchContent,
                                                   Set<String> excludedServiceNames,
                                                   boolean requireServiceName,
                                                   String workspaceId,
                                                   String serviceName,
                                                   String serviceNamespace,
                                                   String environment,
                                                   Map<String, String> resourceFilters,
                                                   Map<String, String> attributeFilters,
                                                   LogSeverityCategory severityCategory, String structuredWhere) {
        try {
            StringBuilder sql = new StringBuilder("SELECT ")
                    .append("COUNT(*) as totalCount, ")
                    .append("SUM(CASE WHEN trace_id IS NOT NULL AND trace_id != '' THEN 1 ELSE 0 END) as withTrace, ")
                    .append("SUM(CASE WHEN span_id IS NOT NULL AND span_id != '' THEN 1 ELSE 0 END) as withSpan, ")
                    .append("SUM(CASE WHEN trace_id IS NOT NULL AND trace_id != '' ")
                    .append("AND span_id IS NOT NULL AND span_id != '' THEN 1 ELSE 0 END) as withBothTraceAndSpan ")
                    .append("FROM ").append(LOG_TABLE_NAME);
            if (structuredWhere == null) {
                buildWhereConditions(sql, startTime, endTime, traceId, spanId, severityNumber, severityText,
                    searchContent, excludedServiceNames, requireServiceName, workspaceId,
                    serviceName, serviceNamespace, environment, resourceFilters, attributeFilters, severityCategory);
            } else {
                sql.append(structuredWhere);
            }
            List<Map<String, Object>> rows = StringUtils.hasText(workspaceId)
                    ? greptimeSqlQueryExecutor.executeStrict(sql.toString())
                    : greptimeSqlQueryExecutor.execute(sql.toString());
            if (rows == null || rows.isEmpty()) {
                requireScopedAggregateRow(workspaceId, rows);
                return Map.of();
            }
            requireScopedAggregateRow(workspaceId, rows);
            Map<String, Object> row = rows.get(0);
            long totalCount = aggregateLong(workspaceId, row, "totalCount", false);
            long withTrace = aggregateLong(workspaceId, row, "withTrace", true);
            Map<String, Long> result = new HashMap<>();
            result.put("withTrace", withTrace);
            result.put("withoutTrace", Math.max(totalCount - withTrace, 0));
            result.put("withSpan", aggregateLong(workspaceId, row, "withSpan", true));
            result.put("withBothTraceAndSpan",
                    aggregateLong(workspaceId, row, "withBothTraceAndSpan", true));
            return result;
        } catch (Exception e) {
            if (StringUtils.hasText(workspaceId)) {
                throw new TelemetryStorageUnavailableException();
            }
            log.error("[warehouse greptime-log] countLogTraceCoverage error: {}", e.getMessage(), e);
            return Map.of();
        }
    }

    @Override
    public List<LogTrendBucket> countLogsByInterval(Long startTime, Long endTime, long intervalMs,
                                                    String traceId, String spanId, Integer severityNumber,
                                                    String severityText, String searchContent,
                                                    Set<String> excludedServiceNames,
                                                    boolean requireServiceName) {
        return countLogsByInterval(startTime, endTime, intervalMs, traceId, spanId, severityNumber, severityText,
                searchContent, excludedServiceNames, requireServiceName, null);
    }

    @Override
    public List<LogTrendBucket> countLogsByInterval(Long startTime, Long endTime, long intervalMs,
                                                    String traceId, String spanId, Integer severityNumber,
                                                    String severityText, String searchContent,
                                                    Set<String> excludedServiceNames,
                                                    boolean requireServiceName,
                                                    String workspaceId) {
        return countLogsByInterval(startTime, endTime, intervalMs, traceId, spanId, severityNumber, severityText,
                searchContent, excludedServiceNames, requireServiceName, workspaceId, null, null, null);
    }

    @Override
    public List<LogTrendBucket> countLogsByInterval(Long startTime, Long endTime, long intervalMs,
                                                    String traceId, String spanId, Integer severityNumber,
                                                    String severityText, String searchContent,
                                                    Set<String> excludedServiceNames,
                                                    boolean requireServiceName,
                                                    String workspaceId,
                                                    String serviceName,
                                                    String serviceNamespace,
                                                    String environment) {
        return countLogsByInterval(startTime, endTime, intervalMs, traceId, spanId, severityNumber,
                severityText, searchContent, excludedServiceNames, requireServiceName,
                workspaceId, serviceName, serviceNamespace, environment, Map.of(), Map.of());
    }

    @Override
    public List<LogTrendBucket> countLogsByInterval(Long startTime, Long endTime, long intervalMs,
                                                    String traceId, String spanId, Integer severityNumber,
                                                    String severityText, String searchContent,
                                                    Set<String> excludedServiceNames,
                                                    boolean requireServiceName,
                                                    String workspaceId,
                                                    String serviceName,
                                                    String serviceNamespace,
                                                    String environment,
                                                    Map<String, String> resourceFilters,
                                                    Map<String, String> attributeFilters) {
        return countLogsByInterval(startTime, endTime, intervalMs, traceId, spanId, severityNumber, severityText, searchContent,
                excludedServiceNames, requireServiceName, workspaceId, serviceName, serviceNamespace,
                environment, resourceFilters, attributeFilters, null);
    }

    @Override
    public List<LogTrendBucket> countLogsByInterval(Long startTime, Long endTime, long intervalMs,
                                                    String traceId, String spanId, Integer severityNumber,
                                                    String severityText, String searchContent,
                                                    Set<String> excludedServiceNames,
                                                    boolean requireServiceName,
                                                    String workspaceId,
                                                    String serviceName,
                                                    String serviceNamespace,
                                                    String environment,
                                                    Map<String, String> resourceFilters,
                                                    Map<String, String> attributeFilters,
                                                    LogSeverityCategory severityCategory) {
        return countLogsByInterval(startTime, endTime, intervalMs, traceId, spanId, severityNumber, severityText, searchContent,
                excludedServiceNames, requireServiceName, workspaceId, serviceName, serviceNamespace, environment, resourceFilters,
                attributeFilters, severityCategory, null);
    }

    private List<LogTrendBucket> countLogsByInterval(Long startTime, Long endTime, long intervalMs,
                                                    String traceId, String spanId, Integer severityNumber,
                                                    String severityText, String searchContent,
                                                    Set<String> excludedServiceNames,
                                                    boolean requireServiceName,
                                                    String workspaceId,
                                                    String serviceName,
                                                    String serviceNamespace,
                                                    String environment,
                                                    Map<String, String> resourceFilters,
                                                    Map<String, String> attributeFilters,
                                                    LogSeverityCategory severityCategory, String structuredWhere) {
        String intervalLiteral = logTrendIntervalLiteral(intervalMs);
        try {
            StringBuilder sql = new StringBuilder("SELECT date_bin('").append(intervalLiteral)
                    .append("', timestamp) as bucket, ")
                    .append("COUNT(*) as count FROM ").append(LOG_TABLE_NAME);
            if (structuredWhere == null) {
                buildWhereConditions(sql, startTime, endTime, traceId, spanId, severityNumber, severityText,
                    searchContent, excludedServiceNames, requireServiceName, workspaceId,
                    serviceName, serviceNamespace, environment, resourceFilters, attributeFilters, severityCategory);
            } else {
                sql.append(structuredWhere);
            }
            sql.append(" GROUP BY bucket ORDER BY bucket ASC");
            List<Map<String, Object>> rows = StringUtils.hasText(workspaceId)
                    ? greptimeSqlQueryExecutor.executeStrict(sql.toString())
                    : greptimeSqlQueryExecutor.execute(sql.toString());
            if (rows == null || rows.isEmpty()) {
                return List.of();
            }
            List<LogTrendBucket> result = new ArrayList<>(rows.size());
            for (Map<String, Object> row : rows) {
                validateScopedGroupedRow(workspaceId, row, "bucket");
                Long bucketStart = timestampMillis(columnValue(row, "bucket"));
                if (bucketStart != null) {
                    result.add(new LogTrendBucket(bucketStart, aggregateLong(workspaceId, row, "count", false)));
                }
            }
            return List.copyOf(result);
        } catch (Exception e) {
            if (StringUtils.hasText(workspaceId)) {
                throw new TelemetryStorageUnavailableException();
            }
            log.error("[warehouse greptime-log] countLogsByInterval error: {}", e.getMessage(), e);
            return List.of();
        }
    }

    @Override
    public Map<String, Long> countLogsByGroup(Long startTime, Long endTime, String traceId,
                                              String spanId, Integer severityNumber,
                                              String severityText, String searchContent,
                                              Set<String> excludedServiceNames,
                                              boolean requireServiceName,
                                              String workspaceId,
                                              String serviceName,
                                              String serviceNamespace,
                                              String environment,
                                              Map<String, String> resourceFilters,
                                              Map<String, String> attributeFilters,
                                              String groupBy) {
        return countLogsByGroup(startTime, endTime, traceId, spanId, severityNumber, severityText, searchContent, excludedServiceNames,
                requireServiceName, workspaceId, serviceName, serviceNamespace, environment,
                resourceFilters, attributeFilters, groupBy, null);
    }

    @Override
    public Map<String, Long> countLogsByGroup(Long startTime, Long endTime, String traceId,
                                              String spanId, Integer severityNumber,
                                              String severityText, String searchContent,
                                              Set<String> excludedServiceNames,
                                              boolean requireServiceName,
                                              String workspaceId,
                                              String serviceName,
                                              String serviceNamespace,
                                              String environment,
                                              Map<String, String> resourceFilters,
                                              Map<String, String> attributeFilters,
                                              String groupBy,
                                              LogSeverityCategory severityCategory) {
        String groupExpression = logGroupByExpression(groupBy);
        if (!StringUtils.hasText(groupExpression)) {
            return Map.of();
        }
        try {
            String normalizedGroupExpression = "COALESCE(NULLIF(" + groupExpression + ", ''), 'unknown')";
            StringBuilder sql = new StringBuilder("SELECT ")
                    .append(normalizedGroupExpression)
                    .append(" as groupValue, COUNT(*) as count FROM ")
                    .append(LOG_TABLE_NAME);
            buildWhereConditions(sql, startTime, endTime, traceId, spanId, severityNumber, severityText,
                    searchContent, excludedServiceNames, requireServiceName, workspaceId,
                    serviceName, serviceNamespace, environment, resourceFilters, attributeFilters, severityCategory);
            sql.append(" GROUP BY groupValue ORDER BY count DESC LIMIT 20");
            List<Map<String, Object>> rows = StringUtils.hasText(workspaceId)
                    ? greptimeSqlQueryExecutor.executeStrict(sql.toString())
                    : greptimeSqlQueryExecutor.execute(sql.toString());
            if (rows == null || rows.isEmpty()) {
                return Map.of();
            }
            Map<String, Long> result = new java.util.LinkedHashMap<>();
            for (Map<String, Object> row : rows) {
                validateScopedGroupedRow(workspaceId, row, "groupValue");
                String value = String.valueOf(columnValue(row, "groupValue"));
                if (!StringUtils.hasText(value) || "null".equalsIgnoreCase(value)) {
                    value = "unknown";
                }
                result.put(value, aggregateLong(workspaceId, row, "count", false));
            }
            return result;
        } catch (Exception e) {
            if (StringUtils.hasText(workspaceId)) {
                throw new TelemetryStorageUnavailableException();
            }
            log.error("[warehouse greptime-log] countLogsByGroup error: {}", e.getMessage(), e);
            return Map.of();
        }
    }

    private static long msToNs(Long ms) {
        return ms * 1_000_000L;
    }

    private static Object columnValue(Map<String, Object> row, String key) {
        if (row == null || key == null) {
            return null;
        }
        if (row.containsKey(key)) {
            return row.get(key);
        }
        String lowercaseKey = key.toLowerCase(Locale.ROOT);
        if (row.containsKey(lowercaseKey)) {
            return row.get(lowercaseKey);
        }
        for (Map.Entry<String, Object> entry : row.entrySet()) {
            if (entry.getKey() != null && entry.getKey().equalsIgnoreCase(key)) {
                return entry.getValue();
            }
        }
        return null;
    }

    private static void requireScopedAggregateRow(String workspaceId, List<Map<String, Object>> rows) {
        if (StringUtils.hasText(workspaceId) && (rows == null || rows.size() != 1)) {
            throw new IllegalStateException("Scoped aggregate returned an invalid row count");
        }
    }

    private static void validateScopedGroupedRow(
            String workspaceId, Map<String, Object> row, String groupAlias) {
        if (!StringUtils.hasText(workspaceId)) {
            return;
        }
        if (!hasColumn(row, groupAlias) || columnValue(row, groupAlias) == null) {
            throw new IllegalStateException("Scoped aggregate returned a missing group alias");
        }
        requireConvertibleLong(row, "count", false);
    }

    private static long aggregateLong(
            String workspaceId, Map<String, Object> row, String alias, boolean nullable) {
        return StringUtils.hasText(workspaceId)
                ? requireConvertibleLong(row, alias, nullable)
                : normalizeLong(columnValue(row, alias));
    }

    private static long requireConvertibleLong(Map<String, Object> row, String alias, boolean nullable) {
        if (!hasColumn(row, alias)) {
            throw new IllegalStateException("Scoped aggregate returned a missing count alias");
        }
        Object value = columnValue(row, alias);
        if (value == null && nullable) {
            return 0L;
        }
        Long parsed = parseNonnegativeExactLong(value);
        if (parsed == null) {
            throw new IllegalStateException("Scoped aggregate returned an invalid count");
        }
        return parsed;
    }

    private static Long parseNonnegativeExactLong(Object value) {
        if (!(value instanceof Number) && !(value instanceof CharSequence)) {
            return null;
        }
        String literal = String.valueOf(value).trim();
        if (!StringUtils.hasText(literal)) {
            return null;
        }
        try {
            BigDecimal decimal = new BigDecimal(literal);
            return decimal.signum() < 0 ? null : decimal.longValueExact();
        } catch (ArithmeticException | NumberFormatException ignored) {
            return null;
        }
    }

    private static boolean hasColumn(Map<String, Object> row, String alias) {
        return row != null && row.keySet().stream()
                .filter(Objects::nonNull)
                .anyMatch(key -> key.equalsIgnoreCase(alias));
    }

    private static long normalizeLong(Object value) {
        Long normalized = castToLong(value);
        return normalized == null ? 0L : normalized;
    }

    static Long timestampMillis(Object value) {
        Long nanos = castTimestampToNanos(value);
        return nanos == null ? null : Math.floorDiv(nanos, 1_000_000L);
    }

    private static String logTrendIntervalLiteral(long intervalMs) {
        String literal = LOG_TREND_INTERVAL_LITERALS.get(intervalMs);
        if (literal == null) {
            throw new IllegalArgumentException("unsupported log trend interval: " + intervalMs);
        }
        return literal;
    }

    private static String safeString(String input) {
        if (input == null) {
            return "";
        }
        return input.replace("'", "''");
    }

    /**
     *  build WHERE conditions
     * @param sql SQL builder
     * @param startTime start time
     * @param endTime end time
     * @param traceId trace id
     * @param spanId span id
     * @param severityNumber severity number
     */
    private void buildWhereConditions(StringBuilder sql, Long startTime, Long endTime, String traceId,
                                     String spanId, Integer severityNumber, String severityText, String searchContent) {
        buildWhereConditions(sql, startTime, endTime, traceId, spanId, severityNumber, severityText,
                searchContent, Collections.emptySet(), false);
    }

    private void buildWhereConditions(StringBuilder sql, Long startTime, Long endTime, String traceId,
                                     String spanId, Integer severityNumber, String severityText, String searchContent,
                                     Set<String> excludedServiceNames, boolean requireServiceName) {
        buildWhereConditions(sql, startTime, endTime, traceId, spanId, severityNumber, severityText,
                searchContent, excludedServiceNames, requireServiceName, null);
    }

    private void buildWhereConditions(StringBuilder sql, Long startTime, Long endTime, String traceId,
                                     String spanId, Integer severityNumber, String severityText, String searchContent,
                                     Set<String> excludedServiceNames, boolean requireServiceName,
                                     String workspaceId) {
        buildWhereConditions(sql, startTime, endTime, traceId, spanId, severityNumber, severityText,
                searchContent, excludedServiceNames, requireServiceName, workspaceId, null, null, null);
    }

    private void buildWhereConditions(StringBuilder sql, Long startTime, Long endTime, String traceId,
                                     String spanId, Integer severityNumber, String severityText, String searchContent,
                                     Set<String> excludedServiceNames, boolean requireServiceName,
                                     String workspaceId, String serviceName,
                                     String serviceNamespace, String environment) {
        buildWhereConditions(sql, startTime, endTime, traceId, spanId, severityNumber, severityText,
                searchContent, excludedServiceNames, requireServiceName, workspaceId,
                serviceName, serviceNamespace, environment, Map.of(), Map.of());
    }

    private void buildWhereConditions(StringBuilder sql, Long startTime, Long endTime, String traceId,
                                     String spanId, Integer severityNumber, String severityText, String searchContent,
                                     Set<String> excludedServiceNames, boolean requireServiceName,
                                     String workspaceId, String serviceName,
                                     String serviceNamespace, String environment,
                                     Map<String, String> resourceFilters,
                                     Map<String, String> attributeFilters) {
        buildWhereConditions(sql, startTime, endTime, traceId, spanId, severityNumber, severityText, searchContent,
                excludedServiceNames, requireServiceName, workspaceId, serviceName, serviceNamespace,
                environment, resourceFilters, attributeFilters, null);
    }

    private void buildWhereConditions(StringBuilder sql, Long startTime, Long endTime, String traceId,
                                     String spanId, Integer severityNumber, String severityText, String searchContent,
                                     Set<String> excludedServiceNames, boolean requireServiceName,
                                     String workspaceId, String serviceName,
                                     String serviceNamespace, String environment,
                                     Map<String, String> resourceFilters,
                                     Map<String, String> attributeFilters,
                                     LogSeverityCategory severityCategory) {
        List<String> conditions = new ArrayList<>();

        if (startTime != null && endTime != null) {
            conditions.add("timestamp >= to_timestamp_millis(" + startTime + ")"
                    + " AND timestamp <= to_timestamp_millis(" + endTime + ")");
        }

        // TraceId condition
        if (StringUtils.hasText(traceId)) {
            conditions.add("trace_id = '" + safeString(traceId) + "'");
        }

        // SpanId condition
        if (StringUtils.hasText(spanId)) {
            conditions.add("span_id = '" + safeString(spanId) + "'");
        }

        // Severity condition
        if (severityCategory != null) {
            conditions.add("severity_number >= " + severityCategory.minimum()
                    + " AND severity_number <= " + severityCategory.maximum());
        }
        if (severityNumber != null) {
            conditions.add("severity_number = " + severityNumber);
        }

        // SeverityText condition
        if (StringUtils.hasText(severityText)) {
            conditions.add("severity_text = '" + safeString(severityText) + "'");
        }

        if (StringUtils.hasText(searchContent)) {
            String escaped = safeString(searchContent);
            conditions.add("matches_term(body, '" + escaped + "')");
        }

        if (StringUtils.hasText(serviceName)) {
            conditions.add("service_name = '" + safeString(serviceName.trim()) + "'");
        }

        String serviceNamespaceCondition = resourceAttributeCondition("service.namespace", serviceNamespace);
        if (StringUtils.hasText(serviceNamespaceCondition)) {
            conditions.add(serviceNamespaceCondition);
        }

        String environmentCondition = resourceAttributeCondition("deployment.environment.name", environment);
        if (StringUtils.hasText(environmentCondition)) {
            conditions.add(environmentCondition);
        }

        appendJsonAttributeConditions(conditions, "resource_attributes", resourceFilters);
        appendLogAttributeConditions(
                conditions, startTime, endTime, workspaceId, serviceName, serviceNamespace,
                environment, resourceFilters, attributeFilters);

        if (requireServiceName) {
            conditions.add("service_name IS NOT NULL");
            conditions.add("service_name != ''");
        }

        if (excludedServiceNames != null && !excludedServiceNames.isEmpty()) {
            String excludedNames = excludedServiceNames.stream()
                    .filter(StringUtils::hasText)
                    .map(name -> "'" + safeString(name.trim().toLowerCase()) + "'")
                    .sorted()
                    .collect(Collectors.joining(", "));
            if (StringUtils.hasText(excludedNames)) {
                conditions.add("LOWER(service_name) NOT IN (" + excludedNames + ")");
            }
        }

        String workspaceCondition = workspaceCondition(workspaceId);
        if (StringUtils.hasText(workspaceCondition)) {
            conditions.add(workspaceCondition);
        }

        // Add WHERE clause if there are conditions
        if (!conditions.isEmpty()) {
            sql.append(" WHERE ").append(String.join(" AND ", conditions));
        }
    }

    private String resourceAttributeCondition(String key, String value) {
        return jsonAttributeCondition("resource_attributes", key, value);
    }

    private void appendJsonAttributeConditions(List<String> conditions, String columnName, Map<String, String> filters) {
        if (filters == null || filters.isEmpty()) {
            return;
        }
        filters.entrySet().stream()
                .sorted(Map.Entry.comparingByKey())
                .map(entry -> jsonAttributeCondition(columnName, entry.getKey(), entry.getValue()))
                .filter(StringUtils::hasText)
                .forEach(conditions::add);
    }

    private void appendLogAttributeConditions(
            List<String> conditions,
            Long startTime,
            Long endTime,
            String workspaceId,
            String serviceName,
            String serviceNamespace,
            String environment,
            Map<String, String> resourceFilters,
            Map<String, String> attributeFilters) {
        if (attributeFilters == null || attributeFilters.isEmpty()) {
            return;
        }
        attributeFilters.entrySet().stream()
                .sorted(Map.Entry.comparingByKey())
                .map(entry -> logAttributeCondition(
                        entry.getKey(), entry.getValue(), startTime, endTime, workspaceId,
                        serviceName, serviceNamespace, environment, resourceFilters))
                .filter(StringUtils::hasText)
                .forEach(conditions::add);
    }

    private String logAttributeCondition(
            String key,
            String value,
            Long startTime,
            Long endTime,
            String workspaceId,
            String serviceName,
            String serviceNamespace,
            String environment,
            Map<String, String> resourceFilters) {
        String directCondition = jsonAttributeCondition("log_attributes", key, value);
        if (!HTTP_ROUTE.equals(key) || !StringUtils.hasText(value) || value.trim().startsWith("!")) {
            return directCondition;
        }
        String route = value.trim();
        List<String> traceConditions = traceCorrelationConditions(
                startTime, endTime, workspaceId, serviceName, serviceNamespace, environment, resourceFilters);
        traceConditions.add(GreptimeNativeTraces.span(HTTP_ROUTE)
                + " = '" + safeString(route) + "'");
        traceConditions.add("trace_id IS NOT NULL");
        // Log records normally carry trace/span IDs instead of copying HTTP span attributes.
        // The subquery keeps route filtering precise while retaining the complete outer log scope.
        return "(" + directCondition + " OR trace_id IN (SELECT trace_id FROM " + TRACE_TABLE_NAME
                + " WHERE " + String.join(" AND ", traceConditions) + "))";
    }

    private List<String> traceCorrelationConditions(
            Long startTime,
            Long endTime,
            String workspaceId,
            String serviceName,
            String serviceNamespace,
            String environment,
            Map<String, String> resourceFilters) {
        List<String> conditions = new ArrayList<>();
        if (startTime != null && endTime != null) {
            conditions.add("timestamp >= to_timestamp_millis(" + startTime + ")"
                    + " AND timestamp <= to_timestamp_millis(" + endTime + ")");
        }
        if (StringUtils.hasText(serviceName)) {
            conditions.add("service_name = '" + safeString(serviceName.trim()) + "'");
        }
        addTraceResourceCondition(conditions, "service.namespace", serviceNamespace);
        addTraceResourceCondition(conditions, "deployment.environment.name", environment);
        if (resourceFilters != null) {
            resourceFilters.entrySet().stream()
                    .sorted(Map.Entry.comparingByKey())
                    .forEach(entry -> addTraceResourceCondition(conditions, entry.getKey(), entry.getValue()));
        }
        if (StringUtils.hasText(workspaceId)) {
            String escaped = safeString(workspaceId.trim());
            conditions.add(GreptimeNativeTraces.resource(null, "hertzbeat.workspace_id") + " = '" + escaped + "'");
        }
        return conditions;
    }

    private void addTraceResourceCondition(List<String> conditions, String key, String value) {
        if (!StringUtils.hasText(key) || !StringUtils.hasText(value)) {
            return;
        }
        String trimmedValue = value.trim();
        boolean negate = trimmedValue.startsWith("!");
        String expectedValue = negate ? trimmedValue.substring(1) : trimmedValue;
        if (!StringUtils.hasText(expectedValue)) {
            return;
        }
        String expression = GreptimeNativeTraces.resource(null, key.trim());
        String equals = expression + " = '" + safeString(expectedValue) + "'";
        conditions.add(negate
                ? "(" + expression + " IS NULL OR " + expression + " != '" + safeString(expectedValue) + "')"
                : equals);
    }

    private String jsonAttributeCondition(String columnName, String key, String value) {
        if (!StringUtils.hasText(key) || !StringUtils.hasText(value)) {
            return null;
        }
        String trimmedValue = value.trim();
        boolean negate = trimmedValue.startsWith("!");
        String expectedValue = negate ? trimmedValue.substring(1) : trimmedValue;
        if (!StringUtils.hasText(expectedValue)) {
            return null;
        }
        String attributeExpression = "json_get_string(" + columnName + ", '$[\"" + safeString(key.trim()) + "\"]')";
        String expectedCondition = attributeExpression + " = '" + safeString(expectedValue) + "'";
        if (negate) {
            return "(" + attributeExpression + " IS NULL OR "
                    + attributeExpression + " != '" + safeString(expectedValue) + "')";
        }
        return expectedCondition;
    }

    private String logGroupByExpression(String groupBy) {
        if (!StringUtils.hasText(groupBy)) {
            return null;
        }
        String normalized = groupBy.trim();
        if (!normalized.matches("[A-Za-z0-9_.:-]+")) {
            return null;
        }
        String lower = normalized.toLowerCase(Locale.ROOT);
        if ("service.name".equals(lower) || "service_name".equals(lower)) {
            return "service_name";
        }
        if ("severity".equals(lower) || "severity_text".equals(lower)) {
            return "severity_text";
        }
        if (lower.startsWith("resource:")) {
            return jsonAttributeExpression("resource_attributes", normalized.substring("resource:".length()));
        }
        if (lower.startsWith("attribute:")) {
            return jsonAttributeExpression("log_attributes", normalized.substring("attribute:".length()));
        }
        return jsonAttributeExpression("resource_attributes", normalized);
    }

    private String jsonAttributeExpression(String columnName, String key) {
        if (!StringUtils.hasText(key) || !key.matches("[A-Za-z0-9_.:-]+")) {
            return null;
        }
        return "json_get_string(" + columnName + ", '$[\"" + safeString(key.trim()) + "\"]')";
    }

    private String workspaceCondition(String workspaceId) {
        if (!StringUtils.hasText(workspaceId)) {
            return null;
        }
        String normalizedWorkspaceId = safeString(workspaceId.trim());
        if (TelemetrySourceContext.isSelf() && !workspaceId.trim().equals(TelemetrySourceContext.capture().workspaceId())) {
            throw new IllegalArgumentException("Self telemetry workspace does not match the authorized route");
        }
        return GreptimeNativeLogs.WORKSPACE + " = '" + normalizedWorkspaceId + "'";
    }

    private List<LogEntry> mapRowsToLogEntries(List<Map<String, Object>> rows) {
        List<LogEntry> list = new LinkedList<>();
        if (rows == null || rows.isEmpty()) {
            return list;
        }
        for (Map<String, Object> row : rows) {
            try {
                LogEntry.InstrumentationScope scope = null;
                var scopeAttributes = GreptimeNativeLogJson.decode(row.get("scope_attributes"));
                if (row.get("scope_name") != null || row.get("scope_version") != null || scopeAttributes != null) {
                    scope = LogEntry.InstrumentationScope.builder().name(castToString(row.get("scope_name")))
                            .version(castToString(row.get("scope_version"))).attributes(scopeAttributes).build();
                }

                Long timeUnixNano = firstNonNull(
                        castTimestampToNanos(row.get("timestamp")),
                        castToLong(row.get("time_unix_nano"))
                );
                Object bodyObj = parseJsonMaybe(row.get("body"));
                Map<String, Object> attributes = GreptimeNativeLogJson.decode(firstNonNull(
                        row.get("log_attributes"), row.get("attributes")));
                Map<String, Object> resource = GreptimeNativeLogJson.decode(firstNonNull(
                        row.get("resource_attributes"), row.get("resource")));
                attributes = enrichNativeLogAttributes(attributes, row);
                resource = enrichNativeLogResource(resource, row);

                LogEntry entry = LogEntry.builder()
                        .timeUnixNano(timeUnixNano)
                        .observedTimeUnixNano(firstNonNull(
                                castTimestampToNanos(row.get("observed_timestamp")),
                                firstNonNull(castToLong(row.get("observed_time_unix_nano")), timeUnixNano)))
                        .severityNumber(castToInteger(row.get("severity_number")))
                        .severityText(castToString(row.get("severity_text")))
                        .eventName(castToString(row.get("event_name")))
                        .scopeSchemaUrl(castToString(row.get("scope_schema_url")))
                        .resourceSchemaUrl(castToString(row.get("resource_schema_url")))
                        .body(bodyObj)
                        .traceId(castToString(row.get("trace_id")))
                        .spanId(castToString(row.get("span_id")))
                        .traceFlags(castToInteger(row.get("trace_flags")))
                        .attributes(attributes)
                        .resource(resource)
                        .instrumentationScope(scope)
                        .droppedAttributesCount(castToInteger(row.get("dropped_attributes_count")))
                        .build();
                list.add(entry);
            } catch (Exception e) {
                throw new TelemetryStorageUnavailableException();
            }
        }
        return list;
    }

    private static Object parseJsonMaybe(Object value) {
        if (value == null) return null;
        if (value instanceof Map) return value;
        if (value instanceof String str) {
            String s = str.trim();
            if ((s.startsWith("{") && s.endsWith("}")) || (s.startsWith("[") && s.endsWith("]"))) {
                Object parsed = JsonUtil.fromJsonQuietly(s, Object.class);
                return parsed == null ? str : parsed;
            }
            return str;
        }
        return value;
    }

    private static Map<String, Object> enrichNativeLogAttributes(Map<String, Object> attributes, Map<String, Object> row) {
        Map<String, Object> normalized = attributes == null ? new HashMap<>() : new HashMap<>(attributes);
        putIfPresent(normalized, "hertzbeat.event_id", row.get("hertzbeat_event_id"));
        putIfPresent(normalized, "log.record.uid", row.get("log_record_uid"));
        putIfPresent(normalized, "hertzbeat.ingest_id", row.get("hertzbeat_ingest_id"));
        return normalized.isEmpty() ? null : normalized;
    }

    private static Map<String, Object> enrichNativeLogResource(Map<String, Object> resource, Map<String, Object> row) {
        Map<String, Object> normalized = resource == null ? new HashMap<>() : new HashMap<>(resource);
        Object serviceName = row.get("service_name");
        putIfPresent(normalized, "service.name", serviceName);
        putIfPresent(normalized, "service_name", serviceName);
        putIfPresent(normalized, "hertzbeat.entity_id", row.get("hertzbeat_entity_id"));
        putIfPresent(normalized, "hertzbeat.workspace_id", row.get("hertzbeat_workspace_id"));
        return normalized.isEmpty() ? null : normalized;
    }

    private static void putIfPresent(Map<String, Object> target, String key, Object value) {
        if (target == null || !StringUtils.hasText(key) || value == null) {
            return;
        }
        target.putIfAbsent(key, value);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> castToMap(Object obj) {
        if (obj instanceof Map) {
            return (Map<String, Object>) obj;
        }
        return null;
    }

    private static Long castToLong(Object obj) {
        if (obj == null) return null;
        if (obj instanceof Number n) return n.longValue();
        try {
            return Long.parseLong(String.valueOf(obj));
        } catch (Exception e) {
            return null;
        }
    }

    private static Long castTimestampToNanos(Object obj) {
        if (obj == null) {
            return null;
        }
        if (obj instanceof Number n) {
            return n.longValue();
        }
        if (obj instanceof Instant instant) {
            return instantToNanos(instant);
        }
        String text = String.valueOf(obj).trim();
        if (!StringUtils.hasText(text)) {
            return null;
        }
        if (NumberUtils.isCreatable(text)) {
            return castToLong(text);
        }
        Instant instant = parseTimestampInstant(text);
        return instant == null ? null : instantToNanos(instant);
    }

    private static Instant parseTimestampInstant(String text) {
        try {
            return Instant.parse(text);
        } catch (Exception ignore) {
            // Try Greptime SQL's common local timestamp rendering next.
        }
        try {
            String normalized = text.contains("T") ? text : text.replace(' ', 'T');
            return LocalDateTime.parse(normalized).toInstant(ZoneOffset.UTC);
        } catch (Exception ignore) {
            return null;
        }
    }

    private static Long instantToNanos(Instant instant) {
        if (instant == null) {
            return null;
        }
        return instant.getEpochSecond() * 1_000_000_000L + instant.getNano();
    }

    private static <T> T firstNonNull(T first, T second) {
        return first != null ? first : second;
    }

    private static Integer castToInteger(Object obj) {
        if (obj == null) return null;
        if (obj instanceof Number n) return n.intValue();
        try {
            return Integer.parseInt(String.valueOf(obj));
        } catch (Exception e) {
            return null;
        }
    }

    private static String castToString(Object obj) {
        return obj == null ? null : String.valueOf(obj);
    }

    @Override
    public boolean batchDeleteLogs(List<Long> timeUnixNanos) {
        if (!isServerAvailable() || timeUnixNanos == null || timeUnixNanos.isEmpty()) {
            return false;
        }

        try {
            StringBuilder sql = new StringBuilder("DELETE FROM ").append(WarehouseConstants.LOG_TABLE_NAME).append(" WHERE timestamp IN (");
            sql.append(timeUnixNanos.stream()
                    .filter(Objects::nonNull)
                    .map(timeUnixNano -> "to_timestamp_nanos(" + timeUnixNano + ")")
                    .collect(Collectors.joining(", ")));
            sql.append(")");

            greptimeSqlQueryExecutor.execute(sql.toString());
            log.info("[warehouse greptime-log] Batch delete executed successfully for {} logs", timeUnixNanos.size());
            return true;

        } catch (Exception e) {
            log.error("[warehouse greptime-log] batchDeleteLogs error: {}", e.getMessage(), e);
            return false;
        }
    }

    @Override
    public boolean supportsSelfTelemetry() {
        return true;
    }

    @Override
    public boolean batchDeleteLogs(String workspaceId, List<Long> timeUnixNanos) {
        if (!StringUtils.hasText(workspaceId)) {
            throw new IllegalArgumentException("Workspace is required for log deletion");
        }
        if (!isServerAvailable() || timeUnixNanos == null || timeUnixNanos.isEmpty()) {
            return false;
        }
        String timestamps = timeUnixNanos.stream().filter(Objects::nonNull)
                .map(timestamp -> "to_timestamp_nanos(" + timestamp + ")").collect(Collectors.joining(", "));
        if (timestamps.isEmpty()) {
            return false;
        }
        String sql = "DELETE FROM " + WarehouseConstants.LOG_TABLE_NAME + " WHERE timestamp IN (" + timestamps + ") AND ("
                + workspaceCondition(workspaceId) + ")";
        try {
            greptimeSqlQueryExecutor.executeMutationStrict(sql);
        } catch (RuntimeException failure) {
            throw new IllegalStateException("Greptime log deletion is unavailable; managed append-mode tables do not support DELETE", failure);
        }
        return true;
    }

    @Override
    public void saveLogDataBatch(List<LogEntry> logEntries) {
        if (logEntries == null || logEntries.isEmpty()) {
            return;
        }
        if (!isServerAvailable()) {
            throw new IllegalStateException("GreptimeDB log storage is unavailable");
        }

        int total = logEntries.size();
        for (int i = 0; i < total; i += LOG_BATCH_SIZE) {
            int end = Math.min(i + LOG_BATCH_SIZE, total);
            List<LogEntry> batch = logEntries.subList(i, end);
            otlpStorage.writeLogEntries(batch);
        }
    }

}
