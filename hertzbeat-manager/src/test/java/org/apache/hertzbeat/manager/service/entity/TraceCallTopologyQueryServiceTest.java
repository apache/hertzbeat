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

package org.apache.hertzbeat.manager.service.entity;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySource;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.common.support.exception.CommonException;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.warehouse.repository.ServiceGraphPage;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Sort;

/**
 * Contract for deriving topology trace-call edges from Greptime trace rows.
 */
@ExtendWith(MockitoExtension.class)
class TraceCallTopologyQueryServiceTest {

    @InjectMocks
    private TraceCallTopologyQueryService traceCallTopologyQueryService;

    @Mock
    private TraceQueryRepository traceQueryRepository;

    @Mock
    private EntityIdentityQueryService entityIdentityQueryService;

    @Mock
    private EntityWorkspaceAccessService entityWorkspaceAccessService;

    @Mock
    private ObservedServiceRegistry registry;

    @Mock
    private ServiceDependencyDecisionProjectionService decisionProjection;

    @BeforeEach
    void bridgeLegacyDefaultFixturesToScopedContracts() {
        lenient().when(entityIdentityQueryService.findIdentities(
                eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID), anyLong())).thenAnswer(invocation ->
                entityIdentityQueryService.findIdentities(invocation.getArgument(1)));
        lenient().when(entityIdentityQueryService.findMatchingIdentities(
                eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID), any(), any())).thenAnswer(invocation ->
                entityIdentityQueryService.findMatchingIdentities(
                        invocation.getArgument(1), invocation.getArgument(2)));
        lenient().when(entityWorkspaceAccessService.findAccessibleEntitiesByIds(
                any(), eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID))).thenAnswer(invocation ->
                entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(
                        invocation.getArgument(0)));
        lenient().when(traceQueryRepository.queryTraceServiceGraphRows(
                anyInt(), any(), any(), any(), eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID), any(), any()))
                .thenAnswer(invocation -> traceQueryRepository.queryTraceServiceGraphRows(
                        invocation.getArgument(0), invocation.getArgument(1), invocation.getArgument(2),
                        invocation.getArgument(3), invocation.getArgument(5), invocation.getArgument(6)));
        lenient().when(traceQueryRepository.queryRecentTraceRows(
                anyInt(), any(), any(), any(), any(), any(),
                eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID), anyMap(), any())).thenAnswer(invocation ->
                traceQueryRepository.queryRecentTraceRows(
                        invocation.getArgument(0), invocation.getArgument(1), invocation.getArgument(2),
                        invocation.getArgument(3), invocation.getArgument(5), invocation.getArgument(8)));
    }

    @Test
    void overviewKeepsAuthorizedSourceAndRejectsSampleFallback() {
        var route = new TelemetrySourceContext.Route(TelemetrySource.SELF, "hb_self", "team-a");
        var observed = new java.util.concurrent.atomic.AtomicReference<TelemetrySourceContext.Route>();
        when(traceQueryRepository.queryTraceServiceGraphRows(eq(1501), eq(1000L), eq(2000L), eq("prod"),
                eq("team-a"), any(), eq(true))).thenAnswer(invocation -> {
                    observed.set(TelemetrySourceContext.capture());
                    throw new TelemetryStorageUnavailableException();
                });
        var previous = TelemetrySourceContext.capture();
        var failure = assertThrows(CommonException.class, () -> TelemetrySourceContext.call(route, () ->
                traceCallTopologyQueryService.findTraceCallEdgesForOverview("team-a", "prod", 1000L, 2000L, true)));
        assertEquals("trace_topology_unavailable", failure.getMessage());
        assertEquals(route, observed.get());
        assertEquals(previous, TelemetrySourceContext.capture());
        verify(traceQueryRepository, never()).queryRecentTraceRows(anyInt(), any(), any(), any(), any(), any(),
                eq("team-a"), anyMap(), any());
    }

    @Test
    void explicitWorkspaceSurvivesThreadLocalLossAcrossTraceQueryCallable() {
        ObserveEntity checkout = entity(10L, "checkout-api", "commerce", "prod");
        ObserveEntity payment = entity(20L, "payment-api", "commerce", "prod");
        when(entityIdentityQueryService.findIdentities("team-a", 10L)).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api")));
        when(traceQueryRepository.queryTraceServiceGraphRows(
                eq(1501), eq(1710000000000L), eq(1710003600000L), eq("prod"), eq("team-a"),
                argThat(serviceNames -> serviceNames != null && serviceNames.contains("checkout-api")), eq(true)))
                .thenReturn(List.of(serviceGraphRow(
                        "checkout-api", "payment-api", 4L, 1L, 240D, 120D,
                        "trace-9", "span-9", "POST /pay",
                        "2026-05-20T03:01:00Z", "2026-05-20T03:08:00Z")));
        when(entityIdentityQueryService.findMatchingIdentities(
                eq("team-a"), argThat(keys -> keys != null && keys.contains("service.name")),
                argThat(values -> values != null && values.containsAll(Set.of("checkout-api", "payment-api")))))
                .thenReturn(List.of(
                        identity(10L, "service.name", "checkout-api"),
                        identity(20L, "service.name", "payment-api")));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIds(
                argThat(ids -> ids != null && ids.containsAll(Set.of(10L, 20L))), eq("team-a")))
                .thenReturn(List.of(checkout, payment));

        TraceCallTopologyReadModel readModel = traceCallTopologyQueryService.findTraceCallEdges(
                "team-a", List.of(checkout), "prod", 1710000000000L, 1710003600000L, true);

        assertEquals(1, readModel.edges().size());
        verify(traceQueryRepository).queryTraceServiceGraphRows(
                eq(1501), eq(1710000000000L), eq(1710003600000L), eq("prod"), eq("team-a"),
                argThat(serviceNames -> serviceNames != null && serviceNames.contains("checkout-api")), eq(true));
        verify(entityIdentityQueryService, times(2)).findIdentities("team-a", 10L);
        verify(entityIdentityQueryService).findMatchingIdentities(
                eq("team-a"), any(), any());
        verify(entityWorkspaceAccessService).findAccessibleEntitiesByIds(any(), eq("team-a"));
    }

    @Test
    void derivesServiceCallEdgesFromParentChildTraceSpans() {
        ObserveEntity checkout = entity(10L, "checkout-api", "commerce", "prod");
        ObserveEntity payment = entity(20L, "payment-api", "commerce", "prod");
        when(entityIdentityQueryService.findIdentities(10L)).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api")));
        when(traceQueryRepository.queryRecentTraceRows(1501, 1710000000000L, 1710003600000L, null, "prod", true))
                .thenReturn(List.of(
                traceRow("trace-1", "root", null, "GET /checkout", "checkout-api", "STATUS_CODE_OK", 20D),
                traceRow("trace-1", "payment", "root", "POST /pay", "payment-api", "STATUS_CODE_ERROR", 300D),
                traceRow("trace-2", "root", null, "GET /checkout", "checkout-api", "STATUS_CODE_OK", 10D),
                traceRow("trace-2", "payment", "root", "POST /pay", "payment-api", "STATUS_CODE_OK", 100D)));
        when(entityIdentityQueryService.findMatchingIdentities(argThat(keys ->
                keys != null && keys.contains("service.name")), argThat(values ->
                values != null && values.containsAll(Set.of("checkout api", "payment api"))))).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api"),
                identity(20L, "service.name", "payment-api")));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.containsAll(Set.of(10L, 20L))))).thenReturn(List.of(checkout, payment));

        TraceCallTopologyReadModel readModel = traceCallTopologyQueryService.findTraceCallEdges(
                List.of(checkout), "prod", 1710000000000L, 1710003600000L);

        assertEquals(Set.of(10L, 20L), readModel.entityById().keySet());
        assertEquals(1, readModel.edges().size());
        TraceCallTopologyEdgeInfo edge = readModel.edges().getFirst();
        assertEquals(10L, edge.sourceEntityId());
        assertEquals(20L, edge.targetEntityId());
        assertEquals("trace-1", edge.traceId());
        assertEquals("payment", edge.sampleSpanId());
        assertEquals("POST /pay", edge.spanName());
        assertEquals("error", edge.status());
        assertEquals(60, edge.score());
        assertTrue(edge.id().contains("trace-call"));
        assertNotNull(edge.redMetrics());
        assertEquals(2L, edge.redMetrics().requestCount());
        assertEquals(1L, edge.redMetrics().errorCount());
        assertEquals(0.5D, edge.redMetrics().errorRate(), 0.000001D);
        assertEquals(2D / 3600D, edge.redMetrics().requestRatePerSecond(), 0.000001D);
        assertEquals(300D, edge.redMetrics().latencyP95Ms(), 0.000001D);
        assertEquals(200D, edge.redMetrics().latencyAvgMs(), 0.000001D);
        verify(traceQueryRepository).queryRecentTraceRows(1501, 1710000000000L, 1710003600000L, null, "prod", true);
    }

    @Test
    void derivesServiceCallEdgesFromGreptimeServiceGraphAggregation() {
        ObserveEntity checkout = entity(10L, "checkout-api", "commerce", "prod");
        ObserveEntity payment = entity(20L, "payment-api", "commerce", "prod");
        when(entityIdentityQueryService.findIdentities(10L)).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api")));
        when(traceQueryRepository.queryTraceServiceGraphRows(
                eq(1501), eq(1710000000000L), eq(1710003600000L), eq("prod"),
                argThat(serviceNames -> serviceNames != null && serviceNames.contains("checkout-api")),
                eq(true)))
                .thenReturn(List.of(serviceGraphRow(
                        "checkout-api", "payment-api", 4L, 1L, 240D, 120D,
                        "trace-9", "span-9", "POST /pay",
                        "2026-05-20T03:01:00Z", "2026-05-20T03:08:00Z")));
        when(entityIdentityQueryService.findMatchingIdentities(argThat(keys ->
                keys != null && keys.contains("service.name")), argThat(values ->
                values != null && values.containsAll(Set.of("checkout api", "payment api"))))).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api"),
                identity(20L, "service.name", "payment-api")));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.containsAll(Set.of(10L, 20L))))).thenReturn(List.of(checkout, payment));

        TraceCallTopologyReadModel readModel = traceCallTopologyQueryService.findTraceCallEdges(
                List.of(checkout), "prod", 1710000000000L, 1710003600000L);

        assertEquals(Set.of(10L, 20L), readModel.entityById().keySet());
        assertEquals(1, readModel.edges().size());
        TraceCallTopologyEdgeInfo edge = readModel.edges().getFirst();
        assertEquals(10L, edge.sourceEntityId());
        assertEquals(20L, edge.targetEntityId());
        assertEquals("trace-9", edge.traceId());
        assertEquals("span-9", edge.sampleSpanId());
        assertEquals("POST /pay", edge.spanName());
        assertEquals("2026-05-20T03:01:00Z", edge.firstSeen());
        assertEquals("2026-05-20T03:08:00Z", edge.lastSeen());
        assertEquals("error", edge.status());
        assertEquals(60, edge.score());
        assertEquals(4L, edge.redMetrics().requestCount());
        assertEquals(1L, edge.redMetrics().errorCount());
        assertEquals(0.25D, edge.redMetrics().errorRate(), 0.000001D);
        assertEquals(4D / 3600D, edge.redMetrics().requestRatePerSecond(), 0.000001D);
        assertEquals(240D, edge.redMetrics().latencyP95Ms(), 0.000001D);
        assertEquals(120D, edge.redMetrics().latencyAvgMs(), 0.000001D);
        verify(traceQueryRepository).queryTraceServiceGraphRows(
                eq(1501), eq(1710000000000L), eq(1710003600000L), eq("prod"),
                argThat(serviceNames -> serviceNames != null && serviceNames.contains("checkout-api")),
                eq(true));
        verify(traceQueryRepository, never()).queryRecentTraceRows(
                1501, 1710000000000L, 1710003600000L, null, "prod", true);
    }

    @Test
    void fallsBackToRawTraceRowsWhenGreptimeServiceGraphAggregationFails() {
        ObserveEntity checkout = entity(10L, "checkout-api", "commerce", "prod");
        ObserveEntity payment = entity(20L, "payment-api", "commerce", "prod");
        when(entityIdentityQueryService.findIdentities(10L)).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api")));
        when(traceQueryRepository.queryTraceServiceGraphRows(
                eq(1501), eq(1710000000000L), eq(1710003600000L), eq("prod"),
                argThat(serviceNames -> serviceNames != null && serviceNames.contains("checkout-api")),
                eq(true)))
                .thenThrow(new IllegalStateException("greptime service graph unavailable"));
        when(traceQueryRepository.queryRecentTraceRows(1501, 1710000000000L, 1710003600000L, null, "prod", true))
                .thenReturn(List.of(
                        traceRow("trace-fallback", "root", null, "GET /checkout",
                                "checkout-api", "STATUS_CODE_OK", 20D),
                        traceRow("trace-fallback", "payment", "root", "POST /pay",
                                "payment-api", "STATUS_CODE_OK", 140D)));
        when(entityIdentityQueryService.findMatchingIdentities(argThat(keys ->
                keys != null && keys.contains("service.name")), argThat(values ->
                values != null && values.containsAll(Set.of("checkout api", "payment api"))))).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api"),
                identity(20L, "service.name", "payment-api")));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.containsAll(Set.of(10L, 20L))))).thenReturn(List.of(checkout, payment));

        TraceCallTopologyReadModel readModel = traceCallTopologyQueryService.findTraceCallEdges(
                List.of(checkout), "prod", 1710000000000L, 1710003600000L);

        assertEquals(Set.of(10L, 20L), readModel.entityById().keySet());
        assertEquals(1, readModel.edges().size());
        TraceCallTopologyEdgeInfo edge = readModel.edges().getFirst();
        assertEquals(10L, edge.sourceEntityId());
        assertEquals(20L, edge.targetEntityId());
        assertEquals("trace-fallback", edge.traceId());
        assertEquals(1L, edge.redMetrics().requestCount());
    }

    @Test
    void fallsBackToRawTraceRowsWhenGreptimeServiceGraphAggregationTimesOut() throws InterruptedException {
        TraceCallTopologyQueryService boundedService = new TraceCallTopologyQueryService(
                traceQueryRepository,
                entityIdentityQueryService,
                entityWorkspaceAccessService,
                registry, Duration.ofMillis(25));
        ObserveEntity checkout = entity(10L, "checkout-api", "commerce", "prod");
        ObserveEntity payment = entity(20L, "payment-api", "commerce", "prod");
        CountDownLatch releaseServiceGraphQuery = new CountDownLatch(1);
        CountDownLatch cancellationObserved = new CountDownLatch(1);
        AtomicBoolean queryInterrupted = new AtomicBoolean();
        when(entityIdentityQueryService.findIdentities(10L)).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api")));
        when(traceQueryRepository.queryTraceServiceGraphRows(
                eq(1501), eq(1710000000000L), eq(1710003600000L), eq("prod"),
                argThat(serviceNames -> serviceNames != null && serviceNames.contains("checkout-api")),
                eq(true)))
                .thenAnswer(invocation -> {
                    try {
                        releaseServiceGraphQuery.await(5, TimeUnit.SECONDS);
                    } catch (InterruptedException exception) {
                        queryInterrupted.set(true);
                        cancellationObserved.countDown();
                        throw exception;
                    }
                    return List.of(serviceGraphRow(
                            "checkout-api", "payment-api", 1L, 0L, 100D, 80D,
                            "trace-late", "span-late", "POST /pay",
                            "2026-05-20T03:01:00Z", "2026-05-20T03:08:00Z"));
                });
        when(traceQueryRepository.queryRecentTraceRows(1501, 1710000000000L, 1710003600000L, null, "prod", true))
                .thenReturn(List.of(
                        traceRow("trace-timeout", "root", null, "GET /checkout",
                                "checkout-api", "STATUS_CODE_OK", 20D),
                        traceRow("trace-timeout", "payment", "root", "POST /pay",
                                "payment-api", "STATUS_CODE_OK", 140D)));
        when(entityIdentityQueryService.findMatchingIdentities(argThat(keys ->
                keys != null && keys.contains("service.name")), argThat(values ->
                values != null && values.containsAll(Set.of("checkout api", "payment api"))))).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api"),
                identity(20L, "service.name", "payment-api")));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.containsAll(Set.of(10L, 20L))))).thenReturn(List.of(checkout, payment));

        long startedAt = System.nanoTime();
        TraceCallTopologyReadModel readModel;
        try {
            readModel = boundedService.findTraceCallEdges(
                    List.of(checkout), "prod", 1710000000000L, 1710003600000L);
            assertTrue(cancellationObserved.await(1, TimeUnit.SECONDS));
            assertTrue(queryInterrupted.get());
        } finally {
            releaseServiceGraphQuery.countDown();
        }

        assertTrue(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt) < 1000);
        assertEquals(Set.of(10L, 20L), readModel.entityById().keySet());
        assertEquals(1, readModel.edges().size());
        TraceCallTopologyEdgeInfo edge = readModel.edges().getFirst();
        assertEquals(10L, edge.sourceEntityId());
        assertEquals(20L, edge.targetEntityId());
        assertEquals("trace-timeout", edge.traceId());
        assertEquals(1L, edge.redMetrics().requestCount());
    }

    @Test
    void returnsEmptyWhenRawTraceFallbackTimesOutAfterServiceGraphHasNoEdges() throws InterruptedException {
        TraceCallTopologyQueryService boundedService = new TraceCallTopologyQueryService(
                traceQueryRepository,
                entityIdentityQueryService,
                entityWorkspaceAccessService,
                registry, Duration.ofMillis(25));
        ObserveEntity checkout = entity(10L, "checkout-api", "commerce", "prod");
        CountDownLatch releaseRawTraceQuery = new CountDownLatch(1);
        CountDownLatch cancellationObserved = new CountDownLatch(1);
        AtomicBoolean queryInterrupted = new AtomicBoolean();
        when(entityIdentityQueryService.findIdentities(10L)).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api")));
        when(traceQueryRepository.queryTraceServiceGraphRows(
                eq(1501), eq(1710000000000L), eq(1710003600000L), eq("prod"),
                argThat(serviceNames -> serviceNames != null && serviceNames.contains("checkout-api")),
                eq(true)))
                .thenReturn(List.of());
        when(traceQueryRepository.queryRecentTraceRows(1501, 1710000000000L, 1710003600000L, null, "prod", true))
                .thenAnswer(invocation -> {
                    try {
                        releaseRawTraceQuery.await(5, TimeUnit.SECONDS);
                    } catch (InterruptedException exception) {
                        queryInterrupted.set(true);
                        cancellationObserved.countDown();
                        throw exception;
                    }
                    return List.of(traceRow("trace-late", "root", null, "GET /checkout",
                            "checkout-api", "STATUS_CODE_OK", 20D));
                });

        long startedAt = System.nanoTime();
        TraceCallTopologyReadModel readModel;
        try {
            readModel = boundedService.findTraceCallEdges(
                    List.of(checkout), "prod", 1710000000000L, 1710003600000L);
            assertTrue(cancellationObserved.await(1, TimeUnit.SECONDS));
            assertTrue(queryInterrupted.get());
        } finally {
            releaseRawTraceQuery.countDown();
        }

        assertTrue(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt) < 1000);
        assertTrue(readModel.entityById().isEmpty());
        assertTrue(readModel.edges().isEmpty());
    }

    @Test
    void declaredEdgeCannotHideFailedAggregationOrSuppressRawEvidence() {
        traceCallTopologyQueryService.setDecisionProjection(decisionProjection);
        var declared = new TraceCallTopologyEdgeInfo(
                "manual", 10L, 30L, null, null, null, null, null, "active", 100, null);
        when(decisionProjection.apply(eq("team-a"), eq("prod"), eq(1000L), eq(2000L), any(),
                any(), any(), eq(null), eq(true))).thenAnswer(invocation -> {
                    TraceCallTopologyReadModel model = invocation.getArgument(4);
                    var edges = new java.util.ArrayList<>(model.edges());
                    edges.add(declared);
                    return new TraceCallTopologyReadModel(model.entityById(), edges, model.partial());
                });
        when(traceQueryRepository.queryTraceServiceGraphRows(
                eq(1501), eq(1000L), eq(2000L), eq("prod"), eq("team-a"), any(), eq(true)))
                .thenThrow(new IllegalStateException("aggregation cancelled"));
        when(traceQueryRepository.queryRecentTraceRows(
                1501, 1000L, 2000L, null, null, "prod", "team-a", Map.of(), true))
                .thenReturn(List.of(
                        traceRow("recent", "root", null, "checkout", "checkout", "STATUS_CODE_OK", 20D),
                        traceRow("recent", "payment", "root", "pay", "payment", "STATUS_CODE_OK", 15D)));

        var graph = traceCallTopologyQueryService.findTraceCallEdgesForOverview("team-a", "prod", 1000L, 2000L, true);

        assertTrue(graph.partial());
        assertEquals(2, graph.edges().size());
        assertTrue(graph.edges().contains(declared));
        assertTrue(graph.edges().stream().anyMatch(edge -> "recent".equals(edge.traceId())));
        verify(decisionProjection).apply(eq("team-a"), eq("prod"), eq(1000L), eq(2000L),
                any(), any(), any(), eq(null), eq(true));
    }

    @Test
    void reportsSafeUnavailableErrorWhenBothGreptimeQueriesFail() {
        ObserveEntity checkout = entity(10L, "checkout-api", "commerce", "prod");
        when(entityIdentityQueryService.findIdentities(10L)).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api")));
        when(traceQueryRepository.queryTraceServiceGraphRows(
                eq(1501), eq(1710000000000L), eq(1710003600000L), eq("prod"),
                argThat(serviceNames -> serviceNames != null && serviceNames.contains("checkout-api")),
                eq(true)))
                .thenThrow(new IllegalStateException("SELECT secret_service_graph_payload"));
        when(traceQueryRepository.queryRecentTraceRows(
                1501, 1710000000000L, 1710003600000L, null, "prod", true))
                .thenThrow(new IllegalStateException("SELECT secret_trace_payload"));

        CommonException failure = assertThrows(CommonException.class,
                () -> traceCallTopologyQueryService.findTraceCallEdges(
                        List.of(checkout), "prod", 1710000000000L, 1710003600000L));

        assertEquals("trace_topology_unavailable", failure.getMessage());
    }

    @Test
    void pushesSeedServiceScopeIntoGreptimeServiceGraphAggregation() {
        ObserveEntity checkout = entity(10L, "Checkout API", "commerce", "prod");
        ObserveEntity payment = entity(20L, "Payment API", "commerce", "prod");
        when(entityIdentityQueryService.findIdentities(10L)).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api"),
                identity(10L, "service.name", "checkout")));
        when(traceQueryRepository.queryTraceServiceGraphRows(
                eq(1501), eq(1710000000000L), eq(1710003600000L), eq("prod"),
                argThat(serviceNames -> serviceNames != null
                        && serviceNames.contains("Checkout API")
                        && serviceNames.contains("checkout-api")
                        && serviceNames.contains("checkout")),
                eq(true)))
                .thenReturn(List.of(serviceGraphRow(
                        "checkout-api", "Payment API", 5L, 0L, 75D, 42D,
                        "trace-scope", "span-payment", "POST /pay",
                        "2026-05-20T04:01:00Z", "2026-05-20T04:08:00Z")));
        when(entityIdentityQueryService.findMatchingIdentities(argThat(keys ->
                keys != null && keys.contains("service.name")), argThat(values ->
                values != null && values.containsAll(Set.of("checkout api", "payment api"))))).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api"),
                identity(20L, "service.name", "Payment API")));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.containsAll(Set.of(10L, 20L))))).thenReturn(List.of(checkout, payment));

        TraceCallTopologyReadModel readModel = traceCallTopologyQueryService.findTraceCallEdges(
                List.of(checkout), "prod", 1710000000000L, 1710003600000L);

        assertEquals(1, readModel.edges().size());
        TraceCallTopologyEdgeInfo edge = readModel.edges().getFirst();
        assertEquals(10L, edge.sourceEntityId());
        assertEquals(20L, edge.targetEntityId());
        assertEquals(5L, edge.redMetrics().requestCount());
        verify(traceQueryRepository, never()).queryRecentTraceRows(
                1501, 1710000000000L, 1710003600000L, null, "prod", true);
    }

    @Test
    void keepsHideInternalScopeWhenQueryingGreptimeServiceGraphAggregation() {
        ObserveEntity checkout = entity(10L, "checkout-api", "commerce", "prod");
        ObserveEntity hertzbeat = entity(30L, "hertzbeat", "platform", "prod");
        when(entityIdentityQueryService.findIdentities(10L)).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api")));
        when(traceQueryRepository.queryTraceServiceGraphRows(
                eq(1501), eq(1710000000000L), eq(1710003600000L), eq("prod"),
                argThat(serviceNames -> serviceNames != null && serviceNames.contains("checkout-api")),
                eq(false)))
                .thenReturn(List.of(serviceGraphRow(
                        "checkout-api", "hertzbeat", 2L, 0L, 80D, 40D,
                        "trace-internal", "span-internal", "POST /internal",
                        "2026-05-20T03:29:00Z", "2026-05-20T03:30:00Z")));
        when(entityIdentityQueryService.findMatchingIdentities(argThat(keys ->
                keys != null && keys.contains("service.name")), argThat(values ->
                values != null && values.containsAll(Set.of("checkout api", "hertzbeat"))))).thenReturn(List.of(
                identity(10L, "service.name", "checkout-api"),
                identity(30L, "service.name", "hertzbeat")));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.containsAll(Set.of(10L, 30L))))).thenReturn(List.of(checkout, hertzbeat));

        TraceCallTopologyReadModel readModel = traceCallTopologyQueryService.findTraceCallEdges(
                List.of(checkout), "prod", 1710000000000L, 1710003600000L, false);

        assertEquals(1, readModel.edges().size());
        TraceCallTopologyEdgeInfo edge = readModel.edges().getFirst();
        assertEquals(10L, edge.sourceEntityId());
        assertEquals(30L, edge.targetEntityId());
        assertEquals("trace-internal", edge.traceId());
        verify(traceQueryRepository).queryTraceServiceGraphRows(
                eq(1501), eq(1710000000000L), eq(1710003600000L), eq("prod"),
                argThat(serviceNames -> serviceNames != null && serviceNames.contains("checkout-api")),
                eq(false));
        verify(traceQueryRepository, never()).queryRecentTraceRows(
                1501, 1710000000000L, 1710003600000L, null, "prod", false);
    }

    @Test
    void retainsObservedCallsAcrossNamespacesWithoutRegisteringEntities() {
        var row = new java.util.HashMap<>(serviceGraphRow("checkout", "checkout", 3L, 1L, 25D, 18D,
                "trace-id", "child-id", "checkout", "2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z"));
        row.put("target_namespace", "billing");
        when(traceQueryRepository.queryTraceServiceGraphRows(eq(1501), eq(1000L), eq(2000L), eq("prod"),
                eq("team-a"), any(), eq(true))).thenReturn(List.of(row));
        var graph = traceCallTopologyQueryService.findTraceCallEdgesForOverview("team-a", "prod", 1000L, 2000L, true);
        var edge = graph.edges().getFirst();
        assertTrue(graph.entityById().isEmpty());
        assertEquals(null, edge.targetEntityId());
        assertEquals("team-a", edge.sourceService().workspace());
        assertEquals("billing", edge.targetService().namespace());
        assertTrue(!edge.sourceNodeId(true).equals(edge.targetNodeId(true)));
        assertEquals("trace-id", edge.traceId());
        assertEquals("child-id", edge.sampleSpanId());
    }

    @Test
    void keepsTheExactMillisecondAndBothMeasuredPopulationsOfAnAsyncCall() {
        var row = new java.util.HashMap<>(serviceGraphRow("publisher", "worker", 1L, 1L, 12D, 12D,
                "producer-trace", "producer-span", "publish", "2026-12-03T17:00:00Z", "2026-12-03T17:00:01Z"));
        row.putAll(Map.of("sample_time_ns", 1796320799970000000L, "sender_samples", 1, "sender_p95_ms", 37D,
                "receiver_samples", 1, "receiver_p95_ms", 12D, "deliveries", 1, "publishes", 0));
        when(traceQueryRepository.queryTraceServiceGraphRows(eq(1501), eq(1000L), eq(2000L), eq("prod"),
                eq("team-a"), any(), eq(true))).thenReturn(List.of(row));
        var edge = traceCallTopologyQueryService.findTraceCallEdgesForOverview("team-a", "prod", 1000L, 2000L, true).edges().getFirst();
        assertEquals(1796320799970L, edge.sampleTime());
        assertEquals(37D, edge.redMetrics().measurements().senderP95Ms());
        assertEquals(12D, edge.redMetrics().measurements().receiverP95Ms());
        assertEquals(1L, edge.redMetrics().measurements().deliveries());
    }

    @Test
    void outboundPeerDoesNotAcquireTheIdentityOfAnInstrumentedServiceWithTheSameName() {
        var row = new java.util.HashMap<>(serviceGraphRow("checkout", "checkout", 3L, 1L, 25D, 18D,
                "trace", "attempt", "get", "2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z"));
        row.put("peer_technology", "redis");
        row.put("peer_basis", "db.namespace");
        when(traceQueryRepository.queryTraceServiceGraphRows(eq(1501), eq(1000L), eq(2000L), eq("prod"),
                eq("team-a"), any(), eq(true))).thenReturn(List.of(row));
        var edge = traceCallTopologyQueryService.findTraceCallEdgesForOverview("team-a", "prod", 1000L, 2000L, true).edges().getFirst();
        assertTrue(edge.targetNodeId(true).startsWith("peer:"));
        assertEquals(null, edge.targetEntityId());
        assertEquals("redis", edge.targetService().peerTechnology());
        assertEquals("attempt", edge.sampleSpanId());
    }

    @Test
    void relationPageUsesTheWarehouseDeadlineAndSurfacesStorageFailure() {
        var service = new TraceCallTopologyQueryService(traceQueryRepository, entityIdentityQueryService,
                entityWorkspaceAccessService, registry, Duration.ofNanos(1));
        when(traceQueryRepository.serviceGraphPage(1000L, 2000L, "prod", "team-a", null, true, ""))
                .thenReturn(new ServiceGraphPage(List.of(), null)).thenThrow(new IllegalStateException("Unavailable"));
        assertTrue(service.batch("team-a", "prod", 1000L, 2000L, null, true, "").model().edges().isEmpty());
        assertThrows(CommonException.class, () -> service.batch("team-a", "prod", 1000L, 2000L, null, true, ""));
    }

    @Test
    void reportsTruncationBeforeResolvingRowsIntoUniqueEdges() {
        var row = serviceGraphRow("checkout", "payment", 3L, 1L, 25D, 18D,
                "trace-id", "child-id", "payment", "2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z");
        when(traceQueryRepository.queryTraceServiceGraphRows(eq(1501), eq(1000L), eq(2000L), eq("prod"),
                eq("team-a"), any(), eq(true))).thenReturn(java.util.Collections.nCopies(1501, row));
        var graph = traceCallTopologyQueryService.findTraceCallEdgesForOverview("team-a", "prod", 1000L, 2000L, true);
        assertTrue(graph.partial());
    }

    @Test
    void derivesDefaultOverviewServiceGraphWithoutSeedScope() {
        ObserveEntity gateway = entity(10L, "edge-gateway", "scale-mix", "prod");
        ObserveEntity domain = entity(20L, "domain-00", "scale-mix", "prod");
        ObserveEntity service = entity(30L, "svc-00-000", "scale-mix", "prod");
        when(traceQueryRepository.queryTraceServiceGraphRows(
                eq(1501), eq(1710000000000L), eq(1710003600000L), eq("prod"),
                argThat(serviceNames -> serviceNames != null && serviceNames.isEmpty()),
                eq(true)))
                .thenReturn(List.of(
                        serviceGraphRow("edge-gateway", "domain-00", 12L, 0L, 75D, 42D,
                                "trace-star", "span-domain", "GET /domain",
                                "2026-05-20T04:01:00Z", "2026-05-20T04:08:00Z"),
                        serviceGraphRow("domain-00", "svc-00-000", 124L, 1L, 95D, 54D,
                                "trace-mesh", "span-service", "CALL svc-00-000",
                                "2026-05-20T04:02:00Z", "2026-05-20T04:09:00Z")));
        var callerKey = new ObservedService("default", "prod", "scale-mix", gateway.getName());
        var domainKey = new ObservedService("default", "prod", "scale-mix", domain.getName());
        var leafKey = new ObservedService("default", "prod", "scale-mix", service.getName());
        when(registry.resolve("default", Set.of(callerKey, domainKey, leafKey)))
                .thenReturn(Map.of(callerKey, gateway, domainKey, domain, leafKey, service));

        TraceCallTopologyReadModel readModel = traceCallTopologyQueryService.findTraceCallEdgesForOverview(
                "prod", 1710000000000L, 1710003600000L, true);

        assertEquals(Set.of(10L, 20L, 30L), readModel.entityById().keySet());
        assertEquals(2, readModel.edges().size());
        assertEquals(10L, readModel.edges().get(0).sourceEntityId());
        assertEquals(20L, readModel.edges().get(0).targetEntityId());
        assertEquals(20L, readModel.edges().get(1).sourceEntityId());
        assertEquals(30L, readModel.edges().get(1).targetEntityId());
        assertEquals(124L, readModel.edges().get(1).redMetrics().requestCount());
        assertEquals(1L, readModel.edges().get(1).redMetrics().errorCount());
        verify(traceQueryRepository, never()).queryRecentTraceRows(
                1501, 1710000000000L, 1710003600000L, null, "prod", true);
    }

    @Test
    void longObservedNamesRemainDistinctAndSelectableInRouteLinks() {
        var a = new ObservedService("team-a", "production", "namespace".repeat(10), "telemetry".repeat(64));
        var b = new ObservedService("team-a", "production", "namespace".repeat(10), a.name() + "-b");
        assertTrue(a.nodeId().length() <= 512);
        assertNotEquals(a.nodeId(), b.nodeId());
        assertTrue(a.edgeIdTo(b).length() <= 512);
        assertNotEquals(a.edgeIdTo(b), b.edgeIdTo(a));
    }

    @Test
    void readsTheWarehouseBatchTimestampsAndOperationFromTheSelectedSpan() {
        var row = new java.util.HashMap<>(serviceGraphRow("checkout-api", "orders", 1L, 0L, 7D, 7D,
                "trace-1", "span-1", "POST /orders", "2026-12-08 10:00:00", "2026-12-08 10:05:00"));
        row.putAll(Map.of("first_seen_ns", 1710000000123456789L, "last_seen_ns", 1710000000999000000L,
                "sample_time_ns", 1710000000432100000L));
        when(traceQueryRepository.serviceGraphPage(1710000000000L, 1710003600000L, "prod", "team-a", null, true, ""))
                .thenReturn(new ServiceGraphPage(List.of(row), null));

        var edge = traceCallTopologyQueryService.batch("team-a", "prod", 1710000000000L, 1710003600000L, null, true, "")
                .model().edges().getFirst();

        assertEquals("2024-03-09T16:00:00.123456789Z", edge.firstSeen());
        assertEquals("2024-03-09T16:00:00.999Z", edge.lastSeen());
        assertEquals(1710000000432L, edge.sampleTime());
        assertEquals("span-1", edge.sampleSpanId());
        assertEquals("POST /orders", edge.spanName());
    }

    @Test
    void dependencyAndRelationBatchReadsApplyDecisionsToTheRawGraphModel() {
        long start = 1710000000000L;
        long end = 1710003600000L;
        var focus = new TraceQueryRepository.ServiceGraphFocus("checkout-api", "commerce", "downstream", 1);
        var source = new ObservedService("team-a", "prod", "commerce", "checkout-api");
        var peer = new ObservedService("team-a", "prod", "commerce", "orders",
                "postgresql", "db.name");
        var corrected = new TraceCallTopologyEdgeInfo(
                "corrected-edge", 10L, null, null, null, null, null, null,
                "active", 100, new TraceCallTopologyEdgeInfo.RedMetrics(null, null, null, null, null, null),
                source, peer, null, "manual-retarget", "orders");
        var correctedModel = new TraceCallTopologyReadModel(Map.of(), List.of(corrected));
        traceCallTopologyQueryService.setDecisionProjection(decisionProjection);
        when(traceQueryRepository.queryServiceDependencies(1501, start, end, "prod", "team-a", focus, true))
                .thenReturn(List.of(serviceGraphRow("checkout-api", "orders", 1L, 0L, 7D, 7D,
                        "trace-1", "span-1", "POST /orders",
                        "2026-12-08T10:00:00Z", "2026-12-08T10:05:00Z")));
        when(traceQueryRepository.serviceGraphPage(start, end, "prod", "team-a", focus, true, ""))
                .thenReturn(new ServiceGraphPage(List.of(serviceGraphRow(
                        "checkout-api", "orders", 1L, 0L, 7D, 7D,
                        "trace-1", "span-1", "POST /orders",
                        "2026-12-08T10:00:00Z", "2026-12-08T10:05:00Z")), "next-page"));
        when(decisionProjection.apply(eq("team-a"), eq("prod"), eq(start), eq(end), any(),
                any(), any(), eq(focus), eq(true))).thenReturn(correctedModel);

        assertEquals(correctedModel, traceCallTopologyQueryService.dependencies(
                "team-a", "prod", start, end, focus, true));
        var batch = traceCallTopologyQueryService.batch(
                "team-a", "prod", start, end, focus, true, "");
        assertEquals(correctedModel, batch.model());
        assertEquals("next-page", batch.next());
        verify(decisionProjection, times(2)).apply(eq("team-a"), eq("prod"), eq(start), eq(end),
                any(), any(), any(), eq(focus), eq(true));
    }

    @Test
    void resolvesGreptimeServiceGraphRowsByAccessibleEntityNameWhenIdentityIsMissing() {
        ObserveEntity checkout = entity(10L, "Checkout API", "commerce", "prod");
        ObserveEntity payment = entity(20L, "Payment API", "commerce", "prod");
        ObserveEntity orders = entity(30L, "Orders DB", "commerce", "prod");
        when(entityIdentityQueryService.findIdentities(20L)).thenReturn(List.of());
        when(traceQueryRepository.queryTraceServiceGraphRows(
                eq(1501), eq(1710000000000L), eq(1710003600000L), eq("prod"),
                argThat(serviceNames -> serviceNames != null && serviceNames.contains("Payment API")),
                eq(true)))
                .thenReturn(List.of(
                        serviceGraphRow("Checkout API", "Payment API", 1L, 0L, 95D, 96D,
                                "trace-local", "span-payment", "POST /payments/authorize",
                                "2026-05-20T10:28:01Z", "2026-05-20T10:29:05Z"),
                        serviceGraphRow("Payment API", "Orders DB", 1L, 1L, 139D, 138D,
                                "trace-local", "span-orders", "SELECT orders",
                                "2026-05-20T10:28:03Z", "2026-05-20T10:29:05Z")));
        when(entityIdentityQueryService.findMatchingIdentities(argThat(keys ->
                keys != null && keys.contains("service.name")), argThat(values ->
                values != null && values.containsAll(Set.of("checkout api", "payment api", "orders db")))))
                .thenReturn(List.of());
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.isEmpty()))).thenReturn(List.of());
        when(entityWorkspaceAccessService.findServiceNameCandidates(eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID),
                eq(Set.of("checkout api", "payment api", "orders db"))))
                .thenReturn(List.of(checkout, payment, orders));

        TraceCallTopologyReadModel readModel = traceCallTopologyQueryService.findTraceCallEdges(
                List.of(payment), "prod", 1710000000000L, 1710003600000L);

        verify(entityWorkspaceAccessService, never()).findAccessibleEntities(
                eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID), any(Sort.class));
        assertEquals(Set.of(10L, 20L, 30L), readModel.entityById().keySet());
        assertEquals(2, readModel.edges().size());
        assertEquals(10L, readModel.edges().get(0).sourceEntityId());
        assertEquals(20L, readModel.edges().get(0).targetEntityId());
        assertEquals(20L, readModel.edges().get(1).sourceEntityId());
        assertEquals(30L, readModel.edges().get(1).targetEntityId());
        assertEquals(1L, readModel.edges().get(1).redMetrics().errorCount());
        verify(traceQueryRepository, never()).queryRecentTraceRows(
                1501, 1710000000000L, 1710003600000L, null, "prod", true);
    }

    @Test
    void resolvesGreptimeServiceGraphRowsAcrossHumanLabelsAndSlugEntityNames() {
        ObserveEntity checkout = entity(10L, "checkout-api", "commerce", "prod");
        ObserveEntity payment = entity(20L, "payment-api", "commerce", "prod");
        ObserveEntity orders = entity(30L, "orders-db", "commerce", "prod");
        when(entityIdentityQueryService.findIdentities(20L)).thenReturn(List.of());
        when(traceQueryRepository.queryTraceServiceGraphRows(
                eq(1501), eq(1710000000000L), eq(1710003600000L), eq("prod"),
                argThat(serviceNames -> serviceNames != null && serviceNames.contains("payment-api")),
                eq(true)))
                .thenReturn(List.of(
                        serviceGraphRow("Checkout API", "Payment API", 1L, 0L, 95D, 96D,
                                "trace-local", "span-payment", "POST /payments/authorize",
                                "2026-05-20T10:28:01Z", "2026-05-20T10:29:05Z"),
                        serviceGraphRow("Payment API", "Orders DB", 1L, 1L, 139D, 138D,
                                "trace-local", "span-orders", "SELECT orders",
                                "2026-05-20T10:28:03Z", "2026-05-20T10:29:05Z")));
        when(entityIdentityQueryService.findMatchingIdentities(argThat(keys ->
                keys != null && keys.contains("service.name")), argThat(values ->
                values != null && values.containsAll(Set.of("checkout api", "payment api", "orders db")))))
                .thenReturn(List.of());
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.isEmpty()))).thenReturn(List.of());
        when(entityWorkspaceAccessService.findServiceNameCandidates(eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID),
                eq(Set.of("checkout api", "payment api", "orders db"))))
                .thenReturn(List.of(checkout, payment, orders));

        TraceCallTopologyReadModel readModel = traceCallTopologyQueryService.findTraceCallEdges(
                List.of(payment), "prod", 1710000000000L, 1710003600000L);

        assertEquals(Set.of(10L, 20L, 30L), readModel.entityById().keySet());
        assertEquals(2, readModel.edges().size());
        assertEquals(10L, readModel.edges().get(0).sourceEntityId());
        assertEquals(20L, readModel.edges().get(0).targetEntityId());
        assertEquals(20L, readModel.edges().get(1).sourceEntityId());
        assertEquals(30L, readModel.edges().get(1).targetEntityId());
        assertEquals(1L, readModel.edges().get(1).redMetrics().errorCount());
    }

    private static ObserveEntity entity(Long id, String name, String namespace, String environment) {
        return ObserveEntity.builder()
                .id(id)
                .type("service")
                .name(name)
                .namespace(namespace)
                .environment(environment)
                .status("healthy")
                .build();
    }

    private static EntityIdentity identity(Long entityId, String key, String value) {
        return EntityIdentity.builder()
                .entityId(entityId)
                .identityKey(key)
                .identityValue(value)
                .normalizedValue(value)
                .priority(100)
                .primaryIdentity(true)
                .build();
    }

    private static Map<String, Object> traceRow(String traceId,
                                                String spanId,
                                                String parentSpanId,
                                                String spanName,
                                                String serviceName,
                                                String status,
                                                Double durationMs) {
        return Map.of(
                "trace_id", traceId,
                "span_id", spanId,
                "parent_span_id", parentSpanId == null ? "" : parentSpanId,
                "span_kind", parentSpanId == null ? "SPAN_KIND_CLIENT" : "SPAN_KIND_SERVER",
                "span_name", spanName,
                "service_name", serviceName,
                "span_status_code", status,
                "duration_ms", durationMs,
                "resource_attributes", Map.of("service.name", serviceName, "service.namespace", "commerce",
                        "deployment.environment.name", "prod")
        );
    }

    private static String fixtureNamespace(String service) {
        if (service.equals("hertzbeat")) {
            return "platform";
        }
        return service.startsWith("domain-") || service.startsWith("svc-") || service.equals("edge-gateway")
                ? "scale-mix" : "commerce";
    }

    private static Map<String, Object> serviceGraphRow(String sourceService,
                                                       String targetService,
                                                       Long requestCount,
                                                       Long errorCount,
                                                       Double latencyP95Ms,
                                                       Double latencyAvgMs,
                                                       String traceId,
                                                       String spanId,
                                                       String spanName,
                                                       String firstSeen,
                                                       String lastSeen) {
        return Map.ofEntries(
                Map.entry("source_service_name", sourceService),
                Map.entry("target_service_name", targetService),
                Map.entry("source_environment", "prod"),
                Map.entry("target_environment", "prod"),
                Map.entry("source_namespace", fixtureNamespace(sourceService)),
                Map.entry("target_namespace", fixtureNamespace(targetService)),
                Map.entry("request_count", requestCount),
                Map.entry("error_count", errorCount),
                Map.entry("latency_p95_ms", latencyP95Ms),
                Map.entry("latency_avg_ms", latencyAvgMs),
                Map.entry("sample_trace_id", traceId),
                Map.entry("sample_span_id", spanId),
                Map.entry("sample_span_name", spanName),
                Map.entry("first_seen", firstSeen),
                Map.entry("last_seen", lastSeen)
        );
    }
}
