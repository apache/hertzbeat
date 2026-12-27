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

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.apache.hertzbeat.common.entity.manager.EntityDefinitionActivity;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.EntityMonitorBind;
import org.apache.hertzbeat.common.entity.manager.EntityRelation;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.manager.pojo.dto.EntityTopologyGraphInfo;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository.ServiceGraphFocus;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;

/**
 * Contract for API-backed topology read-model assembly.
 */
@ExtendWith(MockitoExtension.class)
class EntityTopologyQueryServiceTest {

    @InjectMocks
    private EntityTopologyQueryService entityTopologyQueryService;

    @Mock
    private EntityWorkspaceAccessService entityWorkspaceAccessService;

    @Mock
    private EntityRelationQueryService entityRelationQueryService;

    @Mock
    private EntityMonitorBindQueryService entityMonitorBindQueryService;

    @Mock
    private EntityMonitorQueryService entityMonitorQueryService;

    @Mock
    private EntityIdentityReadModelService entityIdentityReadModelService;

    @Mock
    private TraceCallTopologyQueryService traceCallTopologyQueryService;

    @Mock
    private EntityActivityReadModelService entityActivityReadModelService;

    @Mock
    private EntitySemanticRelationQueryService entitySemanticRelationQueryService;

    @BeforeEach
    void bridgeLegacyDefaultFixturesToScopedTraceContract() {
        lenient().when(traceCallTopologyQueryService.findTraceCallEdges(
                eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID), any(), any(), any(), any(), any()))
                .thenAnswer(invocation -> traceCallTopologyQueryService.findTraceCallEdges(
                        invocation.getArgument(1), invocation.getArgument(2), invocation.getArgument(3),
                        invocation.getArgument(4), invocation.getArgument(5)));
        lenient().when(traceCallTopologyQueryService.findTraceCallEdgesForOverview(
                eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID), any(), any(), any(), any()))
                .thenAnswer(invocation -> traceCallTopologyQueryService.findTraceCallEdgesForOverview(
                        invocation.getArgument(1), invocation.getArgument(2), invocation.getArgument(3),
                        invocation.getArgument(4)));
    }

    @Test
    void rejectsUnknownSourceKindBeforeQueryingTopologyData() {
        IllegalArgumentException exception = assertThrows(IllegalArgumentException.class,
                () -> entityTopologyQueryService.buildFocusedTopology(
                        10L, 1, "prod", "unknown' OR 1=1 -- private-sql"));

        assertEquals("topology_source_kind_invalid", exception.getMessage());
        verifyNoInteractions(
                entityWorkspaceAccessService,
                entityRelationQueryService,
                entityMonitorBindQueryService,
                entityMonitorQueryService,
                entityIdentityReadModelService,
                traceCallTopologyQueryService,
                entityActivityReadModelService,
                entitySemanticRelationQueryService);
    }

    @Test
    void acceptsDefaultAllAndEverySupportedSourceKind() {
        assertDoesNotThrow(() -> entityTopologyQueryService.buildFocusedTopology(null, 1, "prod", null));
        for (String sourceKind : List.of(
                " ",
                "all",
                "MONITOR-BIND",
                "entity-relation",
                "monitor-bind",
                "monitor-ownership",
                "otlp-trace-call",
                "greptime-semantic",
                "cmdb-manual-label",
                "database-middleware-connection",
                "template-dependency",
                "k8s-workload",
                "alert-impact")) {
            assertDoesNotThrow(() ->
                    entityTopologyQueryService.buildFocusedTopology(null, 1, "prod", sourceKind));
        }
    }

    @Test
    void keepsExperimentalSemanticGraphOffTheDefaultTopologyPath() {
        entityTopologyQueryService.buildFocusedTopology(null, 1, "prod", null);

        verify(entitySemanticRelationQueryService, never()).findRelations(any(), any(), any(), any());
    }

    @Test
    void isolatesSemanticTopologySourceAndKeepsAuthoritativeEntityNodes() {
        ObserveEntity checkout = entity(10L, "service", "checkout-api", "commerce", "prod", "warning");
        ObserveEntity payment = entity(20L, "service", "payment-api", "commerce", "prod", "healthy");
        EntityRelation semanticRelation = relation(
                null, 10L, 20L, "calls", EntitySemanticRelationQueryService.RELATION_SOURCE, 98);

        when(entityWorkspaceAccessService.findAccessibleEntityForRequestWorkspace(10L))
                .thenReturn(Optional.of(checkout));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(Set.of(10L)))
                .thenReturn(List.of(checkout));
        when(entitySemanticRelationQueryService.findRelations(
                eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID),
                argThat(entities -> entities != null && entities.size() == 1
                        && entities.stream().anyMatch(entity -> Long.valueOf(10L).equals(entity.getId()))),
                eq(1_710_000_000_000L),
                eq(1_710_003_600_000L)))
                .thenReturn(new SemanticRelationReadModel(Map.of(20L, payment), List.of(semanticRelation)));

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                10L, 1, "prod", "greptime-semantic",
                1_710_000_000_000L, 1_710_003_600_000L);

        assertEquals(List.of("greptime-semantic"), graph.getSourceKinds());
        assertEquals(Set.of(10L, 20L), graph.getNodes().stream()
                .map(EntityTopologyGraphInfo.Node::getEntityId)
                .collect(java.util.stream.Collectors.toSet()));
        assertEquals(1, graph.getEdges().size());
        assertEquals("calls", graph.getEdges().getFirst().getRelationType());
        assertEquals("greptime-semantic", graph.getEdges().getFirst().getRelationSource());
        verifyNoInteractions(entityRelationQueryService, entityMonitorBindQueryService, traceCallTopologyQueryService);
    }

    @Test
    void filtersFocusedTopologyToExplicitMonitorOwnershipSourceKind() {
        ObserveEntity checkout = entity(10L, "service", "checkout-api", "commerce", "prod", "warning");
        EntityMonitorBind monitorBind = EntityMonitorBind.builder()
                .id(501L)
                .entityId(10L)
                .monitorId(701L)
                .bindSource("service.name")
                .status("active")
                .score(97)
                .build();
        Monitor monitor = Monitor.builder()
                .id(701L)
                .name("checkout-http")
                .app("website")
                .status((byte) 1)
                .build();

        when(entityWorkspaceAccessService.findAccessibleEntityForRequestWorkspace(10L))
                .thenReturn(Optional.of(checkout));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.contains(10L) && !ids.contains(20L)))).thenReturn(List.of(checkout));
        when(entityMonitorBindQueryService.findMonitorBinds(10L)).thenReturn(List.of(monitorBind));
        when(entityMonitorQueryService.findMonitorsByIds(Set.of(701L))).thenReturn(List.of(monitor));

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                10L, 1, "prod", "monitor-ownership");

        assertTrue(graph.getSourceKinds().containsAll(List.of("monitor-ownership", "monitor-bind")));
        assertFalse(graph.getEdges().stream().anyMatch(edge -> Long.valueOf(101L).equals(edge.getRelationId())));
        assertTrue(graph.getEdges().stream().anyMatch(edge ->
                Long.valueOf(501L).equals(edge.getRelationId())
                        && "10".equals(edge.getSourceNodeId())
                        && "monitor:701".equals(edge.getTargetNodeId())
                        && "monitor-bind".equals(edge.getRelationSource())));
        verify(entityRelationQueryService, never()).findEntityRelations(10L);
        verify(traceCallTopologyQueryService, never()).findTraceCallEdges(any(), any(), any(), any(), any());
    }

    @Test
    void includesImpactTimelineFromRelationMonitorBindAndEntityActivities() {
        ObserveEntity checkout = entity(10L, "service", "checkout-api", "commerce", "prod", "warning");
        ObserveEntity payment = entity(20L, "service", "payment-api", "commerce", "prod", "healthy");
        EntityRelation relation = relation(101L, 10L, 20L, "depends_on", "manual", 92);
        relation.setGmtUpdate(LocalDateTime.of(2026, 5, 19, 11, 10));
        EntityMonitorBind monitorBind = EntityMonitorBind.builder()
                .id(501L)
                .entityId(10L)
                .monitorId(701L)
                .bindSource("service.name")
                .status("active")
                .score(97)
                .gmtUpdate(LocalDateTime.of(2026, 5, 19, 11, 5))
                .build();
        Monitor monitor = Monitor.builder()
                .id(701L)
                .name("checkout-http")
                .app("website")
                .status((byte) 1)
                .build();
        EntityDefinitionActivity activity = EntityDefinitionActivity.builder()
                .id(901L)
                .entityId(10L)
                .activityType("definition_update")
                .summary("Definition updated")
                .detail("owner changed")
                .creator("alice")
                .gmtCreate(LocalDateTime.of(2026, 5, 19, 11, 12))
                .build();

        when(entityWorkspaceAccessService.findAccessibleEntityForRequestWorkspace(10L))
                .thenReturn(Optional.of(checkout));
        when(entityRelationQueryService.findEntityRelations(10L)).thenReturn(List.of(relation));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.containsAll(List.of(10L, 20L))))).thenReturn(List.of(checkout, payment));
        when(entityMonitorBindQueryService.findMonitorBinds(10L)).thenReturn(List.of(monitorBind));
        when(entityMonitorBindQueryService.findMonitorBinds(20L)).thenReturn(List.of());
        when(entityMonitorQueryService.findMonitorsByIds(Set.of(701L))).thenReturn(List.of(monitor));
        when(entityActivityReadModelService.findLatestDefinitionActivities(List.of(10L, 20L)))
                .thenReturn(Map.of(10L, activity));

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                10L, 1, "prod", null);

        assertEquals(List.of("entity-definition", "relation-updated", "monitor-bind-updated"),
                graph.getImpactTimeline().stream().map(EntityTopologyGraphInfo.TimelineEvent::getEventType).toList());
        assertEquals("Definition updated", graph.getImpactTimeline().getFirst().getTitle());
        assertEquals("owner changed", graph.getImpactTimeline().getFirst().getDetail());
        assertEquals("alice", graph.getImpactTimeline().getFirst().getActor());
        assertEquals("cmdb-manual-label", graph.getImpactTimeline().getFirst().getSourceKind());
        assertEquals("101", graph.getImpactTimeline().get(1).getEdgeId());
        assertEquals("monitor-bind:501", graph.getImpactTimeline().get(2).getEdgeId());
    }

    @Test
    void buildsDefaultTopologyFromAccessibleEntityCatalogWhenNoFocusEntityIsProvided() {
        ObserveEntity checkout = entity(10L, "service", "checkout-api", "commerce", "prod", "warning");
        ObserveEntity payment = entity(20L, "service", "payment-api", "commerce", "prod", "healthy");
        EntityRelation relation = relation(101L, 10L, 20L, "calls", "trace", 88);
        EntityMonitorBind monitorBind = EntityMonitorBind.builder()
                .id(501L)
                .entityId(10L)
                .monitorId(701L)
                .bindSource("service.name")
                .status("active")
                .score(97)
                .build();
        Monitor monitor = Monitor.builder()
                .id(701L)
                .name("checkout-http")
                .app("website")
                .status((byte) 1)
                .build();

        lenient().when(entityWorkspaceAccessService.findAccessibleEntitiesForRequestWorkspace(any(Pageable.class)))
                .thenReturn(List.of(checkout, payment));
        lenient().when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.containsAll(List.of(10L, 20L))))).thenReturn(List.of(checkout, payment));
        lenient().when(entityRelationQueryService.findEntityRelations(10L)).thenReturn(List.of(relation));
        lenient().when(entityRelationQueryService.findEntityRelations(20L)).thenReturn(List.of());
        lenient().when(entityMonitorBindQueryService.findMonitorBinds(10L)).thenReturn(List.of(monitorBind));
        lenient().when(entityMonitorBindQueryService.findMonitorBinds(20L)).thenReturn(List.of());
        lenient().when(entityMonitorQueryService.findMonitorsByIds(Set.of(701L))).thenReturn(List.of(monitor));

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                null, 1, null, null);

        assertTrue(graph.isApiBacked());
        assertNull(graph.getFocusEntityId());
        assertEquals(List.of("entity-relation", "monitor-bind"), graph.getSourceKinds());
        assertTrue(graph.getNodes().stream().anyMatch(node ->
                "10".equals(node.getId()) && "checkout-api".equals(node.getEntityName()) && !node.isFocus()));
        assertTrue(graph.getNodes().stream().anyMatch(node ->
                "monitor:701".equals(node.getId()) && node.getEvidenceBadges().contains("monitor-bind")));
        assertTrue(graph.getEdges().stream().anyMatch(edge ->
                Long.valueOf(101L).equals(edge.getRelationId())
                        && "10".equals(edge.getSourceNodeId())
                        && "20".equals(edge.getTargetNodeId())
                        && "calls".equals(edge.getRelationType())));
        assertTrue(graph.getEdges().stream().anyMatch(edge ->
                Long.valueOf(501L).equals(edge.getRelationId())
                        && "10".equals(edge.getSourceNodeId())
                        && "monitor:701".equals(edge.getTargetNodeId())));
        verify(entityWorkspaceAccessService).findAccessibleEntitiesForRequestWorkspace(argThat((Pageable pageable) ->
                pageable != null
                        && pageable.isPaged()
                        && pageable.getPageSize() == 65
                        && pageable.getSort().getOrderFor("gmtUpdate") != null
                        && pageable.getSort().getOrderFor("id") != null));
        verify(entityWorkspaceAccessService, never()).findAccessibleEntitiesForRequestWorkspace(any(Sort.class));
    }

    @Test
    void reportsDefaultEntitySeedTruncationWithoutProcessingTheProbeEntity() {
        List<ObserveEntity> candidates = new java.util.ArrayList<>();
        for (long id = 1; id <= 65; id++) {
            candidates.add(entity(id, "service", "service-" + id, "commerce", "prod", "healthy"));
        }
        List<ObserveEntity> retained = candidates.subList(0, 64);

        when(entityWorkspaceAccessService.findAccessibleEntitiesForRequestWorkspace(
                eq("prod"), any(Pageable.class)))
                .thenReturn(candidates);
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.size() == 64 && ids.contains(1L) && ids.contains(64L) && !ids.contains(65L))))
                .thenReturn(retained);

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                null, 1, "prod", "entity-relation");

        assertTrue(graph.isPartial());
        assertEquals(Set.of("entity_seed_limit"), graph.getPartialReasons());
        assertEquals(64, graph.getNodes().size());
        assertFalse(graph.getNodes().stream().anyMatch(node -> Long.valueOf(65L).equals(node.getEntityId())));
        assertEquals(0, graph.getEdgePage().getPageIndex());
        assertEquals(0, graph.getEdgePage().getPageSize());
        assertEquals(0, graph.getEdgePage().getTotalElements());
        assertFalse(graph.getEdgePage().isHasNext());
        verify(entityWorkspaceAccessService).findAccessibleEntitiesForRequestWorkspace(
                eq("prod"), argThat((Pageable pageable) -> pageable != null && pageable.getPageSize() == 65));
    }

    @Test
    void selectsRequestedEnvironmentBeforeApplyingDefaultSeedLimit() {
        ObserveEntity olderProductionEntity =
                entity(1000L, "service", "production-api", "commerce", "prod", "healthy");

        when(entityWorkspaceAccessService.findAccessibleEntitiesForRequestWorkspace(
                eq("prod"), any(Pageable.class))).thenReturn(List.of(olderProductionEntity));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(Set.of(1000L)))
                .thenReturn(List.of(olderProductionEntity));

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                null, 1, "prod", "entity-relation");

        assertFalse(graph.isPartial());
        assertEquals(Set.of(), graph.getPartialReasons());
        assertEquals(List.of(1000L),
                graph.getNodes().stream().map(EntityTopologyGraphInfo.Node::getEntityId).toList());
        verify(entityWorkspaceAccessService).findAccessibleEntitiesForRequestWorkspace(
                eq("prod"), argThat((Pageable pageable) ->
                        pageable != null
                                && pageable.getPageSize() == 65
                                && pageable.getSort().getOrderFor("gmtUpdate") != null
                                && pageable.getSort().getOrderFor("id") != null));
        verify(entityWorkspaceAccessService, never())
                .findAccessibleEntitiesForRequestWorkspace(any(Pageable.class));
    }

    @Test
    void reportsFocusedEdgePageEvidenceWithoutEntitySeedReason() {
        ObserveEntity checkout = entity(10L, "service", "checkout-api", "commerce", "prod", "warning");
        ObserveEntity payment = entity(20L, "service", "payment-api", "commerce", "prod", "healthy");
        ObserveEntity orders = entity(30L, "database", "orders-db", "commerce", "prod", "healthy");
        ObserveEntity cache = entity(40L, "middleware", "cache", "commerce", "prod", "healthy");
        List<EntityRelation> relations = List.of(
                relation(101L, 10L, 20L, "depends_on", "manual", 92),
                relation(102L, 10L, 30L, "depends_on", "manual", 91),
                relation(103L, 10L, 40L, "depends_on", "manual", 90));

        when(entityWorkspaceAccessService.findAccessibleEntityForRequestWorkspace(10L))
                .thenReturn(Optional.of(checkout));
        when(entityRelationQueryService.findEntityRelations(10L)).thenReturn(relations);
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.containsAll(List.of(10L, 20L, 30L, 40L)))))
                .thenReturn(List.of(checkout, payment, orders, cache));

        EntityTopologyGraphInfo firstPage = entityTopologyQueryService.buildFocusedTopology(
                10L, 1, "prod", "entity-relation", null, null, "depends_on", false, 0, 2);
        EntityTopologyGraphInfo secondPage = entityTopologyQueryService.buildFocusedTopology(
                10L, 1, "prod", "entity-relation", null, null, "depends_on", false, 1, 2);

        assertTrue(firstPage.isPartial());
        assertEquals(Set.of("edge_page"), firstPage.getPartialReasons());
        assertEquals(2, firstPage.getEdges().size());
        assertEquals(0, firstPage.getEdgePage().getPageIndex());
        assertEquals(2, firstPage.getEdgePage().getPageSize());
        assertEquals(3, firstPage.getEdgePage().getTotalElements());
        assertTrue(firstPage.getEdgePage().isHasNext());

        assertTrue(secondPage.isPartial());
        assertEquals(Set.of("edge_page"), secondPage.getPartialReasons());
        assertEquals(1, secondPage.getEdges().size());
        assertEquals(1, secondPage.getEdgePage().getPageIndex());
        assertEquals(2, secondPage.getEdgePage().getPageSize());
        assertEquals(3, secondPage.getEdgePage().getTotalElements());
        assertFalse(secondPage.getEdgePage().isHasNext());
    }

    @Test
    void preservesRequestedEdgePageEvidenceWhenFocusedGraphIsEmpty() {
        when(entityWorkspaceAccessService.findAccessibleEntityForRequestWorkspace(999L))
                .thenReturn(Optional.empty());

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                999L, 1, "prod", "entity-relation", null, null, null, false, 2, 25);

        assertTrue(graph.isPartial());
        assertEquals(Set.of("edge_page"), graph.getPartialReasons());
        assertEquals(2, graph.getEdgePage().getPageIndex());
        assertEquals(25, graph.getEdgePage().getPageSize());
        assertEquals(0, graph.getEdgePage().getTotalElements());
        assertFalse(graph.getEdgePage().isHasNext());
    }

    @Test
    void readsObservedCallsWithoutAnEntitySeedAndAcceptsExistingExploreLinks() {
        var graph = entityTopologyQueryService.buildFocusedTopology(
                "default", null, 1, null, "otel", 1000L, 2000L, null, true, 0, 50);
        verify(traceCallTopologyQueryService).findTraceCallEdgesForOverview("default", null, 1000L, 2000L, true);
        assertTrue(graph.isApiBacked());
    }

    @Test
    void bindsContinuationToTheOriginalScopeAndSkipsUnrelatedRelationTypes() {
        var shallow = new ServiceGraphFocus("orders", "store", "both", 1);
        var deep = new ServiceGraphFocus("orders", "store", "both", 2);
        var model = new TraceCallTopologyReadModel(Map.of(), List.of());
        String next = "d" + "a".repeat(64);
        when(traceCallTopologyQueryService.batch("team-a", "prod", 1000L, 2000L, shallow, true, ""))
                .thenReturn(new TraceCallTopologyQueryService.Batch(model, next));
        when(traceCallTopologyQueryService.batch("team-a", "prod", 1000L, 2000L, shallow, true, next))
                .thenReturn(new TraceCallTopologyQueryService.Batch(model, null));
        var empty = entityTopologyQueryService.serviceRelations("team-a", "prod", 1000L, 2000L, deep, true, "monitors", null);
        assertTrue(empty.graph().getEdges().isEmpty());
        assertTrue(empty.sampleTimes().isEmpty());
        assertNull(empty.nextCursor());
        verifyNoInteractions(traceCallTopologyQueryService);

        String cursor = entityTopologyQueryService.serviceRelations("team-a", "prod", 1000L, 2000L, shallow, true, null, null).nextCursor();
        assertThrows(ObservabilityQueryRequestException.class, () ->
                entityTopologyQueryService.serviceRelations("team-b", "prod", 1000L, 2000L, shallow, true, null, cursor));
        assertThrows(ObservabilityQueryRequestException.class, () ->
                entityTopologyQueryService.serviceRelations("team-a", "prod", 1000L, 2000L, deep, true, null, cursor));
        assertNull(entityTopologyQueryService.serviceRelations("team-a", "prod", 1000L, 2000L, shallow, true, null, cursor).nextCursor());
    }

    @Test
    void keepsPeerEvidenceAndIgnoresOperationNamesWhenComputingSources() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var peer = new ObservedService("team-a", "prod", "shop", "orders", "postgresql", "db.name");
        var observed = new TraceCallTopologyEdgeInfo(source.edgeIdTo(peer), null, null, "trace", "span", "manual-dependency",
                null, null, "active", 100, new TraceCallTopologyEdgeInfo.RedMetrics(null, 1L, 0D, 0L, 8D, 8D), source, peer, 1540L);
        var model = new TraceCallTopologyReadModel(Map.of(), List.of(observed));
        when(traceCallTopologyQueryService.batch("team-a", "prod", 1000L, 2000L, null, true, ""))
                .thenReturn(new TraceCallTopologyQueryService.Batch(model, null));

        var page = entityTopologyQueryService.serviceRelations("team-a", "prod", 1000L, 2000L, null, true, null, null);
        var edge = page.graph().getEdges().getFirst();
        assertEquals(List.of("otlp-trace-call", "inferred-peer", "db.name", "trace", "manual-dependency"), edge.getEvidenceBadges());
        assertEquals(List.of("otlp-trace-call"), page.graph().getSourceKinds());
        assertEquals(Map.of(edge.getId(), 1540L), page.sampleTimes());
    }

    @Test
    void serviceMapUsesObservedRemoteIdentityAcrossDisplayAliases() {
        var source = new ObservedService("team-a", "prod", "store", "web");
        var remote = new ObservedService("team-a", "staging", "commerce", "stock-api");
        var stock = entity(27L, "service", "otel-123", "commerce", "staging", "unknown");
        stock.setDisplayName("Stock department");
        var call = new TraceCallTopologyEdgeInfo(source.edgeIdTo(remote), null, 27L, "trace", "span", "lookup", null, null,
                "active", 100, new TraceCallTopologyEdgeInfo.RedMetrics(null, 1L, 0D, 0L, 8D, 8D), source, remote);
        var model = new TraceCallTopologyReadModel(Map.of(27L, stock), List.of(call));
        when(traceCallTopologyQueryService.batch("team-a", "prod", 1000L, 2000L, null, true, ""))
                .thenReturn(new TraceCallTopologyQueryService.Batch(model, null));
        var page = entityTopologyQueryService.serviceRelations("team-a", "prod", 1000L, 2000L, null, true, null, null);
        var node = page.graph().getNodes().stream().filter(n -> remote.nodeId().equals(n.getId())).findFirst().orElseThrow();
        assertEquals("stock-api", node.getEntityName());
        assertEquals("commerce", node.getNamespace());
        assertEquals("staging", node.getEnvironment());
        assertEquals(27L, node.getEntityId());
        assertEquals(remote.nodeId(), page.graph().getEdges().getFirst().getTargetNodeId());
    }

    @Test
    void serviceDependenciesKeepRetargetedSamplesAndExposeTheOriginalPeer() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var target = new ObservedService("team-a", "prod", "shop", "payments");
        var targetEntity = entity(20L, "service", "payments", "shop", "prod", "healthy");
        var retargeted = new TraceCallTopologyEdgeInfo(
                "trace-call:retargeted", 10L, 20L, "trace-1", "span-1", "POST /pay",
                "2026-12-08T10:00:00Z", "2026-12-08T10:05:00Z", "active", 100,
                new TraceCallTopologyEdgeInfo.RedMetrics(1D / 3600D, 1L, 0D, 0L, 7D, 7D),
                source, target, 1_710_000_001_000L, "manual-retarget", "orders");
        var sourceEntity = entity(10L, "service", "checkout", "shop", "prod", "healthy");
        var model = new TraceCallTopologyReadModel(Map.of(10L, sourceEntity, 20L, targetEntity), List.of(retargeted));
        when(traceCallTopologyQueryService.dependencies(
                "team-a", "prod", 1000L, 2000L, null, true)).thenReturn(model);

        var graph = entityTopologyQueryService.serviceDependencies(
                "team-a", "prod", 1000L, 2000L, null, true, null, 0, 25);

        var edge = graph.getEdges().getFirst();
        assertEquals("trace-call:retargeted", edge.getId());
        assertEquals("trace-1", edge.getSampleTraceId());
        assertEquals("span-1", edge.getSampleSpanId());
        assertEquals(1L, edge.getRedMetrics().getRequestCount());
        assertEquals("manual-retarget", edge.getRelationSource());
        assertEquals("orders", edge.getTargetRef());
        assertEquals(target.nodeId(), edge.getTargetNodeId());
    }

    @Test
    void relationBatchesShowDeclaredDependenciesWithoutFabricatingSampleTimes() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var target = new ObservedService("team-a", "prod", "shop", "payments");
        var declared = new TraceCallTopologyEdgeInfo(
                "manual-dependency:9", 10L, 20L, null, null, null, null, null,
                "active", 100, null,
                source, target, null, "manual-dependency", null);
        var model = new TraceCallTopologyReadModel(Map.of(
                10L, entity(10L, "service", "checkout", "shop", "prod", "healthy"),
                20L, entity(20L, "service", "payments", "shop", "prod", "healthy")), List.of(declared));
        when(traceCallTopologyQueryService.batch("team-a", "prod", 1000L, 2000L, null, true, ""))
                .thenReturn(new TraceCallTopologyQueryService.Batch(model, null));

        var page = entityTopologyQueryService.serviceRelations(
                "team-a", "prod", 1000L, 2000L, null, true, null, null);

        assertEquals("manual-dependency", page.graph().getEdges().getFirst().getRelationSource());
        var edge = page.graph().getEdges().getFirst();
        assertNull(edge.getSampleTraceId());
        assertNull(edge.getTargetRef());
        assertNull(edge.getRedMetrics().getRequestCount());
        assertEquals(List.of("manual-dependency"), edge.getEvidenceBadges());
        assertEquals(2, page.graph().getNodes().size());
        assertTrue(page.graph().getNodes().stream().allMatch(node -> node.getRedMetrics().getRequestCount() == null));
        assertTrue(page.sampleTimes().isEmpty());
    }

    @Test
    void queriesDefaultTraceOverviewWithoutSeedScopeSoLargeGraphsAreNotTruncated() {
        ObserveEntity caller = entity(100L, "service", "caller", "scale-mix", "prod", "unknown");
        TraceCallTopologyEdgeInfo traceEdge = new TraceCallTopologyEdgeInfo(
                "trace-call:100:200:trace-domain-00",
                100L,
                200L,
                "trace-domain-00",
                "span-domain-00",
                "CALL hb-mix-1780329856-svc-00-000",
                "2026-05-20T03:01:00Z",
                "2026-05-20T03:08:00Z",
                "ok",
                100,
                new TraceCallTopologyEdgeInfo.RedMetrics(1D / 3600D, 1L, 0D, 0L, 42D, 21D)
        );
        ObserveEntity leaf = entity(200L, "service", "hb-mix-1780329856-svc-00-000",
                "scale-mix", "prod", "healthy");

        when(traceCallTopologyQueryService.findTraceCallEdgesForOverview(
                eq("prod"), eq(1710000000000L), eq(1710003600000L), eq(true))).thenReturn(
                        new TraceCallTopologyReadModel(Map.of(100L, caller, 200L, leaf), List.of(traceEdge)));

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                null, 2, "prod", "otlp-trace-call", 1710000000000L, 1710003600000L);

        assertEquals(1, graph.getEdges().size());
        assertTrue(graph.getSourceKinds().contains("otlp-trace-call"));
        assertTrue(graph.getNodes().stream().anyMatch(node ->
                "hb-mix-1780329856-svc-00-000".equals(node.getEntityName())));
        assertEquals(2, graph.getNodes().size());
        verify(entityWorkspaceAccessService, never()).findAccessibleEntitiesForRequestWorkspace(eq("prod"), any(Pageable.class));
        verify(traceCallTopologyQueryService, never()).findTraceCallEdges(any(), any(), any(), any(), any());
    }

    @Test
    void leavesSourceKindsEmptyWhenDefaultTopologyHasOnlyIsolatedNodes() {
        ObserveEntity checkout = entity(10L, "service", "checkout-api", "commerce", "prod", "warning");
        ObserveEntity payment = entity(20L, "service", "payment-api", "commerce", "prod", "healthy");

        when(entityWorkspaceAccessService.findAccessibleEntitiesForRequestWorkspace(
                eq("prod"), any(Pageable.class)))
                .thenReturn(List.of(checkout, payment));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.containsAll(List.of(10L, 20L))))).thenReturn(List.of(checkout, payment));
        when(entityRelationQueryService.findEntityRelations(10L)).thenReturn(List.of());
        when(entityRelationQueryService.findEntityRelations(20L)).thenReturn(List.of());

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                null, 1, "prod", "entity-relation");

        assertEquals(List.of(), graph.getSourceKinds());
        assertEquals(List.of(10L, 20L),
                graph.getNodes().stream().map(EntityTopologyGraphInfo.Node::getEntityId).toList());
        assertEquals(List.of(), graph.getEdges());
    }

    @Test
    void buildsFocusedEntityTopologyFromPersistedRelations() {
        ObserveEntity checkout = entity(10L, "service", "checkout-api", "commerce", "prod", "warning");
        ObserveEntity orders = entity(20L, "database", "orders-db", "commerce", "prod", "healthy");
        ObserveEntity cache = entity(30L, "middleware", "redis", "commerce", "prod", "critical");
        EntityRelation ordersRelation = relation(101L, 10L, 20L, "depends_on", "manual", 92);
        EntityRelation cacheRelation = relation(102L, 30L, 10L, "monitors", "monitor_bind", 84);

        when(entityWorkspaceAccessService.findAccessibleEntityForRequestWorkspace(10L))
                .thenReturn(Optional.of(checkout));
        when(entityRelationQueryService.findEntityRelations(10L)).thenReturn(List.of(ordersRelation, cacheRelation));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.containsAll(List.of(10L, 20L, 30L))))).thenReturn(List.of(checkout, orders, cache));

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                10L, 1, "prod", null);

        assertTrue(graph.isApiBacked());
        assertEquals(10L, graph.getFocusEntityId());
        assertEquals(1, graph.getDepth());
        assertEquals(List.of("entity-relation"), graph.getSourceKinds());
        assertEquals(List.of(10L, 20L, 30L),
                graph.getNodes().stream().map(EntityTopologyGraphInfo.Node::getEntityId).toList());
        assertEquals(2, graph.getEdges().size());
        assertFalse(graph.isPartial());
        assertEquals(Set.of(), graph.getPartialReasons());
        assertEquals(0, graph.getEdgePage().getPageIndex());
        assertEquals(0, graph.getEdgePage().getPageSize());
        assertEquals(2, graph.getEdgePage().getTotalElements());
        assertFalse(graph.getEdgePage().isHasNext());
        assertTrue(graph.getNodes().stream().filter(EntityTopologyGraphInfo.Node::isFocus).anyMatch(node ->
                Long.valueOf(10L).equals(node.getEntityId())
                        && "checkout-api".equals(node.getEntityName())
                        && "warning".equals(node.getHealth())));
        assertTrue(graph.getEdges().stream().anyMatch(edge ->
                Long.valueOf(101L).equals(edge.getRelationId())
                        && Long.valueOf(10L).equals(edge.getSourceEntityId())
                        && Long.valueOf(20L).equals(edge.getTargetEntityId())
                        && "depends_on".equals(edge.getRelationType())
                        && edge.getEvidenceBadges().contains("manual")));
        verify(entityRelationQueryService).findEntityRelations(10L);
    }

    @Test
    void derivesServicePodHostOwnershipFromCanonicalIdentityEvidence() {
        ObserveEntity checkout = entity(10L, "service", "checkout-api", "commerce", "prod", "warning");
        ObserveEntity pod = entity(20L, "k8s_pod", "checkout-v1-7d9", "commerce", "prod", "healthy");
        ObserveEntity host = entity(30L, "host", "node-a", "commerce", "prod", "healthy");
        EntityIdentity servicePodIdentity = identity(10L, "k8s.pod.name", "checkout-v1-7d9");
        EntityIdentity serviceHostIdentity = identity(10L, "host.name", "node-a");
        EntityIdentity podIdentity = identity(20L, "k8s.pod.name", "checkout-v1-7d9");
        EntityIdentity podHostIdentity = identity(20L, "host.name", "node-a");
        EntityIdentity hostIdentity = identity(30L, "host.name", "node-a");

        when(entityWorkspaceAccessService.findAccessibleEntityForRequestWorkspace(10L))
                .thenReturn(Optional.of(checkout));
        when(entityRelationQueryService.findEntityRelations(10L)).thenReturn(List.of());
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.equals(Set.of(10L))))).thenReturn(List.of(checkout));
        when(entityIdentityReadModelService.findIdentities(10L))
                .thenReturn(List.of(servicePodIdentity, serviceHostIdentity));
        when(entityIdentityReadModelService.findMatchingIdentities(
                Set.of("k8s.pod.name", "host.name"), Set.of("checkout-v1-7d9", "node-a")))
                .thenReturn(List.of(servicePodIdentity, serviceHostIdentity, podIdentity, podHostIdentity, hostIdentity));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(Set.of(20L, 30L)))
                .thenReturn(List.of(pod, host));
        when(entityIdentityReadModelService.findIdentities(20L)).thenReturn(List.of(podIdentity, podHostIdentity));
        when(entityIdentityReadModelService.findIdentities(30L)).thenReturn(List.of(hostIdentity));
        when(entityMonitorBindQueryService.findMonitorBinds(10L)).thenReturn(List.of());
        when(entityMonitorBindQueryService.findMonitorBinds(20L)).thenReturn(List.of());
        when(entityMonitorBindQueryService.findMonitorBinds(30L)).thenReturn(List.of());

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                10L, 1, "prod", null);

        assertTrue(graph.getSourceKinds().contains("k8s-workload"));
        assertTrue(graph.getNodes().stream().anyMatch(node ->
                Long.valueOf(20L).equals(node.getEntityId()) && "checkout-v1-7d9".equals(node.getEntityName())));
        assertTrue(graph.getNodes().stream().anyMatch(node ->
                Long.valueOf(30L).equals(node.getEntityId()) && "node-a".equals(node.getEntityName())));
        assertTrue(graph.getEdges().stream().anyMatch(edge ->
                Long.valueOf(10L).equals(edge.getSourceEntityId())
                        && Long.valueOf(20L).equals(edge.getTargetEntityId())
                        && "deployed_on".equals(edge.getRelationType())
                        && "k8s-workload".equals(edge.getRelationSource())
                        && edge.getEvidenceBadges().contains("k8s.pod.name")));
        assertTrue(graph.getEdges().stream().anyMatch(edge ->
                Long.valueOf(20L).equals(edge.getSourceEntityId())
                        && Long.valueOf(30L).equals(edge.getTargetEntityId())
                        && "runs_on".equals(edge.getRelationType())
                        && "k8s-workload".equals(edge.getRelationSource())
                        && edge.getEvidenceBadges().contains("host.name")));
    }

    @Test
    void appliesRelationTypeAndEdgePaginationToFocusedTopology() {
        ObserveEntity checkout = entity(10L, "service", "checkout-api", "commerce", "prod", "warning");
        ObserveEntity orders = entity(20L, "database", "orders-db", "commerce", "prod", "healthy");
        ObserveEntity payment = entity(30L, "service", "payment-api", "commerce", "prod", "healthy");
        EntityRelation ordersRelation = relation(101L, 10L, 20L, "depends_on", "manual", 92);
        EntityRelation paymentRelation = relation(102L, 10L, 30L, "depends_on", "manual", 91);
        EntityRelation monitorRelation = relation(103L, 30L, 10L, "monitors", "monitor_bind", 84);

        when(entityWorkspaceAccessService.findAccessibleEntityForRequestWorkspace(10L))
                .thenReturn(Optional.of(checkout));
        when(entityRelationQueryService.findEntityRelations(10L))
                .thenReturn(List.of(ordersRelation, paymentRelation, monitorRelation));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.containsAll(List.of(10L, 20L, 30L)))))
                .thenReturn(List.of(checkout, orders, payment));

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                10L, 1, "prod", "entity-relation", null, null,
                "depends_on", true, 0, 1);

        assertEquals(1, graph.getEdges().size());
        assertEquals(101L, graph.getEdges().getFirst().getRelationId());
        assertEquals("depends_on", graph.getEdges().getFirst().getRelationType());
        assertEquals(List.of(10L, 20L),
                graph.getNodes().stream().map(EntityTopologyGraphInfo.Node::getEntityId).toList());
    }

    @Test
    void includesBoundMonitorEvidenceInFocusedTopology() {
        ObserveEntity checkout = entity(10L, "service", "checkout-api", "commerce", "prod", "warning");
        EntityMonitorBind monitorBind = EntityMonitorBind.builder()
                .id(501L)
                .entityId(10L)
                .monitorId(701L)
                .bindType("manual")
                .bindSource("service.name")
                .status("active")
                .score(97)
                .build();
        Monitor monitor = Monitor.builder()
                .id(701L)
                .name("checkout-http")
                .app("website")
                .instance("https://checkout.example")
                .status((byte) 1)
                .build();

        when(entityWorkspaceAccessService.findAccessibleEntityForRequestWorkspace(10L))
                .thenReturn(Optional.of(checkout));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.contains(10L)))).thenReturn(List.of(checkout));
        when(entityMonitorBindQueryService.findMonitorBinds(10L)).thenReturn(List.of(monitorBind));
        when(entityMonitorQueryService.findMonitorsByIds(argThat(ids ->
                ids != null && ids.contains(701L)))).thenReturn(List.of(monitor));

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                10L, 1, "prod", null);

        assertTrue(graph.getSourceKinds().containsAll(List.of("entity-relation", "monitor-bind")));
        assertTrue(graph.getNodes().stream().anyMatch(node ->
                "monitor:701".equals(node.getId())
                        && Long.valueOf(701L).equals(node.getEntityId())
                        && "checkout-http".equals(node.getEntityName())
                        && "monitor".equals(node.getEntityType())
                        && "prod".equals(node.getEnvironment())
                        && "healthy".equals(node.getHealth())
                        && node.getEvidenceBadges().contains("monitor-bind")));
        assertTrue(graph.getEdges().stream().anyMatch(edge ->
                Long.valueOf(501L).equals(edge.getRelationId())
                        && "10".equals(edge.getSourceNodeId())
                        && "monitor:701".equals(edge.getTargetNodeId())
                        && Long.valueOf(10L).equals(edge.getSourceEntityId())
                        && edge.getTargetEntityId() == null
                        && "monitor:701".equals(edge.getTargetRef())
                        && "monitors".equals(edge.getRelationType())
                        && "monitor-bind".equals(edge.getRelationSource())
                        && "active".equals(edge.getStatus())
                        && Integer.valueOf(97).equals(edge.getScore())
                        && edge.getEvidenceBadges().contains("service.name")));
        verify(entityMonitorBindQueryService).findMonitorBinds(10L);
        verify(entityMonitorQueryService).findMonitorsByIds(Set.of(701L));
    }

    @Test
    void includesTraceCallEvidenceInFocusedTopology() {
        ObserveEntity checkout = entity(10L, "service", "checkout-api", "commerce", "prod", "warning");
        ObserveEntity payment = entity(20L, "service", "payment-api", "commerce", "prod", "healthy");
        TraceCallTopologyEdgeInfo traceEdge = new TraceCallTopologyEdgeInfo(
                "trace-call:10:20:trace-1",
                10L,
                20L,
                "trace-1",
                "span-1",
                "POST /pay",
                "2026-05-20T03:01:00Z",
                "2026-05-20T03:08:00Z",
                "error",
                60,
                new TraceCallTopologyEdgeInfo.RedMetrics(2D / 3600D, 2L, 0.5D, 1L, 300D, 200D)
        );

        when(entityWorkspaceAccessService.findAccessibleEntityForRequestWorkspace(10L))
                .thenReturn(Optional.of(checkout));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.contains(10L)))).thenReturn(List.of(checkout));
        when(traceCallTopologyQueryService.findTraceCallEdges(argThat(entities ->
                entities != null && entities.stream().anyMatch(entity -> Long.valueOf(10L).equals(entity.getId()))),
                eq("prod"), eq(1710000000000L), eq(1710003600000L), eq(false))).thenReturn(
                        new TraceCallTopologyReadModel(Map.of(20L, payment), List.of(traceEdge)));

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                10L, 1, "prod", "otlp-trace-call", 1710000000000L, 1710003600000L,
                null, false, null, null);

        assertTrue(graph.getSourceKinds().contains("otlp-trace-call"));
        EntityTopologyGraphInfo.Node paymentNode = graph.getNodes().stream()
                .filter(node -> Long.valueOf(20L).equals(node.getEntityId()))
                .findFirst()
                .orElseThrow();
        assertEquals("payment-api", paymentNode.getEntityName());
        assertEquals("service", paymentNode.getEntityType());
        assertEquals(2L, paymentNode.getRedMetrics().getRequestCount());
        assertEquals(1L, paymentNode.getRedMetrics().getErrorCount());
        assertEquals(300D, paymentNode.getRedMetrics().getLatencyP95Ms(), 0.000001D);

        EntityTopologyGraphInfo.Edge graphEdge = graph.getEdges().stream()
                .filter(edge -> "trace-call".equals(edge.getRelationType()))
                .findFirst()
                .orElseThrow();
        assertNull(graphEdge.getRelationId());
        assertEquals("10", graphEdge.getSourceNodeId());
        assertEquals("20", graphEdge.getTargetNodeId());
        assertEquals(10L, graphEdge.getSourceEntityId());
        assertEquals(20L, graphEdge.getTargetEntityId());
        assertEquals("trace:trace-1", graphEdge.getTargetRef());
        assertEquals("trace-1", graphEdge.getSampleTraceId());
        assertEquals("span-1", graphEdge.getSampleSpanId());
        assertEquals("2026-05-20T03:01:00Z", graphEdge.getFirstSeen());
        assertEquals("2026-05-20T03:08:00Z", graphEdge.getLastSeen());
        assertEquals("otlp-trace-call", graphEdge.getRelationSource());
        assertEquals("error", graphEdge.getStatus());
        assertEquals(60, graphEdge.getScore());
        assertTrue(graphEdge.getEvidenceBadges().contains("POST /pay"));
        assertEquals(2L, graphEdge.getRedMetrics().getRequestCount());
        assertEquals(1L, graphEdge.getRedMetrics().getErrorCount());
        assertEquals(0.5D, graphEdge.getRedMetrics().getErrorRate(), 0.000001D);
        assertEquals(2D / 3600D, graphEdge.getRedMetrics().getRequestRatePerSecond(), 0.000001D);
        assertEquals(300D, graphEdge.getRedMetrics().getLatencyP95Ms(), 0.000001D);
        verify(traceCallTopologyQueryService).findTraceCallEdges(argThat(entities ->
                entities != null && entities.stream().anyMatch(entity -> Long.valueOf(10L).equals(entity.getId()))),
                eq("prod"), eq(1710000000000L), eq(1710003600000L), eq(false));
    }

    @Test
    void skipsTraceDiscoveryWhenSourceKindExcludesTraceCalls() {
        ObserveEntity checkout = entity(10L, "service", "checkout-api", "commerce", "prod", "warning");

        when(entityWorkspaceAccessService.findAccessibleEntityForRequestWorkspace(10L))
                .thenReturn(Optional.of(checkout));
        when(entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(argThat(ids ->
                ids != null && ids.contains(10L)))).thenReturn(List.of(checkout));

        EntityTopologyGraphInfo graph = entityTopologyQueryService.buildFocusedTopology(
                10L, 1, "prod", "monitor-bind", 1710000000000L, 1710003600000L);

        assertEquals(List.of(), graph.getSourceKinds());
        assertEquals(List.of(), graph.getEdges());
        verify(traceCallTopologyQueryService, never()).findTraceCallEdges(any(), any(), any(), any(), any());
    }

    private static ObserveEntity entity(Long id,
                                        String type,
                                        String name,
                                        String namespace,
                                        String environment,
                                        String status) {
        return ObserveEntity.builder()
                .id(id)
                .type(type)
                .name(name)
                .namespace(namespace)
                .environment(environment)
                .status(status)
                .build();
    }

    private static EntityRelation relation(Long id,
                                           Long sourceEntityId,
                                           Long targetEntityId,
                                           String relationType,
                                           String relationSource,
                                           Integer score) {
        return EntityRelation.builder()
                .id(id)
                .sourceEntityId(sourceEntityId)
                .targetEntityId(targetEntityId)
                .relationType(relationType)
                .relationSource(relationSource)
                .status("confirmed")
                .score(score)
                .build();
    }

    private static EntityIdentity identity(Long entityId, String key, String value) {
        return EntityIdentity.builder()
                .entityId(entityId)
                .identityKey(key)
                .identityValue(value)
                .normalizedValue(value.toLowerCase(java.util.Locale.ROOT))
                .priority(90)
                .build();
    }
}
