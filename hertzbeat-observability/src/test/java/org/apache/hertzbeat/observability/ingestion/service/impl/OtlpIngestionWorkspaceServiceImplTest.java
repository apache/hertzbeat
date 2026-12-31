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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.dto.binding.TelemetryIdentitySnapshot;
import org.apache.hertzbeat.common.observability.dto.binding.OtlpEntityBindingSummaryDto;
import org.apache.hertzbeat.common.observability.dto.ingestion.OtlpIngestionGuideDto;
import org.apache.hertzbeat.common.observability.dto.ingestion.OtlpIngestionOverviewDto;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpRelatedMetricsDto;
import org.apache.hertzbeat.common.observability.dto.trace.TraceListItemDto;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.common.observability.gateway.ObservabilitySignalIntakeGateway;
import org.apache.hertzbeat.common.observability.gateway.ObservabilityWorkspaceQueryGateway;
import org.apache.hertzbeat.common.observability.model.EntityCanonicalIdentityRegistry;
import org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryRepository;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.apache.hertzbeat.observability.metrics.service.impl.CollectorScopedMetricsQueryServiceImpl;
import org.apache.hertzbeat.observability.traces.service.EntityTraceQueryService;
import org.apache.hertzbeat.warehouse.repository.LogQueryRepository;
import org.apache.hertzbeat.warehouse.repository.MetricQueryRepository;
import org.apache.hertzbeat.warehouse.repository.PromqlMetricQueryRepository;
import org.apache.hertzbeat.warehouse.db.GreptimePromqlQueryExecutor;
import org.apache.hertzbeat.warehouse.db.GreptimeQueryGuard;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.store.history.tsdb.HistoryDataReader;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.client.response.MockRestResponseCreators;
import org.springframework.web.client.RestTemplate;

@ExtendWith(MockitoExtension.class)
class OtlpIngestionWorkspaceServiceImplTest {

    private static final String METRIC_PROMQL_GROUP_BY = "sum by (__name__, service_name, service_namespace, "
            + "deployment_environment_name, hertzbeat_entity_id, hertzbeat_entity_type, hertzbeat_entity_name) ";

    private OtlpIngestionWorkspaceServiceImpl otlpIngestionWorkspaceService;

    @Mock
    private EntityTraceQueryService entityTraceQueryService;

    @Mock
    private ObservabilityWorkspaceQueryGateway workspaceQueryGateway;

    @Mock
    private MetricQueryRepository metricQueryRepository;

    @Mock
    private MetricInventoryRepository metricInventoryRepository;

    @Mock
    private LogQueryRepository logQueryRepository;

    private ObservabilitySignalIntakeGateway observabilitySignalIntakeGateway;

    private Locale previousLocale;

    @BeforeEach
    void setUp() {
        previousLocale = Locale.getDefault();
        Locale.setDefault(Locale.US);
        observabilitySignalIntakeGateway = new InMemoryObservabilitySignalIntakeGateway();
        otlpIngestionWorkspaceService = new OtlpIngestionWorkspaceServiceImpl(
                entityTraceQueryService,
                workspaceQueryGateway,
                observabilitySignalIntakeGateway,
                new OtlpIngestionGuideFactory(false, 1157, 4317),
                logQueryRepository,
                metricQueryRepository,
                List.of(metricInventoryRepository),
                List.of(),
                List.of(),
                List.of()
        );
        lenient().when(metricInventoryRepository.findMetricNames(
                org.mockito.ArgumentMatchers.any(MetricInventoryRepository.Query.class)))
                .thenReturn(MetricInventoryRepository.Result.success(List.of()));
        lenient().when(workspaceQueryGateway.findEntityById(anyString(), anyLong()))
                .thenAnswer(invocation -> workspaceQueryGateway.findEntityById(invocation.getArgument(1)));
        lenient().when(workspaceQueryGateway.findIdentitiesByEntityId(anyString(), anyLong()))
                .thenAnswer(invocation -> workspaceQueryGateway.findIdentitiesByEntityId(invocation.getArgument(1)));
        lenient().when(entityTraceQueryService.queryRecentTraces(
                        eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID), anyLong(), anyLong(), eq(20)))
                .thenAnswer(invocation -> {
                    org.springframework.data.domain.Page<TraceListItemDto> page =
                            entityTraceQueryService.queryTraceList(
                                    null, invocation.getArgument(1), invocation.getArgument(2), null, false,
                                    null, null, null, 0, invocation.getArgument(3));
                    page.getContent().forEach(OtlpIngestionWorkspaceServiceImplTest::addDefaultWorkspace);
                    return page;
                });
        lenient().when(workspaceQueryGateway.countDistinctBoundEntityIdsByIdentityKeys(
                        eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID), org.mockito.ArgumentMatchers.anySet()))
                .thenAnswer(invocation -> workspaceQueryGateway.countDistinctBoundEntityIdsByIdentityKeys(
                        invocation.getArgument(1)));
        lenient().when(workspaceQueryGateway.findIdentitiesByKeysAndNormalizedValues(
                        eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID),
                        org.mockito.ArgumentMatchers.anySet(), org.mockito.ArgumentMatchers.anySet()))
                .thenAnswer(invocation -> workspaceQueryGateway.findIdentitiesByKeysAndNormalizedValues(
                        invocation.getArgument(1), invocation.getArgument(2)));
        lenient().when(workspaceQueryGateway.findEntitiesByIds(
                        eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID), org.mockito.ArgumentMatchers.anySet()))
                .thenAnswer(invocation -> workspaceQueryGateway.findEntitiesByIds(invocation.getArgument(1)));
        lenient().when(workspaceQueryGateway.countMonitorBindsByEntityId(
                        eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID), anyLong()))
                .thenAnswer(invocation -> workspaceQueryGateway.countMonitorBindsByEntityId(invocation.getArgument(1)));
    }

    @AfterEach
    void restoreLocale() {
        Locale.setDefault(previousLocale);
    }

    private void stubRecentLogs(LogEntry... logs) {
        List<LogEntry> scopedLogs = List.of(logs).stream()
                .peek(log -> {
                    Map<String, Object> resource = new LinkedHashMap<>(
                            log.getResource() == null ? Map.of() : log.getResource());
                    addDefaultWorkspace(resource);
                    log.setResource(resource);
                })
                .toList();
        when(logQueryRepository.queryRecentLogs(
                eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID), anyLong(), anyLong(), eq(20)))
                .thenReturn(scopedLogs);
    }

    private static void addDefaultWorkspace(TraceListItemDto trace) {
        if (trace != null) {
            Map<String, String> attributes = new LinkedHashMap<>(
                    trace.getResourceAttributes() == null ? Map.of() : trace.getResourceAttributes());
            attributes.putIfAbsent("hertzbeat.workspace_id", AuthTokenScopes.DEFAULT_WORKSPACE_ID);
            trace.setResourceAttributes(attributes);
        }
    }

    private static void addDefaultWorkspace(Map<String, Object> resource) {
        if (resource != null) {
            resource.putIfAbsent("hertzbeat.workspace_id", AuthTokenScopes.DEFAULT_WORKSPACE_ID);
        }
    }

    private MetricQueryRepository.PromqlRangeQueryResult promqlSuccess(DatasourceQueryData queryData) {
        return new MetricQueryRepository.PromqlRangeQueryResult("Greptime-promql", queryData, null);
    }

    private void stubPromqlQuery(String expr, DatasourceQueryData queryData) {
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                argThat(actualExpr -> expr.equals(actualExpr)),
                anyLong(),
                anyLong(),
                anyString()
        )).thenReturn(promqlSuccess(queryData));
    }

    private void stubAccessibleEntity(long entityId, List<EntityIdentity> identities) {
        ObserveEntity entity = ObserveEntity.builder()
                .id(entityId)
                .workspaceId(AuthTokenScopes.DEFAULT_WORKSPACE_ID)
                .type("service")
                .name("checkout")
                .namespace("commerce")
                .environment("prod")
                .build();
        when(workspaceQueryGateway.findEntityById(AuthTokenScopes.DEFAULT_WORKSPACE_ID, entityId))
                .thenReturn(java.util.Optional.of(entity));
        when(workspaceQueryGateway.findIdentitiesByEntityId(AuthTokenScopes.DEFAULT_WORKSPACE_ID, entityId))
                .thenReturn(identities);
    }

    private static String groupedMetricPromql(String filter) {
        return METRIC_PROMQL_GROUP_BY + "({hertzbeat_workspace_id=\"default\", " + filter + "})";
    }

    private static String groupedMetricPromql(String groupBy, String filter) {
        return "sum by (" + groupBy + ") ({hertzbeat_workspace_id=\"default\", " + filter + "})";
    }

    private static String temporalGroupedMetricPromql(String function, String filter) {
        return METRIC_PROMQL_GROUP_BY + "(" + function
                + "({hertzbeat_workspace_id=\"default\", " + filter + "}[5m]))";
    }

    @ParameterizedTest
    @CsvSource({
            "Greptime-promql, gauge, , ms, sum, raw, ms,",
            "Greptime-promql, gauge, , ms, avg, raw, ms,",
            "Greptime-promql, gauge, , ms, sum, rollup_avg_60, ms,",
            "Greptime-promql, gauge, , By, max, rollup_max_10, By,",
            "Greptime-promql, gauge, , By, sum, rollup_min_10, By,",
            "Greptime-promql, gauge, , By, avg, rollup_sum_10, By,",
            "Greptime-promql, gauge, , By, max, nested_min_20_after_max_10, By,",
            "Greptime-promql, gauge, , By, min, rollup_count_10, 1,",
            "Greptime-promql, gauge, , By, max, nested_min_20_after_count_10, 1,",
            "Greptime-promql, gauge, , By, avg, nested_count_20_after_max_10, 1,",
            "Greptime-promql, gauge, , , max, nested_min_20_after_max_10,,",
            "Greptime-promql, counter, cumulative, By, max, rollup_max_10,,",
            "Prometheus, gauge, , By, max, nested_min_20_after_max_10,,",
            "Greptime-promql, gauge, , ms, count, rollup_avg_60,,",
            "Greptime-promql, gauge, , , sum, rollup_avg_60,,",
            "Prometheus, gauge, , ms, sum, rollup_avg_60,,",
            "Greptime-promql, counter, cumulative, ms, sum, rollup_avg_60,,",
            "Greptime-promql, gauge, , ms, avg, delta, ms, delta",
            "Greptime-promql, gauge, , ms, count, raw,,",
            "Greptime-promql, gauge, , ms, sum, rate,,",
            "Greptime-promql, histogram, cumulative, ms, sum, raw,,",
            "Prometheus, gauge, , ms, sum, raw,,",
            "Greptime-promql, counter, cumulative, {transaction}, sum, raw, {transaction}, cumulative",
            "Greptime-promql, counter, cumulative, {transaction}, sum, increase, {transaction}, increase",
            "Greptime-promql, counter, cumulative, {transaction}, sum, rate, {transaction}/s, rate",
            "Greptime-promql, counter, cumulative, , sum, rate, , rate",
            "Greptime-promql, counter, cumulative, {transaction}, sum, delta,,",
            "Greptime-promql, counter, delta, {transaction}, sum, rate,,",
            "Greptime-promql, counter, cumulative, {transaction}, count, raw,,",
            "Greptime-promql, counter, cumulative, {transaction}, sum, rollup_sum_300,,"
    })
    void returnsDeclaredUnitsAndSemanticsOnlyForCompatibleSamples(String datasource, String instrument,
            String temporality, String declaredUnit, String aggregation, String temporal, String expectedUnit, String semantics) {
        String name = "checkout_latency";
        var time = new DatasourceQueryData.MetricField("__ts__", "time", null);
        var value = new DatasourceQueryData.MetricField("__value__", "number", null);
        var labels = temporal.equals("raw") ? Map.of("__name__", name) : Map.of("service_name", "checkout");
        var schema = new DatasourceQueryData.MetricSchema(List.of(time, value), labels, Map.of("existing", "value"));
        var frame = new DatasourceQueryData.SchemaData(schema, Collections.singletonList(new Object[]{1500L, 47.0}));
        var result = new DatasourceQueryData("otlp-metrics-console", 200, null, List.of(frame));
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(eq("otlp-metrics-console"), anyString(),
                eq(1000L), eq(2000L), anyString())).thenReturn(
                    new MetricQueryRepository.PromqlRangeQueryResult(datasource, result, null));
        lenient().when(metricInventoryRepository.findMetadata(List.of(name))).thenReturn(Map.of(name,
                new OtlpMetricsInventoryDto.Metadata("available", "opentelemetry", "declared", name, instrument,
                        declaredUnit, temporality, null, "unknown", null)));

        var console = otlpIngestionWorkspaceService.getMetricsConsole("team-a", null, null, 1000L, 2000L,
                "checkout", null, null, name, null, null, aggregation, temporal, null, null, null);
        var output = console.getResults().getFrames().getFirst().getSchema();
        var fields = output.getFields();
        assertEquals(expectedUnit, fields.get(1).getUnit());
        assertEquals(semantics, output.getMeta().get("sampleSemantics"));
        boolean gaugeRollup = "gauge".equals(instrument) && (temporal.startsWith("rollup_") || temporal.startsWith("nested_"));
        assertEquals(gaugeRollup ? expectedUnit : null, output.getMeta().get(OtlpMetricsConsoleDto.GAUGE_ROLLUP_UNIT));
        assertEquals("value", output.getMeta().get("existing"));
        assertNull(fields.getFirst().getUnit());
        assertNull(value.getUnit());
    }

    @Test
    void rankedNativePercentileUsesTheSameScopedProjectionAsTheGraph() {
        var empty = new DatasourceQueryData("otlp-metrics-rank", 200, null, List.of());
        var result = new MetricQueryRepository.PromqlRangeQueryResult("Greptime-promql", empty, null);
        when(metricQueryRepository.queryRankPopulation(argThat(expr -> expr.startsWith("histogram_quantile(")
                && expr.contains("hertzbeat_workspace_id=\"team-a\"") && expr.contains("__name__=\"latency_ms\"")),
                eq(60000L), eq(120000L), eq("10s"), eq(513))).thenReturn(result);
        var graph = otlpIngestionWorkspaceService.getBoundedMetricsConsole("team-a", null, null, 60000L, 120000L,
                "checkout", null, null, null, null, null, "latency_ms", null, "team", "histogram_p95", "rank_v1:5:max:desc:raw", "10", null, null);
        assertEquals("rank", graph.getQueryMode());
        assertTrue(graph.getResults().getFrames().isEmpty());
    }

    @ParameterizedTest
    @CsvSource({
            "0020,raw", "0085,raw", "2028,raw", "2029,raw",
            "0020,nested_max_300_after_sum_60", "0085,nested_max_300_after_sum_60",
            "2028,nested_max_300_after_sum_60", "2029,nested_max_300_after_sum_60"
    })
    void rankedPercentileProjectsNativeBucketsWithEscapedLabelValues(String hex, String temporal) {
        long tick = 1_796_524_860_000L;
        String filter = "team=\"exact\",team!=\"never\\u" + hex + "matches\"";
        String excluded = "never" + Character.toString(Integer.parseInt(hex, 16)) + "matches";
        var http = new RestTemplate();
        var server = MockRestServiceServer.bindTo(http).build();
        server.expect(request -> {
            String query = request.getURI().getQuery();
            assertTrue(query.contains("hertzbeat_workspace_id=\"team-a\""));
            assertTrue(query.contains("team=\"exact\""));
            assertTrue(query.contains("team!=\"" + excluded + "\""));
        }).andRespond(request -> MockRestResponseCreators.withSuccess(
                sparsePercentileResponse(request.getURI().getPath(), tick), MediaType.APPLICATION_JSON).createResponse(request));
        var properties = mock(GreptimeProperties.class);
        when(properties.httpEndpoint()).thenReturn("http://greptime");
        try (var guard = new GreptimeQueryGuard(1, Duration.ofSeconds(5), Duration.ofMillis(100))) {
            var repository = new PromqlMetricQueryRepository(List.of(new GreptimePromqlQueryExecutor(properties, http, guard)));
            var workspace = new OtlpIngestionWorkspaceServiceImpl(entityTraceQueryService, workspaceQueryGateway, observabilitySignalIntakeGateway,
                    new OtlpIngestionGuideFactory(false, 1157, 4317), logQueryRepository, repository, List.of(), List.of(), List.of(), List.of());
            var request = new CollectorScopedMetricsQueryService.Request("team-a", null, null, tick, tick + 1000, "checkout", null, null,
                    null, null, null, "latency_ms", filter, "team", "histogram_p95", "rank_v1:5:max:desc:" + temporal, null, null, null);
            var graph = new CollectorScopedMetricsQueryServiceImpl(workspace).query(request);
            assertEquals("rank", graph.getQueryMode());
            var frames = graph.getResults().getFrames();
            assertEquals(1, frames.size());
            var frame = frames.getFirst();
            assertEquals("exact", frame.getSchema().getLabels().get("team"));
            assertEquals(1, frame.getData().size());
            var point = frame.getData().getFirst();
            assertEquals(tick, point[0]);
            assertEquals(128.0, Double.parseDouble(point[1].toString()));
            server.verify();
        }
    }

    private static String sparsePercentileResponse(String path, long tick) {
        if ("/v1/promql".equals(path)) {
            // At scale zero the first bin ends at 128 and contains exactly 95 of the 100 observations.
            return """
                    {"output":[{"records":{"schema":{"column_schemas":[{"name":"team","data_type":"String"},
                    {"name":"greptime_timestamp","data_type":"TimestampMillisecond"},{"name":"hist","data_type":"Struct<histogram>"}]},
                    "rows":[["exact",%d,{"schema":0,"zero_threshold":0,"count_f64":100,"zero_count_f64":0,
                    "positive_span_offsets":[7],"positive_span_lengths":[2],"positive_buckets_f64":[95,5],
                    "negative_span_offsets":[],"negative_span_lengths":[],"negative_buckets_f64":[]}]],"total_rows":1}}]}
                    """.formatted(tick);
        }
        assertEquals("/v1/prometheus/api/v1/query_range", path);
        // The provider's scalar response for the same sparse histogram was 67,108,864.
        return """
                {"status":"success","data":{"resultType":"matrix","result":[{"metric":{"team":"exact","__name__":"latency_ms"},
                "values":[[%d,"67108864.0"]]}]}}
                """.formatted(tick / 1000);
    }

    @Test
    void distributionDeclarationRequiresWorkspaceEvidence() {
        var db = org.mockito.Mockito.mock(GreptimeSqlQueryExecutor.class);
        var service = new OtlpIngestionWorkspaceServiceImpl(entityTraceQueryService, workspaceQueryGateway,
                observabilitySignalIntakeGateway, new OtlpIngestionGuideFactory(false, 1157, 4317),
                logQueryRepository, metricQueryRepository, List.of(metricInventoryRepository), List.of(), List.of(db), List.of());

        assertThrows(org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException.class,
                () -> service.getBoundedMetricsConsole("team-a", null, null, 60_000L, 120_000L, "checkout", null, null,
                        null, null, null, "request_duration_bucket", null, "team", "histogram_p95", "distribution_window", null, "32", null));
        verify(metricInventoryRepository).findReportedMetadata("team-a", "request_duration_bucket");
        verify(metricInventoryRepository, never()).findMetadata(List.of("request_duration_bucket"));
        verifyNoInteractions(db, metricQueryRepository);
    }

    @ParameterizedTest
    @ValueSource(strings = {"as_count", "as_rate"})
    void typeModifierUsesLocalDeclarationsBeforeChoosingTheReader(String modifier) {
        var db = org.mockito.Mockito.mock(GreptimeSqlQueryExecutor.class);
        var service = new OtlpIngestionWorkspaceServiceImpl(entityTraceQueryService, workspaceQueryGateway,
                observabilitySignalIntakeGateway, new OtlpIngestionGuideFactory(false, 1157, 4317),
                logQueryRepository, metricQueryRepository, List.of(metricInventoryRepository), List.of(), List.of(db), List.of());

        var console = service.getBoundedMetricsConsole("team-a", null, null, 60_000L, 120_000L, "checkout", null, null,
                null, null, null, "finished_requests", null, "team", "sum", "rollup_type_v1:" + modifier + ":raw", "10", "32", null);
        assertTrue(console.getResults().getFrames().isEmpty());
        assertEquals("greptime-sql", console.getDatasource());
        verify(metricInventoryRepository).findReportedMetadata("team-a", "finished_requests");
        verify(metricInventoryRepository, never()).findMetadata(List.of("finished_requests"));
        verifyNoInteractions(db, metricQueryRepository);
    }

    private static int countOccurrences(String value, String token) {
        return value.split(java.util.regex.Pattern.quote(token), -1).length - 1;
    }

    private static List<DatasourceQueryData.SchemaData> metricFrames(int count) {
        List<DatasourceQueryData.SchemaData> frames = new ArrayList<>();
        for (int index = 0; index < count; index++) {
            frames.add(new DatasourceQueryData.SchemaData(
                    new DatasourceQueryData.MetricSchema(
                            List.of(
                                    new DatasourceQueryData.MetricField("__ts__", "time", null),
                                    new DatasourceQueryData.MetricField("__value__", "number", null)
                            ),
                            Map.of(
                                    "__name__", "http_server_request_duration_count",
                                    "service_name", "service-" + index
                            ),
                            Map.of()
                    ),
                    Collections.singletonList(new Object[] {1000L, (double) index})
            ));
        }
        return frames;
    }

    @Test
    void overviewAggregatesSignalStatusAndServiceCount() {
        LogEntry logEntry = LogEntry.builder()
                .timeUnixNano(1_710_000_000_000_000_000L)
                .severityText("ERROR")
                .body("checkout failed")
                .traceId("trace-log-1")
                .resource(Map.of("service.name", "checkout", "service.namespace", "commerce"))
                .build();
        TraceListItemDto traceItem = new TraceListItemDto();
        traceItem.setTraceId("trace-1");
        traceItem.setRootSpanName("GET /checkout");
        traceItem.setServiceName("checkout");
        traceItem.setStartTime(1_710_000_000_000L);
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of("service.name", "checkout", "service.namespace", "commerce"),
                System.currentTimeMillis(),
                "checkout_request_latency",
                "gauge",
                "ms",
                42.5,
                Map.of()
        );

        stubRecentLogs(logEntry);
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.eq(0), org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(traceItem), PageRequest.of(0, 20), 1));
        when(workspaceQueryGateway.countDistinctBoundEntityIdsByIdentityKeys(org.mockito.ArgumentMatchers.anySet())).thenReturn(4L);

        OtlpIngestionOverviewDto overview = otlpIngestionWorkspaceService.getOverview();

        assertTrue(overview.getLogs().isActive());
        assertTrue(overview.getTraces().isActive());
        assertTrue(overview.getMetrics().isActive());
        assertEquals(3, overview.getActiveSignalCount());
        assertEquals(1, overview.getRecentServiceCount());
        assertEquals(4L, overview.getBoundEntityCount());
        assertFalse(overview.getRecentEvents().isEmpty());
        assertTrue(overview.getLatestObservedAt() != null && overview.getLatestObservedAt() > 0);
    }

    @Test
    void overviewReportsRealReadinessChecksForCollectorStorageQueryAndGreptime() {
        HistoryDataReader historyDataReader = org.mockito.Mockito.mock(HistoryDataReader.class);
        GreptimeSqlQueryExecutor greptimeSqlQueryExecutor = org.mockito.Mockito.mock(GreptimeSqlQueryExecutor.class);
        OtlpIngestionWorkspaceServiceImpl service = new OtlpIngestionWorkspaceServiceImpl(
                entityTraceQueryService,
                workspaceQueryGateway,
                observabilitySignalIntakeGateway,
                new OtlpIngestionGuideFactory(false, 1157, 4317),
                logQueryRepository,
                metricQueryRepository,
                List.of(metricInventoryRepository),
                List.of(historyDataReader),
                List.of(greptimeSqlQueryExecutor),
                List.of(new GreptimeProperties(true, "127.0.0.1:4001", "http://127.0.0.1:4000", "public", null, null, null))
        );

        stubRecentLogs();
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.eq(0), org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 20), 0));
        when(workspaceQueryGateway.countDistinctBoundEntityIdsByIdentityKeys(org.mockito.ArgumentMatchers.anySet())).thenReturn(0L);
        when(workspaceQueryGateway.countCollectors()).thenReturn(3L);
        when(workspaceQueryGateway.countCollectorsByStatus(org.apache.hertzbeat.common.constants.CommonConstants.COLLECTOR_STATUS_ONLINE))
                .thenReturn(2L);
        when(historyDataReader.isServerAvailable()).thenReturn(true);
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(greptimeSqlQueryExecutor.execute("SELECT 1")).thenReturn(List.of(Map.of("col_0", 1)));

        OtlpIngestionOverviewDto overview = service.getOverview();

        assertEquals(List.of("collector", "storage", "query", "greptime"),
                overview.getReadinessChecks().stream().map(OtlpIngestionOverviewDto.ReadinessCheck::getKey).toList());
        assertTrue(overview.getReadinessChecks().stream().anyMatch(check -> "collector".equals(check.getKey())
                && "warning".equals(check.getStatus())
                && check.getSummary().contains("2 / 3 online")));
        assertTrue(overview.getReadinessChecks().stream().anyMatch(check -> "storage".equals(check.getKey())
                && "success".equals(check.getStatus())
                && check.getSummary().contains("1 / 1 available")));
        assertTrue(overview.getReadinessChecks().stream().anyMatch(check -> "query".equals(check.getKey())
                && "success".equals(check.getStatus())
                && check.getSummary().contains("Metrics, logs, and traces queries are available.")));
        assertTrue(overview.getReadinessChecks().stream().anyMatch(check -> "greptime".equals(check.getKey())
                && "success".equals(check.getStatus())
                && check.getSummary().contains("SQL self-check passed.")));
    }

    @Test
    void overviewUsesLogQueryRepositoryForRecentLogs() {
        LogEntry logEntry = LogEntry.builder()
                .timeUnixNano(1_710_000_000_000_000_000L)
                .severityText("ERROR")
                .body("checkout failed")
                .traceId("trace-log-1")
                .resource(Map.of("service.name", "checkout", "service.namespace", "commerce"))
                .build();

        stubRecentLogs(logEntry);
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.eq(0), org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 20), 0));
        when(workspaceQueryGateway.countDistinctBoundEntityIdsByIdentityKeys(org.mockito.ArgumentMatchers.anySet())).thenReturn(1L);

        OtlpIngestionOverviewDto overview = otlpIngestionWorkspaceService.getOverview();

        assertTrue(overview.getLogs().isActive());
        assertEquals(1, overview.getRecentServiceCount());
        assertEquals("logs", overview.getRecentEvents().getFirst().getSignal());
        verify(logQueryRepository).queryRecentLogs(
                eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID), anyLong(), anyLong(), eq(20));
    }

    @Test
    void guideUsesGreptimeCompatibleEndpointsWhenAvailable() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setScheme("https");
        request.setServerPort(443);
        request.addHeader("X-Forwarded-Host", "demo.hertzbeat.apache.org");
        request.addHeader("X-Forwarded-Proto", "https");
        OtlpIngestionGuideDto guide = otlpIngestionWorkspaceService.getGuide(request);

        assertEquals("OTLP HTTP", guide.getHttpProtocolLabel());
        assertEquals("Authorization", guide.getAuthHeaderName());
        assertEquals("Bearer <api-token>", guide.getAuthHeaderExample());
        assertEquals("demo.hertzbeat.apache.org:4317", guide.getGrpcAuthorityExample());
        assertTrue(guide.getSignals().stream().anyMatch(signal -> "logs".equals(signal.getSignal())
                && "http".equals(signal.getProtocol())
                && "https://demo.hertzbeat.apache.org/api/otlp/v1/logs".equals(signal.getEndpoint())));
        assertTrue(guide.getSignals().stream().anyMatch(signal -> "traces".equals(signal.getSignal())
                && "http".equals(signal.getProtocol())
                && "https://demo.hertzbeat.apache.org/api/otlp/v1/traces".equals(signal.getEndpoint())));
        assertTrue(guide.getSignals().stream().anyMatch(signal -> "metrics".equals(signal.getSignal())
                && "http".equals(signal.getProtocol())
                && "https://demo.hertzbeat.apache.org/api/otlp/v1/metrics".equals(signal.getEndpoint())));
        assertTrue(guide.getSignals().stream().anyMatch(signal -> "logs".equals(signal.getSignal())
                && "grpc".equals(signal.getProtocol())
                && "demo.hertzbeat.apache.org:4317".equals(signal.getEndpoint())));
        assertTrue(guide.getSnippets().stream().anyMatch(snippet -> "java-http".equals(snippet.getKey())
                && snippet.getContent().contains("OTEL_EXPORTER_OTLP_ENDPOINT=https://demo.hertzbeat.apache.org/api/otlp")
                && snippet.getContent().contains("Authorization=Bearer <api-token>")));
        assertTrue(guide.getSnippets().stream().anyMatch(snippet -> "collector-grpc".equals(snippet.getKey())
                && snippet.getContent().contains("endpoint: demo.hertzbeat.apache.org:4317")
                && snippet.getContent().contains("Authorization: \"Bearer <api-token>\"")));
        assertTrue(guide.getSignals().stream().filter(signal -> "grpc".equals(signal.getProtocol()))
                .allMatch(signal -> signal.getNote() == null || !signal.getNote().contains("login token")));
        assertFalse(guide.getSnippets().isEmpty());
    }

    @Test
    void guideUsesBracketedIpv6ForwardedHostWithoutDuplicatingPorts() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setServerPort(8080);
        request.addHeader("Forwarded", "proto=https;host=\"[2001:db8::1]:8443\"");

        OtlpIngestionGuideDto guide = otlpIngestionWorkspaceService.getGuide(request);

        assertEquals("[2001:db8::1]:4317", guide.getGrpcAuthorityExample());
        assertTrue(guide.getSignals().stream().anyMatch(signal -> "metrics".equals(signal.getSignal())
                && "http".equals(signal.getProtocol())
                && "https://[2001:db8::1]:8443/api/otlp/v1/metrics".equals(signal.getEndpoint())));
        assertTrue(guide.getSignals().stream().filter(signal -> "grpc".equals(signal.getProtocol()))
                .allMatch(signal -> "[2001:db8::1]:4317".equals(signal.getEndpoint())));
        assertTrue(guide.getSnippets().stream().anyMatch(snippet -> "collector-http".equals(snippet.getKey())
                && snippet.getContent().contains("endpoint: https://[2001:db8::1]:8443/api/otlp")));
        assertTrue(guide.getSnippets().stream().anyMatch(snippet -> "collector-grpc".equals(snippet.getKey())
                && snippet.getContent().contains("endpoint: [2001:db8::1]:4317")));
    }

    @Test
    void guideBracketsBareIpv6ForwardedHostBeforeAppendingPorts() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setServerPort(8080);
        request.addHeader("X-Forwarded-Proto", "https");
        request.addHeader("X-Forwarded-Host", "2001:db8::2");
        request.addHeader("X-Forwarded-Port", "8443");

        OtlpIngestionGuideDto guide = otlpIngestionWorkspaceService.getGuide(request);

        assertEquals("[2001:db8::2]:4317", guide.getGrpcAuthorityExample());
        assertTrue(guide.getSignals().stream().anyMatch(signal -> "logs".equals(signal.getSignal())
                && "http".equals(signal.getProtocol())
                && "https://[2001:db8::2]:8443/api/otlp/v1/logs".equals(signal.getEndpoint())));
        assertTrue(guide.getSignals().stream().filter(signal -> "grpc".equals(signal.getProtocol()))
                .allMatch(signal -> "[2001:db8::2]:4317".equals(signal.getEndpoint())));
        assertTrue(guide.getSnippets().stream().anyMatch(snippet -> "collector-http".equals(snippet.getKey())
                && snippet.getContent().contains("endpoint: https://[2001:db8::2]:8443/api/otlp")));
        assertTrue(guide.getSnippets().stream().anyMatch(snippet -> "collector-grpc".equals(snippet.getKey())
                && snippet.getContent().contains("endpoint: [2001:db8::2]:4317")));
    }

    @Test
    void bindingSummaryCombinesRecentSamplesAndBoundEntities() {
        LogEntry logEntry = LogEntry.builder()
                .resource(Map.of("service.name", "checkout", "service.namespace", "commerce"))
                .build();
        TraceListItemDto traceItem = new TraceListItemDto();
        traceItem.setTraceId("trace-1");
        traceItem.setServiceName("checkout");
        traceItem.setResourceAttributes(Map.of("service.name", "checkout", "deployment.environment.name", "prod"));
        EntityIdentity identity = EntityIdentity.builder()
                .id(10L)
                .entityId(1L)
                .identityKey("service.name")
                .identityValue("checkout")
                .normalizedValue("checkout")
                .priority(90)
                .primaryIdentity(true)
                .build();
        ObserveEntity entity = ObserveEntity.builder()
                .id(1L)
                .type("service")
                .name("checkout")
                .displayName("Checkout Service")
                .namespace("commerce")
                .build();

        stubRecentLogs(logEntry);
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.eq(0), org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(traceItem), PageRequest.of(0, 20), 1));
        when(workspaceQueryGateway.findIdentitiesByKeysAndNormalizedValues(
                org.mockito.ArgumentMatchers.anySet(), org.mockito.ArgumentMatchers.anySet()))
                .thenReturn(List.of(identity));
        when(workspaceQueryGateway.findEntitiesByIds(org.mockito.ArgumentMatchers.anySet())).thenReturn(Map.of(1L, entity));
        when(workspaceQueryGateway.countMonitorBindsByEntityId(1L)).thenReturn(2L);

        OtlpEntityBindingSummaryDto summary = otlpIngestionWorkspaceService.getBindingSummary();

        assertTrue(summary.getCanonicalIdentityKeys().contains("service.name"));
        assertEquals(List.of("checkout"), summary.getRecentServices());
        assertFalse(summary.getRecentIdentitySamples().isEmpty());
        assertEquals(1, summary.getRecentBoundEntities().size());
        assertEquals("checkout", summary.getRecentBoundEntities().getFirst().getPrimaryIdentityValue());
    }

    @Test
    void bindingSummarySurfacesUnboundOtlpServiceAsEntityCandidate() {
        long now = System.currentTimeMillis();
        LogEntry logEntry = LogEntry.builder()
                .timeUnixNano(now * 1_000_000L)
                .resource(Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"
                ))
                .build();
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"
                ),
                now,
                "checkout_request_latency",
                "gauge",
                "ms",
                42.5,
                Map.of("route", "/checkout")
        );

        stubRecentLogs(logEntry);
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.eq(0), org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 20), 0));
        when(workspaceQueryGateway.findIdentitiesByKeysAndNormalizedValues(
                org.mockito.ArgumentMatchers.anySet(), org.mockito.ArgumentMatchers.anySet()))
                .thenReturn(List.of());
        when(workspaceQueryGateway.findEntitiesByIds(org.mockito.ArgumentMatchers.anySet())).thenReturn(Map.of());

        OtlpEntityBindingSummaryDto summary = otlpIngestionWorkspaceService.getBindingSummary();

        assertTrue(summary.getRecentBoundEntities().isEmpty());
        assertEquals(1, summary.getRecentUnboundCandidates().size());
        OtlpEntityBindingSummaryDto.UnboundEntityCandidate candidate =
                summary.getRecentUnboundCandidates().getFirst();
        assertEquals("checkout", candidate.getSuggestedName());
        assertEquals("service", candidate.getSuggestedType());
        assertEquals("commerce", candidate.getNamespace());
        assertEquals("prod", candidate.getEnvironment());
        assertEquals("service.name", candidate.getPrimaryIdentityKey());
        assertEquals("checkout", candidate.getPrimaryIdentityValue());
        assertEquals(List.of("logs", "metrics"), candidate.getSignals());
        assertEquals("checkout", candidate.getCanonicalIdentities().get("service.name"));
        assertEquals("commerce", candidate.getCanonicalIdentities().get("service.namespace"));
    }

    @Test
    void bindingSummaryDoesNotTreatOrdinaryMonitorAsOtlpResourceCandidate() {
        Monitor ordinaryMonitor = Monitor.builder()
                .id(1L)
                .name("checkout-api")
                .app("api")
                .instance("checkout:8080")
                .labels(Map.of(
                        "service.name", "ordinary-checkout",
                        "service.namespace", "commerce"))
                .gmtUpdate(LocalDateTime.now())
                .build();

        stubRecentLogs();
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(0),
                org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 20), 0));
        lenient().when(workspaceQueryGateway.findLatestMonitor()).thenReturn(java.util.Optional.of(ordinaryMonitor));

        OtlpEntityBindingSummaryDto summary = otlpIngestionWorkspaceService.getBindingSummary();

        verify(workspaceQueryGateway, never()).findLatestMonitor();
        assertTrue(summary.getRecentServices().isEmpty());
        assertTrue(summary.getRecentIdentitySamples().isEmpty());
        assertTrue(summary.getRecentUnboundCandidates().isEmpty());
    }

    @Test
    void bindingSummaryIncludesRealOtlpMetricContextWithoutLogsOrTraces() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"),
                System.currentTimeMillis(),
                "checkout_request_latency",
                "gauge",
                "ms",
                42.5,
                Map.of());

        stubRecentLogs();
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(0),
                org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 20), 0));
        when(workspaceQueryGateway.findIdentitiesByKeysAndNormalizedValues(
                org.mockito.ArgumentMatchers.anySet(), org.mockito.ArgumentMatchers.anySet()))
                .thenReturn(List.of());

        OtlpEntityBindingSummaryDto summary = otlpIngestionWorkspaceService.getBindingSummary();

        assertEquals(List.of("checkout"), summary.getRecentServices());
        assertTrue(summary.getRecentIdentitySamples().stream().anyMatch(sample ->
                "service.name".equals(sample.getKey())
                        && "checkout".equals(sample.getValue())
                        && "metrics".equals(sample.getSignal())));
        assertEquals(1, summary.getRecentUnboundCandidates().size());
        assertEquals(List.of("metrics"), summary.getRecentUnboundCandidates().getFirst().getSignals());
    }

    @Test
    void bindingSummaryFiltersNullAndNonOtlpSnapshotsAtGatewayBoundary() {
        ObservabilitySignalIntakeGateway mixedSourceGateway =
                org.mockito.Mockito.mock(ObservabilitySignalIntakeGateway.class);
        OtlpIngestionWorkspaceServiceImpl service = new OtlpIngestionWorkspaceServiceImpl(
                entityTraceQueryService,
                workspaceQueryGateway,
                mixedSourceGateway,
                new OtlpIngestionGuideFactory(false, 1157, 4317),
                logQueryRepository,
                metricQueryRepository,
                List.of(metricInventoryRepository),
                List.of(),
                List.of(),
                List.of());
        TelemetryIdentitySnapshot monitorSnapshot = new TelemetryIdentitySnapshot(
                TelemetryIdentitySnapshot.SOURCE_MONITOR, "metrics", Map.of("service.name", "ordinary-checkout"),
                "ordinary-checkout", null, null, null, null, 1_000L);
        TelemetryIdentitySnapshot otlpSnapshot = new TelemetryIdentitySnapshot(
                TelemetryIdentitySnapshot.SOURCE_OTLP, "metrics", Map.of("service.name", "checkout"),
                "checkout", null, null, null, null, 2_000L);
        List<TelemetryIdentitySnapshot> mixedSnapshots = new ArrayList<>();
        mixedSnapshots.add(null);
        mixedSnapshots.add(monitorSnapshot);
        mixedSnapshots.add(otlpSnapshot);

        stubRecentLogs();
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(0),
                org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 20), 0));
        when(mixedSourceGateway.collectRecentExternalIdentitySnapshots(
                eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID),
                org.mockito.ArgumentMatchers.anyList(), org.mockito.ArgumentMatchers.anyList(),
                org.mockito.ArgumentMatchers.eq(List.of())))
                .thenReturn(mixedSnapshots);
        when(workspaceQueryGateway.findIdentitiesByKeysAndNormalizedValues(
                org.mockito.ArgumentMatchers.anySet(), org.mockito.ArgumentMatchers.anySet()))
                .thenReturn(List.of());

        OtlpEntityBindingSummaryDto summary = service.getBindingSummary();

        assertEquals(List.of("checkout"), summary.getRecentServices());
        assertEquals(1, summary.getRecentUnboundCandidates().size());
        assertEquals("checkout", summary.getRecentUnboundCandidates().getFirst().getSuggestedName());
    }

    @Test
    void overviewMarksMetricsActiveWhenRecentOtlpMetricWasRecorded() {
        long now = System.currentTimeMillis();
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of("service.name", "checkout", "service.namespace", "commerce"),
                now,
                "checkout_request_latency",
                "gauge",
                "ms",
                42.5,
                Map.of("instance", "e2e")
        );
        stubRecentLogs();
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.eq(0), org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 20), 0));
        when(workspaceQueryGateway.countDistinctBoundEntityIdsByIdentityKeys(org.mockito.ArgumentMatchers.anySet())).thenReturn(1L);

        OtlpIngestionOverviewDto overview = otlpIngestionWorkspaceService.getOverview();

        assertTrue(overview.getMetrics().isActive());
        assertEquals(1, overview.getActiveSignalCount());
        assertEquals("OTLP", overview.getMetrics().getIntakeMode());
        assertEquals(1, overview.getRecentServiceCount());
        assertEquals("metrics", overview.getRecentEvents().getFirst().getSignal());
    }

    @Test
    void overviewDoesNotTreatOrdinaryMonitorAsOtlpMetrics() {
        Monitor ordinaryMonitor = Monitor.builder()
                .id(1L)
                .name("checkout-api")
                .app("api")
                .instance("checkout:8080")
                .labels(Map.of("service.name", "ordinary-checkout"))
                .gmtUpdate(LocalDateTime.now())
                .build();
        stubRecentLogs();
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.eq(0), org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 20), 0));
        lenient().when(workspaceQueryGateway.countMonitors()).thenReturn(1L);
        lenient().when(workspaceQueryGateway.findLatestMonitor()).thenReturn(java.util.Optional.of(ordinaryMonitor));
        when(workspaceQueryGateway.countDistinctBoundEntityIdsByIdentityKeys(org.mockito.ArgumentMatchers.anySet())).thenReturn(0L);

        OtlpIngestionOverviewDto overview = otlpIngestionWorkspaceService.getOverview();

        assertFalse(overview.getMetrics().isActive());
        assertEquals(0L, overview.getMetrics().getTotalCount());
        assertNull(overview.getMetrics().getLatestObservedAt());
        assertEquals("OTLP", overview.getMetrics().getIntakeMode());
        assertEquals(0, overview.getActiveSignalCount());
        assertNull(overview.getLatestObservedAt());
        assertEquals(0, overview.getRecentServiceCount());
        assertTrue(overview.getRecentEvents().isEmpty());
        verify(workspaceQueryGateway, never()).countMonitors();
        verify(workspaceQueryGateway, never()).findLatestMonitor();
    }

    @Test
    void overviewUsesOnlyOtlpMetricEvidenceWhenOrdinaryMonitorAlsoExists() {
        long otlpObservedAt = System.currentTimeMillis() - 1_000L;
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of("service.name", "checkout", "service.namespace", "commerce"),
                otlpObservedAt,
                "checkout_request_latency",
                "gauge",
                "ms",
                42.5,
                Map.of()
        );
        Monitor newerOrdinaryMonitor = Monitor.builder()
                .id(1L)
                .name("ordinary-host-check")
                .app("api")
                .instance("host:8080")
                .labels(Map.of("service.name", "ordinary-monitor"))
                .gmtUpdate(LocalDateTime.now())
                .build();
        stubRecentLogs();
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.eq(0), org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 20), 0));
        lenient().when(workspaceQueryGateway.countMonitors()).thenReturn(1L);
        lenient().when(workspaceQueryGateway.findLatestMonitor()).thenReturn(java.util.Optional.of(newerOrdinaryMonitor));
        when(workspaceQueryGateway.countDistinctBoundEntityIdsByIdentityKeys(org.mockito.ArgumentMatchers.anySet())).thenReturn(0L);

        OtlpIngestionOverviewDto overview = otlpIngestionWorkspaceService.getOverview();

        assertTrue(overview.getMetrics().isActive());
        assertEquals(1L, overview.getMetrics().getTotalCount());
        assertEquals(otlpObservedAt, overview.getMetrics().getLatestObservedAt());
        assertEquals("OTLP", overview.getMetrics().getIntakeMode());
        assertEquals(1, overview.getRecentServiceCount());
        assertEquals(1, overview.getRecentEvents().size());
        assertEquals("metrics", overview.getRecentEvents().getFirst().getSignal());
        assertEquals("checkout", overview.getRecentEvents().getFirst().getTitle());
        assertEquals("commerce", overview.getRecentEvents().getFirst().getDetail());
        assertEquals(otlpObservedAt, overview.getRecentEvents().getFirst().getObservedAt());
        verify(workspaceQueryGateway, never()).countMonitors();
        verify(workspaceQueryGateway, never()).findLatestMonitor();
    }

    @Test
    void overviewReportsEmptyOtlpMetricsWhenNoOtlpEvidenceExists() {
        stubRecentLogs();
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.eq(0), org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 20), 0));
        when(workspaceQueryGateway.countDistinctBoundEntityIdsByIdentityKeys(org.mockito.ArgumentMatchers.anySet())).thenReturn(0L);

        OtlpIngestionOverviewDto overview = otlpIngestionWorkspaceService.getOverview();

        assertFalse(overview.getMetrics().isActive());
        assertEquals(0L, overview.getMetrics().getTotalCount());
        assertNull(overview.getMetrics().getLatestObservedAt());
        assertEquals("OTLP", overview.getMetrics().getIntakeMode());
        assertEquals(0, overview.getActiveSignalCount());
        assertNull(overview.getLatestObservedAt());
        assertTrue(overview.getRecentEvents().isEmpty());
    }

    @Test
    void overviewDoesNotMarkMetricsActiveForStaleMonitorOnly() {
        Monitor staleMonitor = Monitor.builder()
                .id(1L)
                .name("stale-checkout")
                .app("api")
                .instance("checkout:8080")
                .gmtUpdate(LocalDateTime.now().minusDays(3))
                .build();
        stubRecentLogs();
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.eq(0), org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 20), 0));
        lenient().when(workspaceQueryGateway.countMonitors()).thenReturn(1L);
        lenient().when(workspaceQueryGateway.findLatestMonitor()).thenReturn(java.util.Optional.of(staleMonitor));
        when(workspaceQueryGateway.countDistinctBoundEntityIdsByIdentityKeys(org.mockito.ArgumentMatchers.anySet())).thenReturn(0L);

        OtlpIngestionOverviewDto overview = otlpIngestionWorkspaceService.getOverview();

        assertFalse(overview.getMetrics().isActive());
        assertEquals(0, overview.getActiveSignalCount());
    }

    @Test
    void overviewIgnoresSelfTelemetrySignals() {
        LogEntry selfLog = LogEntry.builder()
                .timeUnixNano(1_710_000_000_000_000_000L)
                .severityText("INFO")
                .body("internal request")
                .traceId("self-trace")
                .resource(Map.of("service.name", "hertzbeat", "service.namespace", "platform"))
                .build();
        TraceListItemDto selfTrace = new TraceListItemDto();
        selfTrace.setTraceId("self-trace");
        selfTrace.setServiceName("hertzbeat");
        selfTrace.setStartTime(1_710_000_000_000L);
        selfTrace.setResourceAttributes(Map.of("service.name", "hertzbeat"));

        stubRecentLogs(selfLog);
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.eq(0), org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(selfTrace), PageRequest.of(0, 20), 1));
        when(workspaceQueryGateway.countDistinctBoundEntityIdsByIdentityKeys(org.mockito.ArgumentMatchers.anySet())).thenReturn(0L);

        OtlpIngestionOverviewDto overview = otlpIngestionWorkspaceService.getOverview();

        assertFalse(overview.getLogs().isActive());
        assertFalse(overview.getTraces().isActive());
        assertFalse(overview.getMetrics().isActive());
        assertEquals(0, overview.getActiveSignalCount());
        assertEquals(0, overview.getRecentServiceCount());
        assertTrue(overview.getRecentEvents().isEmpty());
    }

    @Test
    void bindingSummaryIgnoresCollectorNoiseWhenCollectingRecentServices() {
        LogEntry collectorLog = LogEntry.builder()
                .resource(Map.of("service.name", "otelcol-contrib", "service.namespace", "observability"))
                .build();
        LogEntry businessLog = LogEntry.builder()
                .resource(Map.of("service.name", "checkout", "service.namespace", "opentelemetry-demo"))
                .build();

        stubRecentLogs(collectorLog, businessLog);
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.eq(0), org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 20), 0));
        when(workspaceQueryGateway.findIdentitiesByKeysAndNormalizedValues(
                org.mockito.ArgumentMatchers.anySet(), org.mockito.ArgumentMatchers.anySet()))
                .thenReturn(List.of());
        when(workspaceQueryGateway.findEntitiesByIds(org.mockito.ArgumentMatchers.anySet())).thenReturn(Map.of());

        OtlpEntityBindingSummaryDto summary = otlpIngestionWorkspaceService.getBindingSummary();

        assertEquals(List.of("checkout"), summary.getRecentServices());
    }

    @Test
    void bindingSummaryRecognizesSeededServiceWhenEntityIdentitiesExist() {
        LogEntry seededLog = LogEntry.builder()
                .timeUnixNano(1_710_000_000_000_000_000L)
                .traceId("trace-linked-demo")
                .spanId("1111222233334444")
                .resource(Map.of(
                        "service.name", "checkout",
                        "service.namespace", "hertzbeat-demo",
                        "deployment.environment.name", "demo"))
                .build();
        TraceListItemDto seededTrace = new TraceListItemDto();
        seededTrace.setTraceId("trace-linked-demo");
        seededTrace.setServiceName("checkout");
        seededTrace.setStartTime(1_710_000_000_000L);
        seededTrace.setResourceAttributes(Map.of(
                "service.name", "checkout",
                "service.namespace", "hertzbeat-demo",
                "deployment.environment.name", "demo"));
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "hertzbeat-demo",
                        "deployment.environment.name", "demo"),
                1_710_000_000_000L,
                "hertzbeat_demo_checkout_latency_ms_milliseconds",
                "gauge",
                "ms",
                103.0,
                Map.of());
        EntityIdentity serviceName = EntityIdentity.builder()
                .id(1L)
                .entityId(4200L)
                .identityType("otel_resource")
                .identityKey("service.name")
                .identityValue("checkout")
                .normalizedValue("checkout")
                .primaryIdentity(true)
                .priority(90)
                .build();
        EntityIdentity serviceNamespace = EntityIdentity.builder()
                .id(2L)
                .entityId(4200L)
                .identityType("otel_resource")
                .identityKey("service.namespace")
                .identityValue("hertzbeat-demo")
                .normalizedValue("hertzbeat-demo")
                .priority(30)
                .build();
        EntityIdentity environment = EntityIdentity.builder()
                .id(3L)
                .entityId(4200L)
                .identityType("otel_resource")
                .identityKey("deployment.environment.name")
                .identityValue("demo")
                .normalizedValue("demo")
                .priority(20)
                .build();
        ObserveEntity entity = ObserveEntity.builder()
                .id(4200L)
                .type("service")
                .name("checkout")
                .displayName("Checkout API")
                .namespace("hertzbeat-demo")
                .environment("demo")
                .build();

        stubRecentLogs(seededLog);
        when(entityTraceQueryService.queryTraceList(org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.eq(0), org.mockito.ArgumentMatchers.eq(20)))
                .thenReturn(new PageImpl<>(List.of(seededTrace), PageRequest.of(0, 20), 1));
        when(workspaceQueryGateway.findIdentitiesByKeysAndNormalizedValues(
                argThat(keys -> keys.contains("service.name")
                        && keys.contains("service.namespace")
                        && keys.contains("deployment.environment.name")),
                argThat(values -> values.contains("checkout")
                        && values.contains("hertzbeat-demo")
                        && values.contains("demo"))))
                .thenReturn(List.of(serviceName, serviceNamespace, environment));
        when(workspaceQueryGateway.findEntitiesByIds(Set.of(4200L))).thenReturn(Map.of(4200L, entity));
        when(workspaceQueryGateway.countMonitorBindsByEntityId(4200L)).thenReturn(0L);

        OtlpEntityBindingSummaryDto summary = otlpIngestionWorkspaceService.getBindingSummary();

        assertEquals(List.of("checkout"), summary.getRecentServices());
        assertEquals(1, summary.getRecentBoundEntities().size());
        OtlpEntityBindingSummaryDto.BoundEntity boundEntity = summary.getRecentBoundEntities().getFirst();
        assertEquals(4200L, boundEntity.getEntityId());
        assertEquals("service", boundEntity.getType());
        assertEquals("checkout", boundEntity.getName());
        assertEquals("Checkout API", boundEntity.getDisplayName());
        assertEquals("hertzbeat-demo", boundEntity.getNamespace());
        assertEquals("service.name", boundEntity.getPrimaryIdentityKey());
        assertEquals("checkout", boundEntity.getPrimaryIdentityValue());
        assertTrue(summary.getRecentUnboundCandidates().isEmpty());
    }

    @ParameterizedTest
    @CsvSource({
            "checkout_latency, gauge, , ms, avg, raw, ms,",
            "checkout_latency, gauge, , ms, max, delta, ms, delta",
            "checkout_latency, gauge, , ms, sum, rollup_avg_60, ms,",
            "checkout_latency, gauge, , ms, min, nested_count_60_after_max_10, 1,",
            "checkout_requests, counter, cumulative, {request}, sum, raw, {request}, cumulative",
            "checkout_requests, counter, cumulative, {request}, sum, increase, {request}, increase",
            "checkout_requests, counter, cumulative, {request}, sum, rate, {request}/s, rate",
            "checkout_requests, counter, cumulative, , sum, rate, , rate",
            "checkout_requests, counter, delta, {request}, sum, rate,,",
            "checkout_latency, gauge, , ms, count, raw,,",
            "checkout_latency, gauge, , ms, sum, rate,,",
            "checkout_latency, histogram, cumulative, ms, sum, raw,,",
            "checkout_latency_bucket, histogram, cumulative, ms, sum, raw, 1, cumulative",
            "checkout_latency_count, counter, cumulative, ms, sum, rate, 1/s, rate",
            "checkout_latency_sum, counter, cumulative, ms, sum, increase, ms, increase"
    })
    void metricsConsoleDescribesOnlyCompatibleSamples(String metric, String type, String temporality,
                                                     String unit, String aggregation, String temporal,
                                                     String expectedUnit, String expectedMeaning) {
        var value = new DatasourceQueryData.MetricField("__value__", "number", null);
        var time = new DatasourceQueryData.MetricField("__ts__", "time", null);
        // A temporal function can drop __name__ from an otherwise valid single-metric result.
        var labels = "raw".equals(temporal) ? Map.of("__name__", metric) : Map.of("service_name", "checkout");
        var schema = new DatasourceQueryData.MetricSchema(List.of(time, value), labels, Map.of("existing", "kept"));
        var samples = Collections.singletonList(new Object[] {1_500L, 47.0});
        var frame = new DatasourceQueryData.SchemaData(schema, samples);
        var data = new DatasourceQueryData("otlp-metrics-console", 200, null, List.of(frame));
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(eq("otlp-metrics-console"), anyString(),
                eq(1_000L), eq(2_000L), anyString(), eq(32))).thenReturn(promqlSuccess(data));
        String instrument = metric.startsWith("checkout_latency") ? "checkout.latency" : "checkout.requests";
        lenient().when(metricInventoryRepository.findMetadata(List.of(metric))).thenReturn(Map.of(metric,
                new OtlpMetricsInventoryDto.Metadata("available", "opentelemetry", "declared", instrument, type,
                        unit, temporality, null, "unknown", null)));

        var console = otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                "team-a", null, null, 1_000L, 2_000L, "checkout", null, null, null, null, null,
                metric, null, null, aggregation, temporal, null, "32", null);
        var output = console.getResults().getFrames().getFirst();
        assertEquals(expectedUnit, output.getSchema().getFields().getLast().getUnit());
        assertEquals(expectedMeaning, output.getSchema().getMeta().get("sampleSemantics"));
        assertEquals(expectedMeaning == null ? null : metric, output.getSchema().getMeta().get("sampleMetric"));
        assertEquals("kept", output.getSchema().getMeta().get("existing"));
        assertEquals(labels, output.getSchema().getLabels());
        assertEquals(samples, output.getData());
        assertNull(output.getSchema().getFields().getFirst().getUnit());
        assertNull(value.getUnit());
        assertEquals(1_500L, console.getStats().getLatestObservedAt());
    }

    @Test
    void metricsConsoleKeepsExistingUnitsAndUsesOnlyTheSelectedMetric() {
        var metric = "shipment_count";
        var data = businessMetricData(metric);
        var measured = businessMetricData(metric).getFrames().getFirst();
        measured.getSchema().getFields().getLast().setUnit("kg");
        var empty = businessMetricData(metric).getFrames().getFirst();
        empty.setData(List.of());
        var unrelated = businessMetricData("another_series").getFrames().getFirst();
        data.setFrames(List.of(data.getFrames().getFirst(), measured, empty, unrelated));
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(eq("otlp-metrics-console"), anyString(),
                eq(1_000L), eq(2_000L), anyString())).thenReturn(promqlSuccess(data));
        when(metricInventoryRepository.findMetadata(List.of(metric))).thenReturn(Map.of(metric,
                new OtlpMetricsInventoryDto.Metadata("available", "opentelemetry", "declared", "shipment.count",
                        "counter", "g", "cumulative", null, "unknown", null)));

        var console = otlpIngestionWorkspaceService.getMetricsConsole("team-a", null, null, 1_000L, 2_000L,
                "checkout", null, null, metric, null, null, "sum", "raw", null, null, null);
        var frames = console.getResults().getFrames();
        assertEquals("g", frames.get(0).getSchema().getFields().getLast().getUnit());
        assertEquals("kg", frames.get(1).getSchema().getFields().getLast().getUnit());
        assertEquals(empty, frames.get(2));
        assertEquals(unrelated, frames.get(3));
        verify(metricInventoryRepository).findMetadata(List.of(metric));
    }

    @ParameterizedTest
    @CsvSource({"Prometheus, declared", "Greptime-promql, inferred", "Greptime-promql, unavailable"})
    void metricsConsoleLeavesUnconfirmedSamplesUnchanged(String datasource, String quality) {
        String name = "shop_temperature";
        var data = businessMetricData(name);
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(eq("otlp-metrics-console"), anyString(),
                eq(1_000L), eq(2_000L), anyString()))
                .thenReturn(new MetricQueryRepository.PromqlRangeQueryResult(datasource, data, null));
        if ("Greptime-promql".equals(datasource)) {
            var metadata = "unavailable".equals(quality) ? OtlpMetricsInventoryDto.Metadata.unavailable()
                    : new OtlpMetricsInventoryDto.Metadata("available", "opentelemetry", quality, "shop.temperature",
                            "gauge", "Cel", null, null, "unknown", null);
            when(metricInventoryRepository.findMetadata(List.of(name))).thenReturn(Map.of(name, metadata));
        }

        var console = otlpIngestionWorkspaceService.getMetricsConsole("team-a", null, null, 1_000L, 2_000L,
                "checkout", null, null, name, null, null, "sum", "raw", null, null, null);
        assertEquals(data, console.getResults());
        if ("Prometheus".equals(datasource)) {
            verify(metricInventoryRepository, never()).findMetadata(org.mockito.ArgumentMatchers.anyList());
        }
    }

    @Test
    void metricsConsoleBuildsDefaultPromqlFromResolvedServiceContext() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"
                ),
                2_000L,
                "http_server_request_duration_count",
                "sum",
                "1",
                14.0,
                Map.of()
        );
        EntityIdentity serviceName = EntityIdentity.builder()
                .entityId(42L)
                .identityKey("service.name")
                .identityValue("checkout")
                .build();
        EntityIdentity serviceNamespace = EntityIdentity.builder()
                .entityId(42L)
                .identityKey("service.namespace")
                .identityValue("commerce")
                .build();
        ObserveEntity entity = ObserveEntity.builder()
                .id(42L)
                .name("checkout-api")
                .displayName("Checkout API")
                .build();

        when(workspaceQueryGateway.findEntityById(AuthTokenScopes.DEFAULT_WORKSPACE_ID, 42L))
                .thenReturn(java.util.Optional.of(entity));
        when(workspaceQueryGateway.findIdentitiesByEntityId(AuthTokenScopes.DEFAULT_WORKSPACE_ID, 42L))
                .thenReturn(List.of(serviceName, serviceNamespace));
        String checkoutQuery = groupedMetricPromql("__name__=\"http_server_request_duration_count\", "
                + "service_name=\"checkout\", service_namespace=\"commerce\", deployment_environment_name=\"prod\", "
                + "hertzbeat_entity_id=\"42\"");
        stubPromqlQuery(checkoutQuery,
                new DatasourceQueryData(
                        "otlp-metrics-console",
                        200,
                        null,
                        List.of(
                                new DatasourceQueryData.SchemaData(
                                        new DatasourceQueryData.MetricSchema(
                                                List.of(
                                                        new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                        new DatasourceQueryData.MetricField("__value__", "number", null)
                                                ),
                                                Map.of("__name__", "http_server_requests_seconds_count"),
                                                Map.of()
                                        ),
                                        List.of(new Object[] {1000L, 12.0}, new Object[] {2000L, 14.0})
                                )
                        )
                ));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                42L,
                1000L,
                2000L,
                null,
                null,
                null,
                null,
                null,
                null,
                null
        );

        assertEquals("checkout", console.getContext().getServiceName());
        assertEquals("commerce", console.getContext().getServiceNamespace());
        assertEquals("Greptime-promql", console.getDatasource());
        assertEquals("promql", console.getQueryMode());
        assertEquals(checkoutQuery, console.getQuery());
        assertEquals(1, console.getStats().getTotalSeries());
        assertEquals(2000L, console.getStats().getLatestObservedAt());
        assertNotNull(console.getResults());
        verify(metricQueryRepository).queryPromqlRange(
                eq("otlp-metrics-console"),
                argThat(expr -> console.getQuery().equals(expr)),
                anyLong(),
                anyLong(),
                anyString()
        );
    }

    @Test
    void metricsConsoleAddsSafeLabelMatchersFromFilterToGeneratedPromql() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"
                ),
                2_000L,
                "http_server_request_duration_count",
                "sum",
                "1",
                14.0,
                Map.of("span.kind", "server", "http.route", "/checkout/{id}")
        );
        String expectedQuery = groupedMetricPromql("__name__=\"http_server_request_duration_count\", "
                + "service_name=\"checkout\", service_namespace=\"commerce\", deployment_environment_name=\"prod\", "
                + "span_kind=\"server\", http_route=~\"/checkout.*\", "
                + "hertzbeat_collector_id=\"collector-east\"");
        DatasourceQueryData emptyQueryData = new DatasourceQueryData("otlp-metrics-console", 200, null, List.of());
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> promqlSuccess(emptyQueryData));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                null,
                "span.kind=\"server\" and http.route=~\"/checkout.*\" "
                        + "and hertzbeat_collector_id=\"collector-east\"",
                null,
                null
        );

        assertEquals(expectedQuery, console.getQuery());
        verify(metricQueryRepository).queryPromqlRange(
                eq("otlp-metrics-console"),
                eq(expectedQuery),
                anyLong(),
                anyLong(),
                anyString()
        );
    }

    @ParameterizedTest
    @CsvSource({
            "http_duration_seconds_bucket,,le",
            "http_duration_seconds_bucket,http_route,http_route|le",
            "http_duration_seconds_bucket,le,le",
            "http_duration_seconds_count,,",
            "http_duration_seconds_sum,http_route,http_route"
    })
    void boundedMetricsConsolePreservesHistogramThresholdGrouping(String metric, String groupBy, String extraLabels) {
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"), anyString(), eq(1_000L), eq(2_000L), eq("30s"), eq(32)))
                .thenReturn(promqlSuccess(new DatasourceQueryData("otlp-metrics-console", 200, null, List.of())));
        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                "checkout", "commerce", "prod", null, null, null,
                metric, null, groupBy, "sum", "raw", "30", "32", null);
        String labels = extraLabels == null ? "" : extraLabels.replace("|", ", ");
        String expected = groupedMetricPromql((groupBy == null || groupBy.isBlank())
                        ? (labels.isEmpty() ? "" : labels + ", ")
                        + "__name__, service_name, service_namespace, deployment_environment_name, "
                        + "hertzbeat_entity_id, hertzbeat_entity_type, hertzbeat_entity_name"
                        : (labels.isEmpty() ? "" : labels + ", ") + "__name__",
                "__name__=\"" + metric + "\", service_name=\"checkout\", service_namespace=\"commerce\", "
                        + "deployment_environment_name=\"prod\"");
        assertEquals(expected, console.getQuery());
    }

    @Test
    void scalarRollupInspectionUsesThePublicRequestWhileSeriesGroupingUsesAllNativeTags() {
        var db = org.mockito.Mockito.mock(GreptimeSqlQueryExecutor.class);
        var service = new OtlpIngestionWorkspaceServiceImpl(entityTraceQueryService, workspaceQueryGateway,
                observabilitySignalIntakeGateway, new OtlpIngestionGuideFactory(false, 1157, 4317),
                logQueryRepository, metricQueryRepository, List.of(metricInventoryRepository), List.of(), List.of(db), List.of());
        List<Map<String, Object>> columns = List.of(
                Map.of("column_name", "greptime_timestamp", "semantic_type", "TIMESTAMP", "data_type", "timestamp(3)"),
                Map.of("column_name", "greptime_value", "semantic_type", "FIELD", "data_type", "double"),
                Map.of("column_name", "hertzbeat_workspace_id", "semantic_type", "TAG", "data_type", "string"),
                Map.of("column_name", "peer_only_dimension", "semantic_type", "TAG", "data_type", "string"));
        when(db.executeStrict(anyString())).thenReturn(columns, List.of());
        String control = "rollup_v2:{\"mode\":\"fixed\",\"aggregation\":\"avg\",\"intervalSeconds\":60}";
        var console = service.getBoundedMetricsConsole(AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null,
                60000L, 120000L, "checkout", "commerce", "prod", null, null, null, "gauge",
                null, "team", "sum", control, null, "32", null);
        assertEquals("rollup", console.getQueryMode());
        assertFalse(console.getQuery().contains("peer_only_dimension"));
        assertEquals(control, org.apache.hertzbeat.common.util.JsonUtil.fromJson(console.getQuery(), Map.class).get("temporalAggregation"));
        verify(db).executeStrict(argThat(sql -> sql.startsWith("WITH samples") && sql.contains("peer_only_dimension")));
    }

    @Test
    void explicitMetricGroupingCollapsesEntityIdentityAfterProtectedSelection() {
        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                "checkout", "commerce", "prod", null, null, null,
                "http_duration_seconds_count", "http_route:/checkout", "http_route",
                "sum", "raw", "30", "32", null);
        assertEquals(groupedMetricPromql("http_route, __name__",
                "__name__=\"http_duration_seconds_count\", service_name=\"checkout\", "
                        + "service_namespace=\"commerce\", deployment_environment_name=\"prod\", "
                        + "http_route=\"/checkout\""), console.getQuery());
    }

    @ParameterizedTest
    @ValueSource(strings = {"a,b", "  padded  ", "quote\",comma", "path\\part", "line\nnext", "", "   "})
    void metricEqualityPreservesExactQuotedDiscoveredValues(String value) {
        String literal = org.apache.hertzbeat.common.util.JsonUtil.toJson(value);
        var console = otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                "checkout", "commerce", "prod", null, null, null,
                "http_duration_seconds_count", "http_route=" + literal + ",http_method=GET",
                null, "sum", "raw", "30", "32", null);
        assertTrue(console.getQuery().contains("http_route=" + literal));
        assertTrue(console.getQuery().contains("http_method=\"GET\""));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "broken", "http_route=\"/checkout\" and broken", "http_route ~~ /checkout",
            "http_route=\"bad\\q\"", "http_route=/checkout,", ",http_route=/checkout",
            "http_route=/checkout,,http_method=GET", "http_route in (/checkout,)"
    })
    void boundedMetricsConsoleRejectsMalformedFilterClauses(String filter) {
        assertThrows(org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException.class,
                () -> otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                        AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                        "checkout", "commerce", "prod", null, null, null,
                        "http_duration_seconds_count", filter, null, "sum", "raw", "30", "32", null));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "http_route=\"/checkout\"", "http_route!=\"/other\"", "http_route=~\"/checkout.*\"",
            "http_route!~\"/other.*\"", "http_route in (\"/checkout\", \"/pay\")",
            "http_route not in (\"/other\")", "http_route contains \"checkout\"",
            "http_route not contains \"other\"", "http_route exists", "http_route not exists"
    })
    void boundedMetricsConsoleRetainsValidFiltersAndDedicatedIdentity(String filter) {
        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                "checkout", "commerce", "prod", null, null, null,
                "http_duration_seconds_count", filter, null, "sum", "raw", "30", "32", null);
        assertEquals(1, countOccurrences(console.getQuery(), "service_name="));
        assertTrue(console.getQuery().contains("service_name=\"checkout\""));
        assertTrue(console.getQuery().contains("http_route"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "service_name=\"other\"", "service_name in (\"other\")",
            "service_name not exists", "service_name contains \"other\"",
            "hertzbeat_workspace_id=\"other\"", "__name__!=\"http_duration_seconds_count\""
    })
    void boundedMetricsConsoleRejectsFiltersThatConflictWithLockedScope(String filter) {
        assertThrows(org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException.class,
                () -> otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                        AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                        "checkout", "commerce", "prod", null, null, null,
                        "http_duration_seconds_count", filter, null, "sum", "raw", "30", "32", null));
        verify(metricQueryRepository, never()).hasPromqlExecutor();
    }

    @ParameterizedTest
    @CsvSource({
            "http_route=/check*,http_route=~\"^/check.*$\"",
            "http_route=*/checkout,http_route=~\"^.*/checkout$\"",
            "http_route=*check*,http_route=~\"^.*check.*$\"",
            "http_route!=/other*,http_route!~\"^/other.*$\""
    })
    void boundedMetricsConsoleExpandsUnquotedWildcardValues(String filter, String expectedMatcher) {
        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                "checkout", "commerce", "prod", null, null, null,
                "http_duration_seconds_count", filter, null, "sum", "raw", "30", "32", null);
        assertTrue(console.getQuery().contains(expectedMatcher));
    }

    @Test
    void boundedMetricsConsoleKeepsQuotedWildcardAsAnExactLiteral() {
        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                "checkout", "commerce", "prod", null, null, null,
                "http_duration_seconds_count", "http_route=\"/literal*\"",
                null, "sum", "raw", "30", "32", null);
        assertTrue(console.getQuery().contains("http_route=\"/literal*\""));
    }

    @ParameterizedTest
    @CsvSource({
            "http_route:/checkout,http_route=\"/checkout\"",
            "http_route:/check*,http_route=~\"^/check.*$\"",
            "http_route:\"/checkout path\",http_route=\"/checkout path\"",
            "NOT http_route:/other,http_route!=\"/other\"",
            "!http_route:/other*,http_route!~\"^/other.*$\""
    })
    void boundedMetricsConsoleAcceptsBoundedDatadogColonAndExclusion(String filter, String matcher) {
        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                "checkout", "commerce", "prod", null, null, null,
                "http_duration_seconds_count", filter, null, "sum", "raw", "30", "32", null);
        assertTrue(console.getQuery().contains(matcher));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "service_name:other", "NOT service_name:checkout", "!hertzbeat_workspace_id:default",
            "NOT broken", "http_route:/checkout OR ", "(http_route:/checkout OR http_method:GET)",
            "http_route:/checkout) OR http_method:GET"
    })
    void boundedMetricsConsoleRejectsUnsafeOrUnsupportedDatadogFilter(String filter) {
        assertThrows(org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException.class,
                () -> otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                        AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                        "checkout", "commerce", "prod", null, null, null,
                        "http_duration_seconds_count", filter, null, "sum", "raw", "30", "32", null));
        verify(metricQueryRepository, never()).hasPromqlExecutor();
    }

    @Test
    void boundedMetricsConsoleAcceptsEquivalentLockedColonMatcherOnce() {
        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                "checkout", "commerce", "prod", null, null, null,
                "http_duration_seconds_count", "service_name:checkout", null, "sum", "raw", "30", "32", null);
        assertEquals(1, countOccurrences(console.getQuery(), "service_name=\"checkout\""));
    }

    @Test
    void boundedMetricsConsoleUnionsCrossLabelOrWithinTheLockedScope() {
        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                "checkout", "commerce", "prod", null, null, null,
                "http_duration_seconds_count", "http_route:/checkout OR http_method:GET", null,
                "sum", "raw", "30", "32", null);
        String query = console.getQuery();
        assertTrue(query.contains("http_route=\"/checkout\"} or {"));
        assertTrue(query.contains("http_method=\"GET\"}"));
        assertEquals(2, countOccurrences(query, "hertzbeat_workspace_id=\"default\""));
        assertEquals(2, countOccurrences(query, "service_name=\"checkout\""));
    }

    @Test
    void boundedMetricsConsoleAppliesTemporalAggregationWithinEachOrBranch() {
        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                "checkout", "commerce", "prod", null, null, null,
                "http_duration_seconds_count", "http_route:/checkout OR http_method:GET", null,
                "sum", "rate", "30", "32", null);
        assertTrue(console.getQuery().contains("rate({"));
        assertTrue(console.getQuery().contains("[5m]) or rate({"));
        assertEquals(2, countOccurrences(console.getQuery(), "hertzbeat_workspace_id=\"default\""));
    }

    @Test
    void boundedMetricsConsoleRejectsConflictInAnyOrBranch() {
        assertThrows(org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException.class,
                () -> otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                        AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                        "checkout", "commerce", "prod", null, null, null,
                        "http_duration_seconds_count", "http_route:/checkout OR service_name:other", null,
                        "sum", "raw", "30", "32", null));
        verify(metricQueryRepository, never()).hasPromqlExecutor();
    }

    @Test
    void boundedMetricsConsoleCapsDisjunctionAndTotalClauseCount() {
        for (String filter : List.of(
                String.join(" OR ", java.util.Collections.nCopies(17, "http_route:/checkout")),
                String.join(",", java.util.Collections.nCopies(101, "http_route:/checkout")))) {
            assertThrows(org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException.class,
                    () -> otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                            AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                            "checkout", "commerce", "prod", null, null, null,
                            "http_duration_seconds_count", filter, null,
                            "sum", "raw", "30", "32", null));
        }
        verify(metricQueryRepository, never()).hasPromqlExecutor();
    }

    @ParameterizedTest
    @ValueSource(strings = {"invalid?", "http_route,invalid?", "hertzbeat.invalid?", ",http_route", "http_route,", "http_route,,service_name"})
    void boundedMetricsConsoleRejectsInvalidGroupingWithoutPartialExecution(String groupBy) {
        assertThrows(org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException.class,
                () -> otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                        AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                        "checkout", "commerce", "prod", null, null, null,
                        "http_duration_seconds_bucket", null, groupBy, "sum", "raw", "30", "32", null));
        verify(metricQueryRepository, never()).hasPromqlExecutor();
    }

    @Test
    void boundedMetricsConsolePushesTheSeriesLimitToTheQueryRepository() {
        DatasourceQueryData oversizedQueryData = new DatasourceQueryData(
                "otlp-metrics-console", 200, null, metricFrames(33));
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"), anyString(), eq(1_000L), eq(2_000L), eq("30s"), eq(32)))
                .thenReturn(promqlSuccess(oversizedQueryData));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                "checkout", "commerce", "prod", null, null, null,
                "http_server_request_duration_count", null, null, "sum", "raw", "30", "32", null);

        assertNotNull(console);
        assertEquals(33, console.getResults().getFrames().size());
        assertEquals(33, console.getStats().getTotalSeries());
        verify(metricQueryRepository).queryPromqlRange(
                eq("otlp-metrics-console"), anyString(), eq(1_000L), eq(2_000L), eq("30s"), eq(32));
    }

    @ParameterizedTest
    @ValueSource(strings = {"raw", "rollup_avg_60", "nested_max_120_after_avg_60"})
    void operationAliasesShareOneSpatialAggregationAcrossFilterAlternatives(String temporal) {
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(eq("otlp-metrics-console"), anyString(),
                eq(1_000L), eq(2_000L), eq("60s"), eq(32))).thenReturn(
                        promqlSuccess(new DatasourceQueryData("otlp-metrics-console", 200, null, metricFrames(3))));

        var console = otlpIngestionWorkspaceService.getBoundedMetricsConsole("home", null, null, 1_000L, 2_000L,
                "checkout", "commerce", "prod", "collector-a", "node-a", null, "load",
                "stage:edge OR stage:core OR stage:edge", "team", "sum", temporal, "60", "32", "/files");

        String scope = "{hertzbeat_workspace_id=\"home\", __name__=\"load\", service_name=\"checkout\", "
                + "service_namespace=\"commerce\", deployment_environment_name=\"prod\", "
                + "hertzbeat_collector_id=\"collector-a\", service_instance_id=\"node-a\", ";
        List<String> inputs = new ArrayList<>();
        for (String label : List.of("operation_name", "http_route")) {
            for (String stage : List.of("edge", "core")) {
                String selector = scope + label + "=\"/files\", stage=\"" + stage + "\"}";
                inputs.add("raw".equals(temporal) ? selector : "avg_over_time(" + selector + "[60s])");
            }
        }
        String grouped = "sum by (team, __name__) ((" + String.join(" or ", inputs) + "))";
        String expected = temporal.startsWith("nested_") ? "max_over_time((" + grouped + ")[120s:60s])" : grouped;
        assertEquals(expected, console.getQuery());
        assertEquals("/files", console.getContext().getOperationName());
        assertEquals(3, console.getStats().getNonEmptySeries());
        verify(metricQueryRepository).queryPromqlRange(eq("otlp-metrics-console"), eq(expected),
                eq(1_000L), eq(2_000L), eq("60s"), eq(32));
    }

    @ParameterizedTest
    @CsvSource({"/files, false", "/health, true"})
    void operationScopeRespectsTheExactEndpoint(String endpoint, boolean needsOperationLabel) {
        var console = otlpIngestionWorkspaceService.getBoundedMetricsConsole("home", null, null, 1000L, 2000L,
                "checkout", null, null, null, null, endpoint, "load", null, "team", "sum", "raw", "60", "32", "/files");
        String query = console.getQuery();
        assertEquals(1, countOccurrences(query, "http_route=\"" + endpoint + "\""));
        assertEquals(needsOperationLabel, query.contains("operation_name=\"/files\""));
        assertFalse(query.contains(" or "));
    }

    @Test
    void metricsConsoleTranslatesFriendlyLabelOperatorsToPromqlMatchers() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"
                ),
                2_000L,
                "http_server_request_duration_count",
                "sum",
                "1",
                14.0,
                Map.of("span.kind", "server", "http.route", "/checkout/{id}")
        );
        String expectedQuery = groupedMetricPromql("__name__=\"http_server_request_duration_count\", "
                + "service_name=\"checkout\", service_namespace=\"commerce\", deployment_environment_name=\"prod\", "
                + "span_kind=~\"^(?:server|consumer)$\", http_route=~\".*checkout.*\", "
                + "host_name!~\".*canary.*\", cloud_region!~\"^(?:us-west-1|us-west-2)$\", "
                + "k8s_pod_name=~\".+\", service_instance_id!~\".+\"");
        DatasourceQueryData emptyQueryData = new DatasourceQueryData("otlp-metrics-console", 200, null, List.of());
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> promqlSuccess(emptyQueryData));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                null,
                "span.kind IN ('server', \"consumer\") and http.route CONTAINS checkout "
                        + "and host.name NOT CONTAINS canary and cloud.region NOT IN ('us-west-1', 'us-west-2') "
                        + "and k8s.pod.name EXISTS and service.instance.id NOT EXISTS",
                null,
                null
        );

        assertEquals(expectedQuery, console.getQuery());
        verify(metricQueryRepository).queryPromqlRange(
                eq("otlp-metrics-console"),
                eq(expectedQuery),
                anyLong(),
                anyLong(),
                anyString()
        );
    }

    @Test
    void metricsConsoleAppliesRequestedEntityIdentityAsPromqlResourceMatcher() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod",
                        "hertzbeat.entity_id", "42",
                        "hertzbeat.entity_type", "service"
                ),
                2_000L,
                "http_server_request_duration_count",
                "sum",
                "1",
                14.0,
                Map.of()
        );
        String expectedQuery = groupedMetricPromql("__name__=\"http_server_request_duration_count\", "
                + "service_name=\"checkout\", service_namespace=\"commerce\", deployment_environment_name=\"prod\", "
                + "hertzbeat_entity_id=\"42\", hertzbeat_entity_type=\"service\"");
        DatasourceQueryData emptyQueryData = new DatasourceQueryData("otlp-metrics-console", 200, null, List.of());
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> promqlSuccess(emptyQueryData));
        stubAccessibleEntity(42L, List.of());

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                42L,
                "service",
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                null,
                "hertzbeat.entity_id=\"42\" and hertzbeat.entity_type=\"service\"",
                null,
                null,
                null,
                null,
                null
        );

        assertEquals(42L, console.getContext().getEntityId());
        assertEquals("service", console.getContext().getEntityType());
        assertEquals(expectedQuery, console.getQuery());
        verify(metricQueryRepository).queryPromqlRange(
                eq("otlp-metrics-console"),
                eq(expectedQuery),
                anyLong(),
                anyLong(),
                anyString()
        );
    }

    @Test
    void metricsConsolePrefersEntityIdentitiesOverConflictingRouteContext() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"
                ),
                2_000L,
                "http_server_request_duration_count",
                "sum",
                "1",
                14.0,
                Map.of()
        );
        EntityIdentity serviceName = EntityIdentity.builder()
                .entityId(42L)
                .identityKey("service.name")
                .identityValue("checkout")
                .build();
        EntityIdentity serviceNamespace = EntityIdentity.builder()
                .entityId(42L)
                .identityKey("service.namespace")
                .identityValue("commerce")
                .build();
        EntityIdentity environment = EntityIdentity.builder()
                .entityId(42L)
                .identityKey("deployment.environment.name")
                .identityValue("prod")
                .build();
        stubAccessibleEntity(42L, List.of(serviceName, serviceNamespace, environment));
        String checkoutQuery = groupedMetricPromql("__name__=\"http_server_request_duration_count\", "
                + "service_name=\"checkout\", service_namespace=\"commerce\", deployment_environment_name=\"prod\", "
                + "hertzbeat_entity_id=\"42\", hertzbeat_entity_type=\"service\"");
        stubPromqlQuery(checkoutQuery,
                new DatasourceQueryData(
                        "otlp-metrics-console",
                        200,
                        null,
                        List.of(
                                new DatasourceQueryData.SchemaData(
                                        new DatasourceQueryData.MetricSchema(
                                                List.of(
                                                        new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                        new DatasourceQueryData.MetricField("__value__", "number", null)
                                                ),
                                                Map.of("__name__", "http_server_requests_seconds_count"),
                                                Map.of()
                                        ),
                                        List.of(new Object[] {1000L, 12.0}, new Object[] {2000L, 14.0})
                                )
                        )
                ));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                42L,
                1_000L,
                2_000L,
                "billing",
                "wrong-namespace",
                "staging",
                null,
                null,
                null,
                null
        );

        assertEquals("checkout", console.getContext().getServiceName());
        assertEquals("commerce", console.getContext().getServiceNamespace());
        assertEquals("prod", console.getContext().getEnvironment());
        assertEquals(checkoutQuery, console.getQuery());
        verify(metricQueryRepository).queryPromqlRange(
                eq("otlp-metrics-console"),
                eq(checkoutQuery),
                anyLong(),
                anyLong(),
                anyString()
        );
    }

    @Test
    void relatedMetricsReturnsServiceAndResourceScopedCandidatesWithoutQueryingPromql() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"
                ),
                2_000L,
                "http.server.duration",
                "histogram",
                "ms",
                14.0,
                Map.of()
        );
        stubAccessibleEntity(42L, List.of());

        OtlpRelatedMetricsDto related = otlpIngestionWorkspaceService.getRelatedMetrics(
                42L,
                "service",
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                "k8s.pod.name=\"checkout-7d9\" and host.name=\"node-a\"",
                null,
                "8"
        );

        assertEquals("backend-related-metrics", related.getSource());
        assertEquals(42L, related.getContext().getEntityId());
        assertEquals("service", related.getContext().getEntityType());
        assertEquals("checkout", related.getContext().getServiceName());
        assertEquals("k8s_pod_name", related.getResourceMatchers().getFirst().getLabel());
        assertTrue(related.getCandidates().stream().anyMatch(candidate ->
                "http_server_duration".equals(candidate.getQuery())
                        && "service".equals(candidate.getSource())
                        && "latency".equals(candidate.getFamily())
                        && "service".equals(candidate.getResourceMatch().get("hertzbeat_entity_type"))));
        assertTrue(related.getCandidates().stream().anyMatch(candidate ->
                "container.cpu.usage".equals(candidate.getQuery())
                        && "pod".equals(candidate.getSource())
                        && candidate.getMatchedLabels().contains("k8s_pod_name")));
        assertTrue(related.getCandidates().stream().anyMatch(candidate ->
                "system.memory.usage".equals(candidate.getQuery())
                        && "host".equals(candidate.getSource())
                        && "node-a".equals(candidate.getResourceMatch().get("host_name"))));
        assertEquals(related.getCandidates().size(), related.getCandidateCount());
    }

    @Test
    void relatedMetricsParsesFriendlyResourceFilterOperators() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"
                ),
                2_000L,
                "http.server.duration",
                "histogram",
                "ms",
                14.0,
                Map.of()
        );
        stubAccessibleEntity(42L, List.of());

        OtlpRelatedMetricsDto related = otlpIngestionWorkspaceService.getRelatedMetrics(
                42L,
                "service",
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                "k8s.pod.name IN ('checkout-7d9', \"checkout-8f1\") and host.name CONTAINS node "
                        + "and cloud.region NOT IN ('us-west-1', 'us-west-2') and service.instance.id EXISTS",
                null,
                "8"
        );

        assertEquals("k8s_pod_name", related.getResourceMatchers().get(0).getLabel());
        assertEquals("=~", related.getResourceMatchers().get(0).getOperator());
        assertEquals("^(?:checkout-7d9|checkout-8f1)$", related.getResourceMatchers().get(0).getValue());
        assertTrue(related.getResourceMatchers().stream().anyMatch(matcher ->
                "host_name".equals(matcher.getLabel())
                        && "=~".equals(matcher.getOperator())
                        && ".*node.*".equals(matcher.getValue())));
        assertTrue(related.getResourceMatchers().stream().anyMatch(matcher ->
                "cloud_region".equals(matcher.getLabel())
                        && "!~".equals(matcher.getOperator())
                        && "^(?:us-west-1|us-west-2)$".equals(matcher.getValue())));
        assertTrue(related.getResourceMatchers().stream().anyMatch(matcher ->
                "service_instance_id".equals(matcher.getLabel())
                        && "=~".equals(matcher.getOperator())
                        && ".+".equals(matcher.getValue())));
        assertTrue(related.getCandidates().stream().anyMatch(candidate ->
                "container.cpu.usage".equals(candidate.getQuery())
                        && candidate.getMatchedLabels().contains("k8s_pod_name")));
        assertTrue(related.getCandidates().stream().anyMatch(candidate ->
                "system.cpu.utilization".equals(candidate.getQuery())
                        && candidate.getMatchedLabels().contains("host_name")));
    }

    @Test
    void relatedMetricsRejectsEveryWorkspaceResourceMatcherBeforeMetricReads() {
        for (String workspaceKey : List.of(
                "workspace_id", "workspace.id", "hertzbeat.workspace_id", "hertzbeat_workspace_id")) {
            assertThrows(IllegalArgumentException.class, () ->
                    otlpIngestionWorkspaceService.getRelatedMetrics(
                            "team-a", null, null, 1_000L, 2_000L, "checkout", "commerce", "prod",
                            workspaceKey + "=\"team-b\"", null, "8"));
        }

        verifyNoInteractions(metricQueryRepository);
        verify(metricInventoryRepository, never()).findMetricNames(
                org.mockito.ArgumentMatchers.any(MetricInventoryRepository.Query.class));
    }

    @Test
    void directMetricsConsoleRejectsComplexPromqlBeforeMetricReads() {
        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                "team-a", null, null, 1_000L, 2_000L, "checkout", "commerce", "prod",
                "sum(rate(http_requests_total[5m]))", null, null, null, null, null, null, null);

        assertEquals("unsupported_query", console.getEmptyStateReason());
        assertEquals("team-a", console.getContext().getWorkspaceId());
        verifyNoInteractions(metricQueryRepository);
        verify(metricInventoryRepository, never()).findMetricNames(
                org.mockito.ArgumentMatchers.any(MetricInventoryRepository.Query.class));
    }

    @Test
    void relatedMetricsReturnsOperationScopedServiceCandidates() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"
                ),
                2_000L,
                "http.server.duration",
                "histogram",
                "ms",
                14.0,
                Map.of()
        );
        stubAccessibleEntity(42L, List.of());

        OtlpRelatedMetricsDto related = otlpIngestionWorkspaceService.getRelatedMetrics(
                42L,
                "service",
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                "k8s.pod.name=\"checkout-7d9\"",
                "POST /checkout",
                "8"
        );

        assertEquals("POST /checkout", related.getOperationName());
        assertEquals("POST /checkout", related.getContext().getOperationName());
        assertTrue(related.getCandidates().stream().anyMatch(candidate ->
                "http_server_duration".equals(candidate.getQuery())
                        && "operation".equals(candidate.getSource())
                        && "latency".equals(candidate.getFamily())
                        && "operation-context".equals(candidate.getReason())
                        && candidate.getMatchedLabels().contains("operation_name")
                        && "POST /checkout".equals(candidate.getResourceMatch().get("operation_name"))
                        && "POST /checkout".equals(candidate.getResourceMatch().get("http_route"))));
    }

    @Test
    void relatedMetricsReportsActualOperationAvailabilityMatcher() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"
                ),
                2_000L,
                "http.server.duration",
                "histogram",
                "ms",
                14.0,
                Map.of()
        );
        stubAccessibleEntity(42L, List.of());
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                anyString(),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> {
            String query = invocation.getArgument(1);
            if (query.contains("__name__=\"http_server_duration\"")
                    && query.contains("http_route=\"POST /checkout\"")
                    && !query.contains("operation_name=\"POST /checkout\"")) {
                return promqlSuccess(new DatasourceQueryData(
                        "otlp-related-metrics",
                        200,
                        null,
                        List.of(new DatasourceQueryData.SchemaData(
                                new DatasourceQueryData.MetricSchema(
                                        List.of(
                                                new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                new DatasourceQueryData.MetricField("__value__", "number", null)
                                        ),
                                        Map.of("__name__", "http_server_duration"),
                                        Map.of()
                                ),
                                Collections.singletonList(new Object[] {2_000L, 14.0})
                        ))
                ));
            }
            return promqlSuccess(new DatasourceQueryData("otlp-related-metrics", 200, null, List.of()));
        });

        OtlpRelatedMetricsDto related = otlpIngestionWorkspaceService.getRelatedMetrics(
                42L,
                "service",
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                null,
                "POST /checkout",
                "8"
        );

        assertFalse(related.getCandidates().isEmpty());
        OtlpRelatedMetricsDto.Candidate candidate = related.getCandidates().getFirst();
        assertEquals("http_server_duration", candidate.getQuery());
        assertEquals("promql-series", candidate.getReason());
        assertTrue(candidate.getMatchedLabels().contains("http_route"));
        assertFalse(candidate.getMatchedLabels().contains("operation_name"));
        assertEquals("POST /checkout", candidate.getResourceMatch().get("http_route"));
        assertFalse(candidate.getResourceMatch().containsKey("operation_name"));
    }

    @Test
    void relatedMetricsFallsBackToServiceAvailabilityWhenOperationLabelsAreAbsent() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"
                ),
                2_000L,
                "http.server.duration",
                "histogram",
                "ms",
                14.0,
                Map.of()
        );
        stubAccessibleEntity(42L, List.of());
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                anyString(),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> {
            String query = invocation.getArgument(1);
            if (query.contains("__name__=\"http_server_duration\"")
                    && query.contains("service_name=\"checkout\"")
                    && query.contains("service_namespace=\"commerce\"")
                    && query.contains("deployment_environment_name=\"prod\"")
                    && !query.contains("operation_name=")
                    && !query.contains("http_route=")) {
                return promqlSuccess(new DatasourceQueryData(
                        "otlp-related-metrics",
                        200,
                        null,
                        List.of(new DatasourceQueryData.SchemaData(
                                new DatasourceQueryData.MetricSchema(
                                        List.of(
                                                new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                new DatasourceQueryData.MetricField("__value__", "number", null)
                                        ),
                                        Map.of("__name__", "http_server_duration"),
                                        Map.of()
                                ),
                                Collections.singletonList(new Object[] {2_000L, 14.0})
                        ))
                ));
            }
            return promqlSuccess(new DatasourceQueryData("otlp-related-metrics", 200, null, List.of()));
        });

        OtlpRelatedMetricsDto related = otlpIngestionWorkspaceService.getRelatedMetrics(
                42L,
                "service",
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                null,
                "POST /checkout",
                "8"
        );

        assertFalse(related.getCandidates().isEmpty());
        OtlpRelatedMetricsDto.Candidate candidate = related.getCandidates().getFirst();
        assertEquals("http_server_duration", candidate.getQuery());
        assertEquals("promql-series", candidate.getReason());
        assertTrue(candidate.getMatchedLabels().contains("service_name"));
        assertTrue(candidate.getMatchedLabels().contains("service_namespace"));
        assertTrue(candidate.getMatchedLabels().contains("deployment_environment_name"));
        assertFalse(candidate.getMatchedLabels().contains("operation_name"));
        assertFalse(candidate.getMatchedLabels().contains("http_route"));
        assertEquals("checkout", candidate.getResourceMatch().get("service_name"));
        assertEquals("commerce", candidate.getResourceMatch().get("service_namespace"));
        assertEquals("prod", candidate.getResourceMatch().get("deployment_environment_name"));
        assertFalse(candidate.getResourceMatch().containsKey("operation_name"));
        assertFalse(candidate.getResourceMatch().containsKey("http_route"));
    }

    @Test
    void relatedMetricsPrefersPromqlAvailableCandidatesWhenExecutorExists() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"
                ),
                2_000L,
                "http.server.duration",
                "histogram",
                "ms",
                14.0,
                Map.of()
        );
        stubAccessibleEntity(42L, List.of());
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                anyString(),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> {
            String query = invocation.getArgument(1);
            if (query.contains("__name__=\"http_server_duration\"")) {
                return promqlSuccess(new DatasourceQueryData(
                        "otlp-related-metrics",
                        200,
                        null,
                        List.of(new DatasourceQueryData.SchemaData(
                                new DatasourceQueryData.MetricSchema(
                                        List.of(
                                                new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                new DatasourceQueryData.MetricField("__value__", "number", null)
                                        ),
                                        Map.of("__name__", "http_server_duration"),
                                        Map.of()
                                ),
                                Collections.singletonList(new Object[] {2_000L, 14.0})
                        ))
                ));
            }
            return promqlSuccess(new DatasourceQueryData("otlp-related-metrics", 200, null, List.of()));
        });

        OtlpRelatedMetricsDto related = otlpIngestionWorkspaceService.getRelatedMetrics(
                42L,
                "service",
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                "k8s.pod.name=\"checkout-7d9\" and host.name=\"node-a\"",
                null,
                "8"
        );

        assertFalse(related.getCandidates().isEmpty());
        assertEquals("http_server_duration", related.getCandidates().getFirst().getQuery());
        assertEquals("promql-series", related.getCandidates().getFirst().getReason());
        verify(metricQueryRepository).queryPromqlRange(
                eq("otlp-related-metrics"),
                argThat(query -> query.contains("__name__=\"http_server_duration\"")
                        && query.contains("service_name=\"checkout\"")
                        && query.contains("service_namespace=\"commerce\"")),
                eq(1_000L),
                eq(2_000L),
                anyString()
        );
    }

    @Test
    void relatedMetricsKeepsResourceSuggestionsWhenPromqlFindsServiceCandidates() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"
                ),
                2_000L,
                "http.server.duration",
                "histogram",
                "ms",
                14.0,
                Map.of()
        );
        stubAccessibleEntity(42L, List.of());
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                anyString(),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> {
            String query = invocation.getArgument(1);
            if (query.contains("__name__=\"http_server_duration\"")) {
                return promqlSuccess(new DatasourceQueryData(
                        "otlp-related-metrics",
                        200,
                        null,
                        List.of(new DatasourceQueryData.SchemaData(
                                new DatasourceQueryData.MetricSchema(
                                        List.of(
                                                new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                new DatasourceQueryData.MetricField("__value__", "number", null)
                                        ),
                                        Map.of("__name__", "http_server_duration"),
                                        Map.of()
                                ),
                                Collections.singletonList(new Object[] {2_000L, 14.0})
                        ))
                ));
            }
            return promqlSuccess(new DatasourceQueryData("otlp-related-metrics", 200, null, List.of()));
        });

        OtlpRelatedMetricsDto related = otlpIngestionWorkspaceService.getRelatedMetrics(
                42L,
                "service",
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                "k8s.pod.name=\"checkout-7d9\" and host.name=\"node-a\"",
                null,
                "8"
        );

        assertTrue(related.getCandidates().stream().anyMatch(candidate ->
                "http_server_duration".equals(candidate.getQuery())
                        && "promql-series".equals(candidate.getReason())));
        assertTrue(related.getCandidates().stream().anyMatch(candidate ->
                "container.cpu.usage".equals(candidate.getQuery())
                        && "pod".equals(candidate.getSource())
                        && "resource-filter".equals(candidate.getReason())
                        && candidate.getMatchedLabels().contains("k8s_pod_name")));
        assertTrue(related.getCandidates().stream().anyMatch(candidate ->
                "system.cpu.utilization".equals(candidate.getQuery())
                        && "host".equals(candidate.getSource())
                        && "resource-filter".equals(candidate.getReason())
                        && candidate.getMatchedLabels().contains("host_name")));
    }

    @Test
    void relatedMetricsDiscoversCandidateNamesFromTypedPersistentInventory() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod"
                ),
                2_000L,
                "stale.intake.metric",
                "gauge",
                "1",
                1.0,
                Map.of()
        );
        stubAccessibleEntity(42L, List.of());
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricInventoryRepository.findMetricNames(
                org.mockito.ArgumentMatchers.any(MetricInventoryRepository.Query.class)))
                .thenReturn(MetricInventoryRepository.Result.success(
                        List.of("rpc_server_duration_milliseconds")));
        when(metricQueryRepository.queryPromqlRange(
                anyString(),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> {
            String query = invocation.getArgument(1);
            if (query.contains("__name__=\"rpc_server_duration_milliseconds\"")) {
                return promqlSuccess(new DatasourceQueryData(
                        "otlp-related-metrics",
                        200,
                        null,
                        List.of(new DatasourceQueryData.SchemaData(
                                new DatasourceQueryData.MetricSchema(
                                        List.of(
                                                new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                new DatasourceQueryData.MetricField("__value__", "number", null)
                                        ),
                                        Map.of("__name__", "rpc_server_duration_milliseconds"),
                                        Map.of()
                                ),
                                Collections.singletonList(new Object[] {2_000L, 7.0})
                        ))
                ));
            }
            return promqlSuccess(new DatasourceQueryData("otlp-related-metrics", 200, null, List.of()));
        });

        OtlpRelatedMetricsDto related = otlpIngestionWorkspaceService.getRelatedMetrics(
                42L,
                "service",
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                null,
                null,
                "8"
        );

        assertFalse(related.getCandidates().isEmpty());
        assertEquals("rpc_server_duration_milliseconds", related.getCandidates().getFirst().getQuery());
        assertEquals("promql-series", related.getCandidates().getFirst().getReason());
        verify(metricInventoryRepository).findMetricNames(argThat(query ->
                "checkout".equals(query.serviceName())
                        && "commerce".equals(query.serviceNamespace())
                        && "prod".equals(query.environment())));
    }

    @Test
    void metricsInventoryReturnsTypedPersistentNamesWithoutWildcardPromql() {
        stubAccessibleEntity(42L, List.of());
        when(metricInventoryRepository.findMetricNames(
                org.mockito.ArgumentMatchers.any(MetricInventoryRepository.Query.class)))
                .thenReturn(MetricInventoryRepository.Result.success(List.of("http_server_duration")));

        OtlpMetricsInventoryDto inventory = otlpIngestionWorkspaceService.getMetricsInventory(
                42L,
                "service",
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                "collector-a",
                "checkout-01",
                "/checkout",
                null,
                "20"
        );

        assertEquals("greptime-inventory", inventory.getSource());
        assertEquals(20, inventory.getLimit());
        assertFalse(inventory.isTruncated());
        assertEquals("http_server_duration", inventory.getItems().getFirst().getMetricName());
        assertEquals("latency", inventory.getItems().getFirst().getFamily());
        verify(metricInventoryRepository).findMetricNames(argThat(query ->
                "checkout".equals(query.serviceName())
                        && "commerce".equals(query.serviceNamespace())
                        && "prod".equals(query.environment())
                        && "collector-a".equals(query.collectorId())
                        && "checkout-01".equals(query.instance())
                        && "/checkout".equals(query.endpoint())
                        && query.start() == 1_000L
                        && query.end() == 2_000L));
        verify(metricQueryRepository, never()).queryPromqlRange(
                eq("otlp-related-metrics-inventory"), anyString(), anyLong(), anyLong(), anyString());
    }

    @Test
    void inventorySearchesAllPersistedWorkspaceMetricsAndProvesTruncation() {
        recordRecentMetricContext();
        when(metricInventoryRepository.findMetricNames(
                org.mockito.ArgumentMatchers.any(MetricInventoryRepository.Query.class)))
                .thenReturn(MetricInventoryRepository.Result.success(List.of("cpu_a", "cpu_b", "cpu_c")));

        OtlpMetricsInventoryDto result = otlpIngestionWorkspaceService.getMetricsInventory(
                "team-a", null, null, 0L, 0L, null, null, null, null, null, null, " CPU_ ", "2");

        assertEquals(2, result.getLimit());
        assertTrue(result.isTruncated());
        assertEquals(List.of("cpu_a", "cpu_b"), result.getItems().stream()
                .map(OtlpMetricsInventoryDto.Item::getMetricName).toList());
        assertEquals(0L, result.getContext().getStart());
        assertEquals(0L, result.getContext().getEnd());
        verify(metricInventoryRepository).findMetricNames(argThat(query ->
                "team-a".equals(query.workspaceId()) && query.serviceName() == null
                        && query.serviceNamespace() == null && query.environment() == null
                        && query.start() == 0L && query.end() == 0L
                        && "CPU_".equals(query.search()) && query.limit() == 3));
    }

    @Test
    void inventoryKeepsPartialAndExplicitNoiseResourceFilters() {
        recordRecentMetricContext();
        when(metricInventoryRepository.findMetricNames(
                org.mockito.ArgumentMatchers.any(MetricInventoryRepository.Query.class)))
                .thenReturn(MetricInventoryRepository.Result.success(List.of()));
        for (String service : List.of("checkout", "otel-collector")) {
            OtlpMetricsInventoryDto result = otlpIngestionWorkspaceService.getMetricsInventory(
                    "team-a", null, null, 100L, 200L, service, null, null, null, null, null, null, null);
            assertEquals(service, result.getContext().getServiceName());
            assertNull(result.getContext().getServiceNamespace());
            assertNull(result.getContext().getEnvironment());
            verify(metricInventoryRepository).findMetricNames(argThat(query -> service.equals(query.serviceName())
                    && query.serviceNamespace() == null && query.environment() == null));
        }
    }

    private void recordRecentMetricContext() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of("hertzbeat.workspace_id", "team-a", "service.name", "checkout",
                        "service.namespace", "commerce", "deployment.environment.name", "prod"),
                1_710_000_000_000L, "http_server_requests_total", "sum", "1", 42.0, Map.of());
    }

    @Test
    void inventoryDistinguishesExactLimitEmptyAndUnavailableWithoutMemoryFallback() {
        when(metricInventoryRepository.findMetricNames(
                org.mockito.ArgumentMatchers.any(MetricInventoryRepository.Query.class)))
                .thenReturn(MetricInventoryRepository.Result.success(List.of("cpu_a", "cpu_b")))
                .thenReturn(MetricInventoryRepository.Result.success(List.of()))
                .thenReturn(MetricInventoryRepository.Result.failure())
                .thenReturn(MetricInventoryRepository.Result.unsupported());
        OtlpMetricsInventoryDto exact = otlpIngestionWorkspaceService.getMetricsInventory(
                "team-a", null, null, 100L, 200L, null, null, null, null, null, null, null, "2");
        assertEquals(2, exact.getItems().size());
        assertFalse(exact.isTruncated());
        OtlpMetricsInventoryDto empty = otlpIngestionWorkspaceService.getMetricsInventory(
                "team-a", null, null, 100L, 200L, null, null, null, null, null, null, null, null);
        assertEquals(100, empty.getLimit());
        assertTrue(empty.getItems().isEmpty());
        assertFalse(empty.isTruncated());
        for (int attempt = 0; attempt < 2; attempt++) {
            assertThrows(org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException.class,
                    () -> otlpIngestionWorkspaceService.getMetricsInventory(
                            "team-a", null, null, 100L, 200L, null, null, null, null, null, null, null, null));
        }
    }

    @Test
    void inventorySchemaIncompatibilityIsAnExplicitUnavailableSubtypeWithoutPayloadLeak() {
        when(metricInventoryRepository.findMetricNames(
                org.mockito.ArgumentMatchers.any(MetricInventoryRepository.Query.class)))
                .thenReturn(MetricInventoryRepository.Result.schemaIncompatible());
        var error = assertThrows(org.apache.hertzbeat.common.support.exception.TelemetryStorageSchemaIncompatibleException.class,
                () -> otlpIngestionWorkspaceService.getMetricsInventory(
                        "team-a", null, null, 100L, 200L, null, null, null, null, null, null, null, null));
        assertTrue(error instanceof org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException);
        assertTrue(error.getMessage().contains("schema incompatible"));
        assertTrue(error.getMessage().contains("workspace isolation"));
    }

    @Test
    void inventoryRejectsInvalidExplicitWindowSearchAndLimitBeforeStorage() {
        for (String limit : List.of("0", "201", "-1", "", "1.5", "not-a-number")) {
            assertThrows(IllegalArgumentException.class, () -> otlpIngestionWorkspaceService.getMetricsInventory(
                    "team-a", null, null, 100L, 200L, null, null, null, null, null, null, null, limit));
        }
        assertThrows(IllegalArgumentException.class, () -> otlpIngestionWorkspaceService.getMetricsInventory(
                "team-a", null, null, 201L, 200L, null, null, null, null, null, null, null, null));
        assertThrows(IllegalArgumentException.class, () -> otlpIngestionWorkspaceService.getMetricsInventory(
                "team-a", null, null, -1L, 200L, null, null, null, null, null, null, null, null));
        assertThrows(IllegalArgumentException.class, () -> otlpIngestionWorkspaceService.getMetricsInventory(
                "team-a", null, null, 100L, 200L, null, null, null, null, null, null, "x".repeat(129), null));
        verify(metricInventoryRepository, never()).findMetricNames(
                org.mockito.ArgumentMatchers.any(MetricInventoryRepository.Query.class));
    }

    @Test
    void metricsConsoleAppliesFilterWhenQueryIsExplicitMetricName() {
        String expectedQuery = groupedMetricPromql("__name__=\"http_server_request_duration_count\", "
                + "service_name=\"checkout\", service_namespace=\"commerce\", deployment_environment_name=\"prod\", "
                + "http_route=\"/checkout\"");
        DatasourceQueryData emptyQueryData = new DatasourceQueryData("otlp-metrics-console", 200, null, List.of());
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> promqlSuccess(emptyQueryData));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                "http.server.request.duration.count",
                "http.route=\"/checkout\"",
                null,
                null
        );

        assertEquals(expectedQuery, console.getQuery());
        verify(metricQueryRepository).queryPromqlRange(
                eq("otlp-metrics-console"),
                eq(expectedQuery),
                anyLong(),
                anyLong(),
                anyString()
        );
    }

    @Test
    void explicitMetricWithoutServiceContextStillCarriesTrustedWorkspaceSelector() {
        recordRecentMetricContext();
        DatasourceQueryData emptyQueryData = new DatasourceQueryData("otlp-metrics-console", 200, null, List.of());
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"), anyString(), anyLong(), anyLong(), anyString()))
                .thenReturn(promqlSuccess(emptyQueryData));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                "team-a", null, null, 1_000L, 2_000L,
                null, null, null, "http_server_requests_total",
                null, null, null, null, null, null, null);

        assertTrue(console.getQuery().contains("__name__=\"http_server_requests_total\""));
        assertNull(console.getContext().getServiceName());
        assertNull(console.getContext().getServiceNamespace());
        assertNull(console.getContext().getEnvironment());
        assertFalse(console.getQuery().contains("service_name="));
        assertEquals(1, countOccurrences(console.getQuery(), "hertzbeat_workspace_id=\"team-a\""));
        verify(metricQueryRepository).queryPromqlRange(
                eq("otlp-metrics-console"),
                argThat(query -> !"http_server_requests_total".equals(query)
                        && query.contains("__name__=\"http_server_requests_total\"")
                        && countOccurrences(query, "hertzbeat_workspace_id=\"team-a\"") == 1),
                anyLong(), anyLong(), anyString());
    }

    @Test
    void metricsConsoleMapsOtelResourceGroupByWhenQueryIsExplicitMetricName() {
        String expectedQuery = groupedMetricPromql(
                "service_version, __name__",
                "__name__=\"hertzbeat_demo_checkout_latency_ms_milliseconds\", "
                        + "service_name=\"checkout\", service_namespace=\"hertzbeat-demo\", "
                        + "deployment_environment_name=\"demo\"");
        DatasourceQueryData emptyQueryData = new DatasourceQueryData("otlp-metrics-console", 200, null, List.of());
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> promqlSuccess(emptyQueryData));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "hertzbeat-demo",
                "demo",
                "hertzbeat_demo_checkout_latency_ms_milliseconds",
                null,
                "service.version",
                null
        );

        assertEquals(expectedQuery, console.getQuery());
        verify(metricQueryRepository).queryPromqlRange(
                eq("otlp-metrics-console"),
                eq(expectedQuery),
                anyLong(),
                anyLong(),
                anyString()
        );
    }

    @Test
    void metricsConsoleMapsCanonicalEntityResourceGroupByWhenQueryIsExplicitMetricName() {
        String expectedQuery = groupedMetricPromql(
                "host_name, k8s_pod_name, cloud_resource_id, __name__",
                "__name__=\"hertzbeat_demo_checkout_latency_ms_milliseconds\", "
                        + "service_name=\"checkout\", service_namespace=\"hertzbeat-demo\", "
                        + "deployment_environment_name=\"demo\"");
        DatasourceQueryData emptyQueryData = new DatasourceQueryData("otlp-metrics-console", 200, null, List.of());
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> promqlSuccess(emptyQueryData));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "hertzbeat-demo",
                "demo",
                "hertzbeat_demo_checkout_latency_ms_milliseconds",
                null,
                "resource:host.name,k8s.pod.name,cloud.resource_id",
                null
        );

        assertEquals(expectedQuery, console.getQuery());
        verify(metricQueryRepository).queryPromqlRange(
                eq("otlp-metrics-console"),
                eq(expectedQuery),
                anyLong(),
                anyLong(),
                anyString()
        );
    }

    @Test
    void metricsConsoleDoesNotDuplicateScopedLabelsFromFilterWhenContextAlreadyProvidesThem() {
        String expectedQuery = groupedMetricPromql("__name__=\"http_server_request_duration_count\", "
                + "service_name=\"checkout\", service_namespace=\"commerce\", deployment_environment_name=\"prod\", "
                + "http_route=\"/checkout\"");
        DatasourceQueryData emptyQueryData = new DatasourceQueryData("otlp-metrics-console", 200, null, List.of());
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> promqlSuccess(emptyQueryData));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                "http.server.request.duration.count",
                "service.name=\"checkout\" and service.namespace=\"commerce\" and http.route=\"/checkout\"",
                null,
                null
        );

        assertEquals(expectedQuery, console.getQuery());
        verify(metricQueryRepository).queryPromqlRange(
                eq("otlp-metrics-console"),
                eq(expectedQuery),
                anyLong(),
                anyLong(),
                anyString()
        );
    }

    @Test
    void metricsConsoleAppliesTemporalAggregationWhenQueryIsSimpleMetricName() {
        String expectedQuery = temporalGroupedMetricPromql("rate", "__name__=\"http_server_request_duration_count\", "
                + "service_name=\"checkout\", service_namespace=\"commerce\", deployment_environment_name=\"prod\", "
                + "http_route=\"/checkout\"");
        DatasourceQueryData emptyQueryData = new DatasourceQueryData("otlp-metrics-console", 200, null, List.of());
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> promqlSuccess(emptyQueryData));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                "http.server.request.duration.count",
                "http.route=\"/checkout\"",
                null,
                null,
                "rate",
                "60",
                null
        );

        assertEquals(expectedQuery, console.getQuery());
        verify(metricQueryRepository).queryPromqlRange(
                eq("otlp-metrics-console"),
                eq(expectedQuery),
                anyLong(),
                anyLong(),
                eq("60s")
        );
    }

    @Test
    void metricsConsoleNestsOuterTimeAggregationAfterScopedInnerSpaceAggregation() {
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"), anyString(), eq(1_000L), eq(2_000L), eq("1800s"), eq(32)))
                .thenReturn(promqlSuccess(new DatasourceQueryData("otlp-metrics-console", 200, null, List.of())));
        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                "checkout", "commerce", "prod", null, null, null,
                "http_duration_seconds_count", null, null, "sum", "nested_max_1800_after_avg_300", "1800", "32", null);
        String query = console.getQuery();
        assertTrue(query.startsWith("max_over_time((sum by ("));
        assertTrue(query.contains("avg_over_time({hertzbeat_workspace_id=\"default\""));
        assertTrue(query.endsWith("[300s])))[1800s:300s])"));

        var percentile = otlpIngestionWorkspaceService.getBoundedMetricsConsole(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1_000L, 2_000L,
                "checkout", "commerce", "prod", null, null, null,
                "http_duration", null, null, "histogram_p95", "nested_max_1800_after_avg_300", "1800", "32", null);
        assertTrue(percentile.getQuery().startsWith("max_over_time((histogram_quantile(0.95, sum by ("));
        assertTrue(percentile.getQuery().contains("avg_over_time({hertzbeat_workspace_id=\"default\""));
        assertTrue(percentile.getQuery().endsWith("[300s]))))[1800s:300s])"));
    }

    @Test
    void metricsConsoleAppliesSeriesLimitToReturnedFramesAndStats() {
        DatasourceQueryData queryData = new DatasourceQueryData(
                "otlp-metrics-console",
                200,
                null,
                List.of(
                        new DatasourceQueryData.SchemaData(
                                new DatasourceQueryData.MetricSchema(
                                        List.of(
                                                new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                new DatasourceQueryData.MetricField("__value__", "number", null)
                                        ),
                                        Map.of("__name__", "http_server_request_duration_count", "service_name", "checkout"),
                                        Map.of()
                                ),
                                Collections.singletonList(new Object[] {1000L, 12.0})
                        ),
                        new DatasourceQueryData.SchemaData(
                                new DatasourceQueryData.MetricSchema(
                                        List.of(
                                                new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                new DatasourceQueryData.MetricField("__value__", "number", null)
                                        ),
                                        Map.of("__name__", "http_server_request_duration_count", "service_name", "billing"),
                                        Map.of()
                                ),
                                Collections.singletonList(new Object[] {1000L, 9.0})
                        )
                )
        );
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenReturn(promqlSuccess(queryData));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                "http.server.request.duration.count",
                null,
                null,
                null,
                null,
                null,
                "1"
        );

        assertEquals(1, console.getResults().getFrames().size());
        assertEquals("checkout", console.getResults().getFrames().get(0).getSchema().getLabels().get("service_name"));
        assertEquals(1, console.getStats().getTotalSeries());
        assertEquals(1, console.getStats().getNonEmptySeries());
    }

    @Test
    void metricsConsoleAppliesDefaultSeriesLimitWhenLimitMissing() {
        DatasourceQueryData queryData = new DatasourceQueryData(
                "otlp-metrics-console",
                200,
                null,
                metricFrames(101)
        );
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenReturn(promqlSuccess(queryData));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                "http.server.request.duration.count",
                null,
                null,
                null,
                null,
                null,
                null
        );

        assertEquals(100, console.getResults().getFrames().size());
        assertEquals(100, console.getStats().getTotalSeries());
        assertEquals("service-99", console.getResults().getFrames().get(99).getSchema().getLabels().get("service_name"));
    }

    @Test
    void metricsConsoleCapsOversizedSeriesLimit() {
        DatasourceQueryData queryData = new DatasourceQueryData(
                "otlp-metrics-console",
                200,
                null,
                metricFrames(101)
        );
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenReturn(promqlSuccess(queryData));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                "http.server.request.duration.count",
                null,
                null,
                null,
                null,
                null,
                "50000"
        );

        assertEquals(100, console.getResults().getFrames().size());
        assertEquals(100, console.getStats().getTotalSeries());
        assertEquals("service-99", console.getResults().getFrames().get(99).getSchema().getLabels().get("service_name"));
    }

    @Test
    void metricsConsoleNormalizesZeroSeriesLimitToDefault() {
        DatasourceQueryData queryData = new DatasourceQueryData(
                "otlp-metrics-console",
                200,
                null,
                metricFrames(101)
        );
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenReturn(promqlSuccess(queryData));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                "http.server.request.duration.count",
                null,
                null,
                null,
                null,
                null,
                "0"
        );

        assertEquals(100, console.getResults().getFrames().size());
        assertEquals(100, console.getStats().getTotalSeries());
    }

    @Test
    void metricsConsoleFallsBackToRecentOtlpMetricContextWhenExplicitContextMissing() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "flagd",
                        "service.namespace", "opentelemetry-demo",
                        "deployment.environment.name", "demo"
                ),
                1_710_000_000_000L,
                "http_server_request_duration_count",
                "sum",
                "1",
                42.0,
                Map.of("http.route", "/flagd.evaluation.v1.Service/ResolveBoolean")
        );

        String flagdQuery = groupedMetricPromql("__name__=\"http_server_request_duration_count\", "
                + "service_name=\"flagd\", service_namespace=\"opentelemetry-demo\", deployment_environment_name=\"demo\"");
        stubPromqlQuery(flagdQuery,
                new DatasourceQueryData(
                        "otlp-metrics-console",
                        200,
                        null,
                        List.of(
                                new DatasourceQueryData.SchemaData(
                                        new DatasourceQueryData.MetricSchema(
                                                List.of(
                                                        new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                        new DatasourceQueryData.MetricField("__value__", "number", null)
                                                ),
                                                Map.of("__name__", "http_server_request_duration_count"),
                                                Map.of()
                                        ),
                                        List.of(new Object[] {1000L, 12.0}, new Object[] {2000L, 14.0})
                                )
                        )
                ));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1000L,
                2000L,
                null,
                null,
                null,
                null,
                null,
                null,
                null
        );

        assertNotNull(console.getContext());
        assertEquals("flagd", console.getContext().getServiceName());
        assertEquals("opentelemetry-demo", console.getContext().getServiceNamespace());
        assertEquals("demo", console.getContext().getEnvironment());
        assertEquals(flagdQuery, console.getQuery());
        assertEquals(1, console.getStats().getTotalSeries());
    }

    @Test
    void metricsConsoleFallsBackToQueryableRecentContextAndNormalizesMetricName() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of("service.name", "quote", "service.namespace", "opentelemetry-demo"),
                2_100L,
                "otel.logs.log_processor.logs",
                "gauge",
                "1",
                1.0,
                Map.of()
        );
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of("service.name", "flagd", "service.namespace", "opentelemetry-demo"),
                2_000L,
                "http.server.request.duration.count",
                "sum",
                "1",
                42.0,
                Map.of("http.route", "/flagd.evaluation.v1.Service/ResolveBoolean")
        );

        stubPromqlQuery(groupedMetricPromql("__name__=\"otel_logs_log_processor_logs\", "
                        + "service_name=\"quote\", service_namespace=\"opentelemetry-demo\""),
                new DatasourceQueryData(
                        "otlp-metrics-console",
                        200,
                        null,
                        List.of()
                ));
        String flagdQueryableQuery = groupedMetricPromql("__name__=\"http_server_request_duration_count\", "
                + "service_name=\"flagd\", service_namespace=\"opentelemetry-demo\"");
        stubPromqlQuery(flagdQueryableQuery,
                new DatasourceQueryData(
                        "otlp-metrics-console",
                        200,
                        null,
                        List.of(
                                new DatasourceQueryData.SchemaData(
                                        new DatasourceQueryData.MetricSchema(
                                                List.of(
                                                        new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                        new DatasourceQueryData.MetricField("__value__", "number", null)
                                                ),
                                                Map.of("__name__", "http_server_request_duration_count"),
                                                Map.of()
                                        ),
                                        List.of(new Object[] {1000L, 12.0}, new Object[] {2000L, 14.0})
                                )
                        )
                ));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1000L,
                2000L,
                null,
                null,
                null,
                null,
                null,
                null,
                null
        );

        assertNotNull(console.getContext());
        assertEquals("flagd", console.getContext().getServiceName());
        assertEquals(flagdQueryableQuery, console.getQuery());
        assertEquals(1, console.getStats().getTotalSeries());
    }

    @Test
    void metricsConsoleFallsBackToRecentExternalTraceContextWhenMetricContextIsOnlyCollectorNoise() {
        when(metricInventoryRepository.findMetricNames(
                org.mockito.ArgumentMatchers.any(MetricInventoryRepository.Query.class)))
                .thenReturn(MetricInventoryRepository.Result.unsupported());
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of("service.name", "otelcol-contrib", "service.namespace", "observability"),
                2_100L,
                "http.server.request.duration.count",
                "sum",
                "1",
                1.0,
                Map.of()
        );
        observabilitySignalIntakeGateway.recordOtlpTraceIntake(
                Map.of(
                        "hertzbeat.workspace_id", AuthTokenScopes.DEFAULT_WORKSPACE_ID,
                        "service.name", "frontend",
                        "service.namespace", "opentelemetry-demo",
                        "deployment.environment.name", "demo"),
                2_200L, "trace-demo-1", "span-demo-1", "GET /", null, Map.of());
        String frontendQuery = groupedMetricPromql("__name__=\"http_server_request_duration_count\", "
                + "service_name=\"frontend\", service_namespace=\"opentelemetry-demo\", "
                + "deployment_environment_name=\"demo\"");
        stubPromqlQuery(frontendQuery,
                new DatasourceQueryData(
                        "otlp-metrics-console",
                        200,
                        null,
                        List.of(
                                new DatasourceQueryData.SchemaData(
                                        new DatasourceQueryData.MetricSchema(
                                                List.of(
                                                        new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                        new DatasourceQueryData.MetricField("__value__", "number", null)
                                                ),
                                                Map.of("__name__", "http_server_request_duration_count"),
                                                Map.of()
                                        ),
                                        List.of(new Object[] {1000L, 12.0}, new Object[] {2000L, 14.0})
                                )
                        )
                ));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1000L,
                2000L,
                null,
                null,
                null,
                null,
                null,
                null,
                null
        );

        assertNotNull(console.getContext());
        assertEquals("frontend", console.getContext().getServiceName());
        assertEquals("opentelemetry-demo", console.getContext().getServiceNamespace());
        assertEquals("demo", console.getContext().getEnvironment());
        assertEquals(frontendQuery, console.getQuery());
        assertEquals(1, console.getStats().getTotalSeries());
    }

    @Test
    void metricsConsoleSkipsWorkspaceInfraServicesAndExporterFailureMetrics() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of("service.name", "jaeger", "service.namespace", "observability"),
                2_300L,
                "otelcol_exporter_send_failed_spans",
                "sum",
                "1",
                3.0,
                Map.of()
        );
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "flagd",
                        "service.namespace", "opentelemetry-demo",
                        "deployment.environment.name", "demo"
                ),
                2_200L,
                "http_server_request_duration_count",
                "sum",
                "1",
                7.0,
                Map.of()
        );

        String expectedFlagdQuery = groupedMetricPromql("__name__=\"http_server_request_duration_count\", "
                + "service_name=\"flagd\", service_namespace=\"opentelemetry-demo\", "
                + "deployment_environment_name=\"demo\"");
        stubPromqlQuery(expectedFlagdQuery,
                new DatasourceQueryData(
                        "otlp-metrics-console",
                        200,
                        null,
                        List.of(
                                new DatasourceQueryData.SchemaData(
                                        new DatasourceQueryData.MetricSchema(
                                                List.of(
                                                        new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                        new DatasourceQueryData.MetricField("__value__", "number", null)
                                                ),
                                                Map.of("__name__", "http_server_request_duration_count"),
                                                Map.of()
                                        ),
                                        List.of(new Object[] {1000L, 6.0}, new Object[] {2000L, 7.0})
                                )
                        )
                ));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1000L,
                2000L,
                null,
                null,
                null,
                null,
                null,
                null,
                null
        );

        assertNotNull(console.getContext());
        assertEquals("flagd", console.getContext().getServiceName());
        assertEquals(expectedFlagdQuery, console.getQuery());
        assertEquals(1, console.getStats().getTotalSeries());
    }

    @Test
    void metricsConsoleDoesNotFallBackToContextWideQueryWhenNamedCandidatesAreEmpty() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "storefront",
                        "deployment.environment.name", "demo"
                ),
                2_000L,
                "rpc_server_duration_milliseconds",
                "histogram",
                "ms",
                0.0,
                Map.of()
        );

        String namedQuery = groupedMetricPromql("__name__=\"rpc_server_duration_milliseconds\", "
                + "service_name=\"checkout\", service_namespace=\"storefront\", "
                + "deployment_environment_name=\"demo\"");
        DatasourceQueryData emptyQueryData = new DatasourceQueryData(
                "otlp-metrics-console",
                200,
                null,
                List.of()
        );
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> {
            String actualQuery = invocation.getArgument(1, String.class);
            assertTrue(actualQuery.contains("__name__=\""));
            return promqlSuccess(emptyQueryData);
        });

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "storefront",
                "demo",
                null,
                null,
                null,
                null
        );

        assertEquals(namedQuery, console.getQuery());
        assertEquals(0, console.getStats().getTotalSeries());
        verify(metricQueryRepository, never()).queryPromqlRange(
                eq("otlp-metrics-console"),
                argThat(query -> query != null && query.contains("({service_name=\"checkout\"")),
                anyLong(),
                anyLong(),
                anyString()
        );
    }

    @Test
    void metricsConsoleTriesCommonServiceMetricBeforeNoisyRecentNames() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "hertzbeat-demo",
                        "deployment.environment.name", "demo"
                ),
                2_000L,
                "postgresql_backends",
                "gauge",
                "1",
                1.0,
                Map.of()
        );

        String rpcQuery = groupedMetricPromql("__name__=\"rpc_server_duration_milliseconds\", "
                + "service_name=\"checkout\", service_namespace=\"hertzbeat-demo\", "
                + "deployment_environment_name=\"demo\"");
        DatasourceQueryData emptyQueryData = new DatasourceQueryData(
                "otlp-metrics-console",
                200,
                null,
                List.of()
        );
        DatasourceQueryData rpcQueryData = new DatasourceQueryData(
                "otlp-metrics-console",
                200,
                null,
                List.of(
                        new DatasourceQueryData.SchemaData(
                                new DatasourceQueryData.MetricSchema(
                                        List.of(
                                                new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                new DatasourceQueryData.MetricField("__value__", "number", null)
                                        ),
                                        Map.of("__name__", "rpc_server_duration_milliseconds"),
                                        Map.of("service_name", "checkout")
                                ),
                                List.of(new Object[] {1_000L, 92.0}, new Object[] {2_000L, 118.0})
                        )
                )
        );
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> {
            String actualQuery = invocation.getArgument(1, String.class);
            DatasourceQueryData queryData = rpcQuery.equals(actualQuery) ? rpcQueryData : emptyQueryData;
            return promqlSuccess(queryData);
        });

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "hertzbeat-demo",
                "demo",
                null,
                null,
                null,
                null
        );

        assertEquals(rpcQuery, console.getQuery());
        assertEquals(1, console.getStats().getTotalSeries());
    }

    @Test
    void metricsConsoleKeepsDemoEntityLabelsInDefaultQuery() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "hertzbeat-demo",
                        "deployment.environment.name", "demo",
                        "hertzbeat.entity_id", "4200",
                        "hertzbeat.entity_type", "service",
                        "hertzbeat.entity_name", "Checkout API"
                ),
                2_000L,
                "rpc_server_duration",
                "histogram",
                "ms",
                118.0,
                Map.of()
        );

        String rpcQuery = groupedMetricPromql("__name__=\"rpc_server_duration_milliseconds\", "
                + "service_name=\"checkout\", service_namespace=\"hertzbeat-demo\", "
                + "deployment_environment_name=\"demo\"");
        DatasourceQueryData emptyQueryData = new DatasourceQueryData(
                "otlp-metrics-console",
                200,
                null,
                List.of()
        );
        DatasourceQueryData rpcQueryData = new DatasourceQueryData(
                "otlp-metrics-console",
                200,
                null,
                List.of(
                        new DatasourceQueryData.SchemaData(
                                new DatasourceQueryData.MetricSchema(
                                        List.of(
                                                new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                new DatasourceQueryData.MetricField("__value__", "number", null)
                                        ),
                                        Map.of(
                                                "__name__", "rpc_server_duration_milliseconds",
                                                "service_name", "checkout",
                                                "hertzbeat_entity_id", "4200",
                                                "hertzbeat_entity_type", "service",
                                                "hertzbeat_entity_name", "Checkout API"
                                        ),
                                        Map.of()
                                ),
                                List.of(new Object[] {1_000L, 92.0}, new Object[] {2_000L, 118.0})
                        )
                )
        );
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> {
            String actualQuery = invocation.getArgument(1, String.class);
            DatasourceQueryData queryData = rpcQuery.equals(actualQuery) ? rpcQueryData : emptyQueryData;
            return promqlSuccess(queryData);
        });

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "hertzbeat-demo",
                "demo",
                null,
                null,
                null,
                null
        );

        assertEquals(rpcQuery, console.getQuery());
        assertEquals("4200", console.getResults().getFrames().getFirst().getSchema().getLabels().get("hertzbeat_entity_id"));
        assertEquals("service", console.getResults().getFrames().getFirst().getSchema().getLabels().get("hertzbeat_entity_type"));
        assertEquals("Checkout API", console.getResults().getFrames().getFirst().getSchema().getLabels().get("hertzbeat_entity_name"));
    }

    @Test
    void metricsConsoleFindsRecentNonEmptyMetricAcrossBurstOfEmptyMetrics() {
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "storefront",
                        "deployment.environment.name", "demo"
                ),
                2_000L,
                "hertzbeat_demo_checkout_latency_ms_milliseconds",
                "gauge",
                "1",
                92.0,
                Map.of("http.route", "/checkout")
        );
        for (int i = 0; i < 20; i++) {
            observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                    Map.of(
                            "service.name", "checkout",
                            "service.namespace", "storefront",
                            "deployment.environment.name", "demo"
                    ),
                    2_001L + i,
                    "legacy_empty_" + i + "_count",
                    "sum",
                    "1",
                    0.0,
                    Map.of()
            );
        }

        String demoQuery = groupedMetricPromql("__name__=\"hertzbeat_demo_checkout_latency_ms_milliseconds\", "
                + "service_name=\"checkout\", service_namespace=\"storefront\", "
                + "deployment_environment_name=\"demo\"");
        DatasourceQueryData emptyQueryData = new DatasourceQueryData(
                "otlp-metrics-console",
                200,
                null,
                List.of()
        );
        DatasourceQueryData demoQueryData = new DatasourceQueryData(
                        "otlp-metrics-console",
                        200,
                        null,
                        List.of(
                                new DatasourceQueryData.SchemaData(
                                        new DatasourceQueryData.MetricSchema(
                                                List.of(
                                                        new DatasourceQueryData.MetricField("__ts__", "time", null),
                                                        new DatasourceQueryData.MetricField("__value__", "number", null)
                                                ),
                                                Map.of("__name__", "hertzbeat_demo_checkout_latency_ms_milliseconds"),
                                                Map.of("service_name", "checkout")
                                        ),
                                                List.of(new Object[] {1_000L, 92.0}, new Object[] {2_000L, 118.0})
                                )
                        )
        );
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> {
            String actualQuery = invocation.getArgument(1, String.class);
            DatasourceQueryData queryData = demoQuery.equals(actualQuery) ? demoQueryData : emptyQueryData;
            return promqlSuccess(queryData);
        });

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                1_000L,
                2_000L,
                "checkout",
                "storefront",
                "demo",
                null,
                null,
                null,
                null
        );

        assertEquals(demoQuery, console.getQuery());
        assertEquals(1, console.getStats().getTotalSeries());
    }

    @Test
    void querylessMetricsConsoleDiscoversArbitraryPersistentMetricAfterRecentMemoryRestart() {
        String neighborMetric = "neighbor_requests_total";
        String businessMetric = "orders_processed_total_20260730";
        String businessQuery = groupedMetricPromql("__name__=\"" + businessMetric + "\", "
                + "service_name=\"checkout\", service_namespace=\"commerce\", "
                + "deployment_environment_name=\"prod\", hertzbeat_collector_id=\"collector-east\", "
                + "service_instance_id=\"checkout-01\", http_route=\"/orders\"");
        stubQuerylessMetricDiscovery(
                businessQuery,
                MetricInventoryRepository.Result.success(List.of(neighborMetric, businessMetric)),
                businessMetricData(businessMetric)
        );

        when(metricInventoryRepository.findMetadata(List.of(businessMetric))).thenReturn(Map.of(businessMetric,
                new OtlpMetricsInventoryDto.Metadata("available", "opentelemetry", "declared", businessMetric,
                        "counter", "{order}", "cumulative", null, "unknown", null)));

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null,
                null,
                1_000L,
                2_000L,
                "checkout",
                "commerce",
                "prod",
                "collector-east",
                "checkout-01",
                "/orders",
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null
        );

        assertEquals("checkout", console.getContext().getServiceName());
        assertEquals("commerce", console.getContext().getServiceNamespace());
        assertEquals("prod", console.getContext().getEnvironment());
        assertEquals(1_000L, console.getContext().getStart());
        assertEquals(2_000L, console.getContext().getEnd());
        var schema = console.getResults().getFrames().getFirst().getSchema();
        assertEquals("{order}", schema.getFields().getLast().getUnit());
        assertEquals("cumulative", schema.getMeta().get("sampleSemantics"));
        verify(metricInventoryRepository, never()).findMetadata(List.of(neighborMetric));
        assertEquals(businessQuery, console.getQuery());
        assertTrue(console.getStats().getNonEmptySeries() > 0);
        verify(metricInventoryRepository).findMetricNames(argThat(query ->
                exactInventoryScope(query, "/orders")));
        verify(metricQueryRepository).queryPromqlRange(
                eq("otlp-metrics-console"),
                argThat(query -> query.contains("__name__=\"" + neighborMetric + "\"")
                        && query.contains("hertzbeat_collector_id=\"collector-east\"")
                        && query.contains("service_instance_id=\"checkout-01\"")
                        && query.contains("http_route=\"/orders\"")),
                eq(1_000L),
                eq(2_000L),
                anyString()
        );
        verify(metricQueryRepository, never()).queryPromqlRange(
                eq("otlp-related-metrics-inventory"), anyString(), anyLong(), anyLong(), anyString());
    }

    @Test
    void querylessMetricsConsoleFallsBackToRecentServiceContextAfterBoundedPersistentInventory() {
        String businessMetric = "orders_processed_total_20260730";
        observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                Map.of(
                        "service.name", "checkout",
                        "service.namespace", "commerce",
                        "deployment.environment.name", "prod",
                        "hertzbeat.collector.id", "collector-east",
                        "service.instance.id", "checkout-01"
                ),
                1_750L,
                businessMetric,
                "sum",
                "1",
                7.0,
                Map.of("http.route", "/orders")
        );
        String businessQuery = groupedMetricPromql("__name__=\"" + businessMetric + "\", "
                + "service_name=\"checkout\", service_namespace=\"commerce\", "
                + "deployment_environment_name=\"prod\", hertzbeat_collector_id=\"collector-east\", "
                + "service_instance_id=\"checkout-01\", http_route=\"/orders\"");
        List<String> noisyInventory = new ArrayList<>();
        for (int index = 0; index < 63; index++) {
            noisyInventory.add("system_network_dropped_packets_" + index);
        }
        stubQuerylessMetricDiscovery(
                businessQuery,
                MetricInventoryRepository.Result.success(noisyInventory),
                businessMetricData(businessMetric)
        );

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null, null, 1_000L, 2_000L, "checkout", "commerce", "prod",
                "collector-east", "checkout-01", "/orders", null, null, null, null,
                null, null, null, null
        );

        assertEquals(businessQuery, console.getQuery());
        assertTrue(console.getStats().getNonEmptySeries() > 0);
    }

    @Test
    void querylessOperationKeepsDedicatedScopeWhenTryingOtherRecentServices() {
        for (String service : List.of("checkout", "orders")) {
            observabilitySignalIntakeGateway.recordOtlpMetricIntake(Map.of("service.name", service),
                    1500L, "load", "gauge", "ms", 14D, Map.of());
        }
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        List<String> expressions = new ArrayList<>();
        when(metricQueryRepository.queryPromqlRange(eq("otlp-metrics-console"), anyString(), anyLong(), anyLong(), anyString()))
                .thenAnswer(call -> {
                    expressions.add(call.getArgument(1));
                    return promqlSuccess(new DatasourceQueryData("otlp-metrics-console", 200, null, List.of()));
                });

        otlpIngestionWorkspaceService.getMetricsConsole(AuthTokenScopes.DEFAULT_WORKSPACE_ID, null, null, 1000L, 2000L,
                null, null, null, "collector-east", "one", "/orders", null, null, "team", "sum", "raw", "30", null, "pay");
        for (String service : List.of("checkout", "orders")) {
            assertTrue(expressions.stream().anyMatch(query -> query.contains("service_name=\"" + service + "\"")));
        }
        for (String query : expressions) {
            for (String matcher : List.of("hertzbeat_workspace_id=\"default\"", "hertzbeat_collector_id=\"collector-east\"",
                    "service_instance_id=\"one\"", "http_route=\"/orders\"", "operation_name=\"pay\"")) {
                assertTrue(query.contains(matcher), query);
            }
        }
    }

    @Test
    void querylessMetricsConsolePrioritizesPersistentScopeBeforeUnrelatedGlobalRecentNames() {
        for (int index = 0; index < 70; index++) {
            observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                    Map.of(
                            "service.name", "unrelated-service",
                            "service.namespace", "shared",
                            "deployment.environment.name", "prod"
                    ),
                    1_500L + index,
                    "unrelated_metric_" + index,
                    "gauge",
                    "1",
                    1.0,
                    Map.of()
            );
        }
        String businessMetric = "checkout_business_latency_custom";
        String businessQuery = groupedMetricPromql("__name__=\"" + businessMetric + "\", "
                + "service_name=\"checkout\", service_namespace=\"commerce\", "
                + "deployment_environment_name=\"prod\", hertzbeat_collector_id=\"collector-east\", "
                + "service_instance_id=\"checkout-01\", http_route=\"/orders\"");
        stubQuerylessMetricDiscovery(
                businessQuery,
                MetricInventoryRepository.Result.success(List.of(businessMetric)),
                businessMetricData(businessMetric)
        );

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null, null, 1_000L, 2_000L, "checkout", "commerce", "prod",
                "collector-east", "checkout-01", "/orders", null, null, null, null,
                null, null, null, null
        );

        assertEquals(businessQuery, console.getQuery());
        assertTrue(console.getStats().getNonEmptySeries() > 0);
        verify(metricInventoryRepository).findMetricNames(argThat(query ->
                exactInventoryScope(query, "/orders")));
    }

    @Test
    void querylessMetricsConsolePrioritizesExactPersistentInventoryBeforeNoisySameServiceRecentNames() {
        for (int index = 0; index < 70; index++) {
            observabilitySignalIntakeGateway.recordOtlpMetricIntake(
                    Map.of(
                            "service.name", "checkout",
                            "service.namespace", "commerce",
                            "deployment.environment.name", "prod",
                            "hertzbeat.collector.id", "collector-east",
                            "service.instance.id", "checkout-01"
                    ),
                    1_500L + index,
                    "system_cpu_time_seconds_" + index,
                    "gauge",
                    "1",
                    1.0,
                    Map.of("http.route", "/orders")
            );
        }
        String businessMetric = "orders_processed_total_20260730";
        String businessQuery = groupedMetricPromql("__name__=\"" + businessMetric + "\", "
                + "service_name=\"checkout\", service_namespace=\"commerce\", "
                + "deployment_environment_name=\"prod\", hertzbeat_collector_id=\"collector-east\", "
                + "service_instance_id=\"checkout-01\", http_route=\"/orders\"");
        stubQuerylessMetricDiscovery(
                businessQuery,
                MetricInventoryRepository.Result.success(List.of(businessMetric)),
                businessMetricData(businessMetric)
        );

        OtlpMetricsConsoleDto console = otlpIngestionWorkspaceService.getMetricsConsole(
                null, null, 1_000L, 2_000L, "checkout", "commerce", "prod",
                "collector-east", "checkout-01", "/orders", null, null, null, null,
                null, null, null, null
        );

        assertEquals(businessQuery, console.getQuery());
        assertTrue(console.getStats().getNonEmptySeries() > 0);
    }

    @Test
    void querylessMetricsConsoleKeepsPersistentEmptyDistinctFromFailureAndWrongEndpoint() {
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricInventoryRepository.findMetricNames(
                org.mockito.ArgumentMatchers.any(MetricInventoryRepository.Query.class)))
                .thenAnswer(invocation -> {
                    MetricInventoryRepository.Query query = invocation.getArgument(0);
                    return "/wrong".equals(query.endpoint())
                            ? MetricInventoryRepository.Result.success(List.of())
                            : MetricInventoryRepository.Result.failure();
                });

        OtlpMetricsConsoleDto wrongEndpoint = otlpIngestionWorkspaceService.getMetricsConsole(
                null, null, 1_000L, 2_000L, "checkout", "commerce", "prod",
                "collector-east", "checkout-01", "/wrong", null, null, null, null,
                null, null, null, null);
        OtlpMetricsConsoleDto failure = otlpIngestionWorkspaceService.getMetricsConsole(
                null, null, 1_000L, 2_000L, "checkout", "commerce", "prod",
                "collector-east", "checkout-01", "/orders", null, null, null, null,
                null, null, null, null);

        assertEquals("no_data", wrongEndpoint.getEmptyStateReason());
        assertEquals("load_failed", failure.getEmptyStateReason());
        assertEquals("metric_inventory_unavailable", failure.getErrorMessage());
    }

    @Test
    void metricsConsoleSanitizesRepositoryFailuresInApiAndLogs() {
        String secretSentinel = "SELECT secret WHERE collector='collector-east'";
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricInventoryRepository.findMetricNames(
                org.mockito.ArgumentMatchers.any(MetricInventoryRepository.Query.class)))
                .thenThrow(new IllegalStateException(secretSentinel));
        Logger logger = (Logger) LoggerFactory.getLogger(OtlpIngestionWorkspaceServiceImpl.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        OtlpMetricsConsoleDto console;
        try {
            console = otlpIngestionWorkspaceService.getMetricsConsole(
                    null, null, 1_000L, 2_000L, "checkout", "commerce", "prod",
                    "collector-east", "checkout-01", "/orders", null, null, null, null,
                    null, null, null, null);
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }

        assertEquals("load_failed", console.getEmptyStateReason());
        assertEquals("metric_inventory_unavailable", console.getErrorMessage());
        assertEquals(1, appender.list.size());
        ILoggingEvent event = appender.list.getFirst();
        assertEquals("metric_inventory_unavailable: IllegalStateException", event.getFormattedMessage());
        assertFalse(event.getFormattedMessage().contains(secretSentinel));
        assertNull(event.getThrowableProxy());
    }

    @Test
    void metricsConsoleSanitizesPromqlFailuresInApiAndLogs() {
        String secretSentinel = "SELECT secret WHERE endpoint='/private'";
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"), anyString(), eq(1_000L), eq(2_000L), anyString()))
                .thenReturn(new MetricQueryRepository.PromqlRangeQueryResult(
                        "Greptime-promql", null, secretSentinel));
        Logger logger = (Logger) LoggerFactory.getLogger(OtlpIngestionWorkspaceServiceImpl.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        OtlpMetricsConsoleDto console;
        try {
            console = otlpIngestionWorkspaceService.getMetricsConsole(
                    null, null, 1_000L, 2_000L, "checkout", "commerce", "prod",
                    "collector-east", "checkout-01", "/orders", "orders_processed_total_20260730",
                    null, null, null, null, null, null, null);
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }

        assertEquals("load_failed", console.getEmptyStateReason());
        assertEquals("promql_query_failed", console.getErrorMessage());
        assertEquals(1, appender.list.size());
        ILoggingEvent event = appender.list.getFirst();
        assertEquals("promql_query_failed", event.getFormattedMessage());
        assertFalse(event.getFormattedMessage().contains(secretSentinel));
        assertNull(event.getThrowableProxy());
    }

    private static DatasourceQueryData emptyMetricsConsoleData() {
        return new DatasourceQueryData("otlp-metrics-console", 200, null, List.of());
    }

    private static DatasourceQueryData businessMetricData(String businessMetric) {
        return new DatasourceQueryData(
                "otlp-metrics-console",
                200,
                null,
                List.of(new DatasourceQueryData.SchemaData(
                        new DatasourceQueryData.MetricSchema(
                                List.of(
                                        new DatasourceQueryData.MetricField("__ts__", "time", null),
                                        new DatasourceQueryData.MetricField("__value__", "number", null)
                                ),
                                Map.of(
                                        "__name__", businessMetric,
                                        "service_name", "checkout",
                                        "service_namespace", "commerce",
                                        "deployment_environment_name", "prod",
                                        "hertzbeat_collector_id", "collector-east",
                                        "service_instance_id", "checkout-01",
                                        "http_route", "/orders"
                                ),
                                Map.of()
                        ),
                        Collections.singletonList(new Object[] {1_750L, 7.0})
                ))
        );
    }

    private void stubQuerylessMetricDiscovery(
            String businessQuery,
            MetricInventoryRepository.Result inventoryResult,
            DatasourceQueryData businessData) {
        when(metricQueryRepository.hasPromqlExecutor()).thenReturn(true);
        when(metricInventoryRepository.findMetricNames(
                org.mockito.ArgumentMatchers.any(MetricInventoryRepository.Query.class)))
                .thenReturn(inventoryResult);
        when(metricQueryRepository.queryPromqlRange(
                eq("otlp-metrics-console"),
                anyString(),
                anyLong(),
                anyLong(),
                anyString()
        )).thenAnswer(invocation -> {
            String refId = invocation.getArgument(0);
            String query = invocation.getArgument(1);
            long start = invocation.getArgument(2);
            long end = invocation.getArgument(3);
            if ("otlp-metrics-console".equals(refId)
                    && businessQuery.equals(query)
                    && start == 1_000L
                    && end == 2_000L) {
                return promqlSuccess(businessData);
            }
            return promqlSuccess(emptyMetricsConsoleData());
        });
    }

    private static boolean exactInventoryScope(MetricInventoryRepository.Query query, String endpoint) {
        return "checkout".equals(query.serviceName())
                && "commerce".equals(query.serviceNamespace())
                && "prod".equals(query.environment())
                && "collector-east".equals(query.collectorId())
                && "checkout-01".equals(query.instance())
                && endpoint.equals(query.endpoint())
                && query.start() == 1_000L
                && query.end() == 2_000L;
    }

    private static final class InMemoryObservabilitySignalIntakeGateway implements ObservabilitySignalIntakeGateway {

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

        private final List<RecentMetricSignal> recentMetricSignals = new ArrayList<>();
        private final List<TelemetryIdentitySnapshot> recentSignalSnapshots = new ArrayList<>();

        @Override
        public void recordOtlpMetricIntake(Map<String, String> resourceAttributes, Long observedAt, String metricName,
                                           String metricType, String unit, Double value, Map<String, String> attributes) {
            Map<String, String> canonicalIdentities = new LinkedHashMap<>(extractCanonicalStringMap(resourceAttributes));
            if (canonicalIdentities.isEmpty()) {
                return;
            }
            canonicalIdentities.putIfAbsent("hertzbeat.workspace_id", AuthTokenScopes.DEFAULT_WORKSPACE_ID);
            recentMetricSignals.add(0, new RecentMetricSignal(canonicalIdentities, observedAt, trimToNull(metricName)));
            while (recentMetricSignals.size() > 256) {
                recentMetricSignals.remove(recentMetricSignals.size() - 1);
            }
        }

        @Override
        public void recordOtlpLogIntake(Map<String, String> resourceAttributes, Long observedAt, String body,
                                        String severityText, String traceId, String spanId,
                                        Map<String, String> attributes) {
            recordSignalSnapshot("logs", resourceAttributes, observedAt);
        }

        @Override
        public void recordOtlpTraceIntake(Map<String, String> resourceAttributes, Long observedAt, String traceId,
                                          String spanId, String spanName, String errorState,
                                          Map<String, String> spanAttributes) {
            recordSignalSnapshot("traces", resourceAttributes, observedAt);
        }

        @Override
        public List<TelemetryIdentitySnapshot> collectRecentIdentitySnapshots(List<LogEntry> logs,
                                                                              List<TraceListItemDto> traces,
                                                                              List<Monitor> monitors) {
            List<TelemetryIdentitySnapshot> snapshots = new ArrayList<>();
            if (logs != null) {
                for (LogEntry log : logs) {
                    Map<String, String> canonical = new LinkedHashMap<>(
                            extractCanonicalStringMap(log == null ? null : log.getResource()));
                    if (canonical.isEmpty()) {
                        continue;
                    }
                    canonical.putIfAbsent("hertzbeat.workspace_id", AuthTokenScopes.DEFAULT_WORKSPACE_ID);
                    snapshots.add(new TelemetryIdentitySnapshot(
                            "otlp",
                            "logs",
                            canonical,
                            canonical.get("service.name"),
                            canonical.get("service.namespace"),
                            canonical.get("deployment.environment.name"),
                            canonical.get("service.instance.id"),
                            canonical.get("host.name"),
                            log == null || log.getTimeUnixNano() == null ? null : log.getTimeUnixNano() / 1_000_000L
                    ));
                }
            }
            if (traces != null) {
                for (TraceListItemDto trace : traces) {
                    Map<String, String> canonical = new LinkedHashMap<>(
                            extractCanonicalStringMap(trace == null ? null : trace.getResourceAttributes()));
                    if (canonical.isEmpty()) {
                        continue;
                    }
                    canonical.putIfAbsent("hertzbeat.workspace_id", AuthTokenScopes.DEFAULT_WORKSPACE_ID);
                    snapshots.add(new TelemetryIdentitySnapshot(
                            "otlp",
                            "traces",
                            canonical,
                            canonical.get("service.name"),
                            canonical.get("service.namespace"),
                            canonical.get("deployment.environment.name"),
                            canonical.get("service.instance.id"),
                            canonical.get("host.name"),
                            toLong(trace == null ? null : trace.getStartTime())
                    ));
                }
            }
            if (monitors != null) {
                for (Monitor monitor : monitors) {
                    Map<String, String> canonical = new LinkedHashMap<>(
                            extractCanonicalStringMap(monitor == null ? null : monitor.getLabels()));
                    if (canonical.isEmpty()) {
                        continue;
                    }
                    canonical.putIfAbsent("hertzbeat.workspace_id", AuthTokenScopes.DEFAULT_WORKSPACE_ID);
                    snapshots.add(new TelemetryIdentitySnapshot(
                            "monitor",
                            "metrics",
                            canonical,
                            canonical.get("service.name"),
                            canonical.get("service.namespace"),
                            canonical.get("deployment.environment.name"),
                            canonical.get("service.instance.id"),
                            canonical.get("host.name"),
                            toEpochMillis(monitor == null ? null : monitor.getGmtUpdate())
                    ));
                }
            }
            for (RecentMetricSignal signal : recentMetricSignals) {
                snapshots.add(buildMetricIdentitySnapshot(signal));
            }
            snapshots.addAll(recentSignalSnapshots);
            return snapshots;
        }

        private void recordSignalSnapshot(String signal, Map<String, String> resourceAttributes, Long observedAt) {
            Map<String, String> canonical = new LinkedHashMap<>(extractCanonicalStringMap(resourceAttributes));
            if (canonical.isEmpty()) {
                return;
            }
            canonical.putIfAbsent("hertzbeat.workspace_id", AuthTokenScopes.DEFAULT_WORKSPACE_ID);
            recentSignalSnapshots.add(0, new TelemetryIdentitySnapshot(
                    "otlp", signal, canonical, canonical.get("service.name"),
                    canonical.get("service.namespace"), canonical.get("deployment.environment.name"),
                    canonical.get("service.instance.id"), canonical.get("host.name"), observedAt));
        }

        @Override
        public List<TelemetryIdentitySnapshot> collectRecentExternalIdentitySnapshots(List<LogEntry> logs,
                                                                                      List<TraceListItemDto> traces,
                                                                                      List<Monitor> monitors) {
            return collectRecentIdentitySnapshots(logs, traces, monitors).stream()
                    .filter(snapshot -> !isSelfTelemetrySnapshot(snapshot))
                    .filter(snapshot -> !isWorkspaceNoiseSnapshot(snapshot))
                    .toList();
        }

        @Override
        public List<TelemetryIdentitySnapshot> collectRecentExternalIdentitySnapshots(
                String workspaceId, List<LogEntry> logs, List<TraceListItemDto> traces, List<Monitor> monitors) {
            return collectRecentExternalIdentitySnapshots(logs, traces, monitors).stream()
                    .filter(snapshot -> workspaceId.equals(
                            snapshot.getCanonicalIdentities().get("hertzbeat.workspace_id")))
                    .toList();
        }

        @Override
        public TelemetryIdentitySnapshot resolveRecentOtlpMetricContext(String serviceName, String serviceNamespace,
                                                                        String environment) {
            return resolveRecentOtlpMetricContext(
                    AuthTokenScopes.DEFAULT_WORKSPACE_ID, serviceName, serviceNamespace, environment);
        }

        @Override
        public TelemetryIdentitySnapshot resolveRecentOtlpMetricContext(
                String workspaceId, String serviceName, String serviceNamespace, String environment) {
            String requiredServiceName = normalizeValue(serviceName);
            String requiredServiceNamespace = normalizeValue(serviceNamespace);
            String requiredEnvironment = normalizeValue(environment);
            for (RecentMetricSignal signal : orderedMetricSignals()) {
                if (!workspaceId.equals(signal.canonicalIdentities().get("hertzbeat.workspace_id"))) {
                    continue;
                }
                if (!matchesMetricContext(signal.canonicalIdentities(),
                        requiredServiceName, requiredServiceNamespace, requiredEnvironment)) {
                    continue;
                }
                TelemetryIdentitySnapshot snapshot = buildMetricIdentitySnapshot(signal);
                if (!hasText(requiredServiceName) && isWorkspaceNoiseSnapshot(snapshot)) {
                    continue;
                }
                if (!hasText(snapshot.getServiceName()) && !hasText(requiredServiceName)) {
                    continue;
                }
                return snapshot;
            }
            return null;
        }

        @Override
        public List<TelemetryIdentitySnapshot> collectRecentOtlpMetricContexts(int limit) {
            return collectRecentOtlpMetricContexts(AuthTokenScopes.DEFAULT_WORKSPACE_ID, limit);
        }

        @Override
        public List<TelemetryIdentitySnapshot> collectRecentOtlpMetricContexts(String workspaceId, int limit) {
            int resolvedLimit = limit <= 0 ? 1 : limit;
            LinkedHashMap<String, TelemetryIdentitySnapshot> contexts = new LinkedHashMap<>();
            for (RecentMetricSignal signal : orderedMetricSignals()) {
                if (!workspaceId.equals(signal.canonicalIdentities().get("hertzbeat.workspace_id"))) {
                    continue;
                }
                TelemetryIdentitySnapshot snapshot = buildMetricIdentitySnapshot(signal);
                if (!hasText(snapshot.getServiceName())
                        || isSelfTelemetrySnapshot(snapshot)
                        || isWorkspaceNoiseSnapshot(snapshot)) {
                    continue;
                }
                String contextKey = String.join("|",
                        defaultText(normalizeValue(snapshot.getServiceName()), ""),
                        defaultText(normalizeValue(snapshot.getServiceNamespace()), ""),
                        defaultText(normalizeValue(snapshot.getEnvironmentName()), ""));
                if (contexts.containsKey(contextKey)) {
                    continue;
                }
                contexts.put(contextKey, snapshot);
                if (contexts.size() >= resolvedLimit) {
                    break;
                }
            }
            return List.copyOf(contexts.values());
        }

        @Override
        public List<String> collectRecentOtlpMetricNames(String serviceName, String serviceNamespace,
                                                         String environment, int limit) {
            return collectRecentOtlpMetricNames(
                    AuthTokenScopes.DEFAULT_WORKSPACE_ID, serviceName, serviceNamespace, environment, limit);
        }

        @Override
        public List<String> collectRecentOtlpMetricNames(
                String workspaceId, String serviceName, String serviceNamespace, String environment, int limit) {
            String requiredServiceName = normalizeValue(serviceName);
            String requiredServiceNamespace = normalizeValue(serviceNamespace);
            String requiredEnvironment = normalizeValue(environment);
            int resolvedLimit = limit <= 0 ? 1 : limit;
            LinkedHashSet<String> metricNames = new LinkedHashSet<>();
            for (RecentMetricSignal signal : orderedMetricSignals()) {
                if (!workspaceId.equals(signal.canonicalIdentities().get("hertzbeat.workspace_id"))) {
                    continue;
                }
                if (!matchesMetricContext(signal.canonicalIdentities(),
                        requiredServiceName, requiredServiceNamespace, requiredEnvironment)) {
                    continue;
                }
                String metricName = trimToNull(signal.metricName());
                if (!hasText(metricName) || !metricNames.add(metricName)) {
                    continue;
                }
                if (metricNames.size() >= resolvedLimit) {
                    break;
                }
            }
            return List.copyOf(metricNames);
        }

        private List<RecentMetricSignal> orderedMetricSignals() {
            return recentMetricSignals.stream()
                    .sorted(Comparator.comparing(RecentMetricSignal::observedAt, Comparator.nullsLast(Comparator.reverseOrder())))
                    .toList();
        }

        private TelemetryIdentitySnapshot buildMetricIdentitySnapshot(RecentMetricSignal signal) {
            return new TelemetryIdentitySnapshot(
                    "otlp",
                    "metrics",
                    signal.canonicalIdentities(),
                    signal.canonicalIdentities().get("service.name"),
                    signal.canonicalIdentities().get("service.namespace"),
                    signal.canonicalIdentities().get("deployment.environment.name"),
                    signal.canonicalIdentities().get("service.instance.id"),
                    signal.canonicalIdentities().get("host.name"),
                    signal.observedAt()
            );
        }

        private boolean matchesMetricContext(Map<String, String> canonicalIdentities, String requiredServiceName,
                                             String requiredServiceNamespace, String requiredEnvironment) {
            if (canonicalIdentities == null || canonicalIdentities.isEmpty() || isSelfTelemetryResource(canonicalIdentities)) {
                return false;
            }
            if (hasText(requiredServiceName)
                    && !requiredServiceName.equals(normalizeValue(canonicalIdentities.get("service.name")))) {
                return false;
            }
            if (hasText(requiredServiceNamespace)
                    && !requiredServiceNamespace.equals(normalizeValue(canonicalIdentities.get("service.namespace")))) {
                return false;
            }
            if (hasText(requiredEnvironment)
                    && !requiredEnvironment.equals(normalizeValue(canonicalIdentities.get("deployment.environment.name")))) {
                return false;
            }
            return true;
        }

        private boolean isSelfTelemetrySnapshot(TelemetryIdentitySnapshot snapshot) {
            return snapshot != null
                    && snapshot.getCanonicalIdentities() != null
                    && isSelfTelemetryResource(snapshot.getCanonicalIdentities());
        }

        private boolean isWorkspaceNoiseSnapshot(TelemetryIdentitySnapshot snapshot) {
            return snapshot != null
                    && snapshot.getCanonicalIdentities() != null
                    && isWorkspaceNoiseResource(snapshot.getCanonicalIdentities());
        }

        private boolean isSelfTelemetryResource(Map<String, String> resourceAttributes) {
            String serviceName = normalizeValue(resourceAttributes.get("service.name"));
            String serviceNamespace = normalizeValue(resourceAttributes.get("service.namespace"));
            return "hertzbeat".equals(serviceName)
                    || "apache-hertzbeat".equals(serviceName)
                    || "hertzbeat".equals(serviceNamespace)
                    || "apache-hertzbeat".equals(serviceNamespace);
        }

        private boolean isWorkspaceNoiseResource(Map<String, String> resourceAttributes) {
            String serviceName = normalizeValue(resourceAttributes.get("service.name"));
            return hasText(serviceName) && WORKSPACE_INFRA_SERVICE_NAMES.contains(serviceName);
        }

        private Map<String, String> extractCanonicalStringMap(Map<?, ?> values) {
            if (values == null || values.isEmpty()) {
                return Collections.emptyMap();
            }
            Map<String, String> canonical = new LinkedHashMap<>();
            for (String key : EntityCanonicalIdentityRegistry.CANONICAL_OTEL_RESOURCE_KEYS) {
                Object value = values.get(key);
                if (value == null) {
                    continue;
                }
                String normalized = trimToNull(String.valueOf(value));
                if (normalized != null) {
                    canonical.put(key, normalized);
                }
            }
            Object workspace = values.get("hertzbeat.workspace_id");
            String normalizedWorkspace = workspace == null ? null : trimToNull(String.valueOf(workspace));
            if (normalizedWorkspace != null) {
                canonical.put("hertzbeat.workspace_id", normalizedWorkspace);
            }
            return canonical;
        }

        private Long toEpochMillis(LocalDateTime dateTime) {
            return dateTime == null ? null : dateTime.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
        }

        private Long toLong(Object value) {
            return value instanceof Number number ? number.longValue() : null;
        }

        private String defaultText(String preferred, String fallback) {
            String normalized = trimToNull(preferred);
            return normalized != null ? normalized : trimToNull(fallback);
        }

        private String normalizeValue(String value) {
            String normalized = trimToNull(value);
            return normalized == null ? null : normalized.toLowerCase(java.util.Locale.ROOT);
        }

        private boolean hasText(String value) {
            return trimToNull(value) != null;
        }

        private String trimToNull(String value) {
            if (value == null) {
                return null;
            }
            String trimmed = value.trim();
            return trimmed.isEmpty() ? null : trimmed;
        }

        private record RecentMetricSignal(Map<String, String> canonicalIdentities, Long observedAt, String metricName) {
        }
    }
}
