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
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.dao.ObserveEntityDao;
import org.apache.hertzbeat.manager.dao.ServiceDependencyDecisionDao;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository.ServiceGraphFocus;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.web.server.ResponseStatusException;

@ExtendWith(MockitoExtension.class)
class ServiceDependencyDecisionServiceTest {

    private static final long START = 1_710_000_000_000L;
    private static final long END = 1_710_003_600_000L;

    @Mock
    private ObserveEntityDao entities;

    @Mock
    private EntityIdentityQueryService identities;

    @Mock
    private ObservedServiceRegistry registry;

    @Mock
    private ServiceDependencyDecisionDao decisions;

    @Mock
    private TraceCallTopologyQueryService trace;

    private ServiceDependencyDecisionService service;

    @BeforeEach
    void setUp() {
        AuthTokenRequestContext.bindWorkspaceId("team-a");
        service = new ServiceDependencyDecisionService(entities, identities, registry, decisions, trace);
        lenient().when(registry.matches(eq("team-a"), anyList())).thenAnswer(invocation -> {
            List<String> names = invocation.getArgument(1);
            String requestedName = names.getFirst();
            var archive = shopArchive(10L, requestedName, "shop");
            return Map.of(new ServiceAssignment.Key("team-a", "shop", requestedName),
                    List.of(archive));
        });
    }

    @AfterEach
    void tearDown() {
        AuthTokenRequestContext.clear();
    }

    @Test
    void ignoreAcceptsOnlyRealCallerInferredPeerInExactSourceWindow() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var peer = new ObservedService("team-a", "prod", "commerce", "orders",
                "postgresql", "db.collection.name");
        var edgeId = source.edgeIdTo(peer);
        assertTrue(edgeId.length() > 128);
        var inferred = edge(edgeId, 10L, null, source, peer);
        when(trace.dependenciesEvidence("team-a", "prod", START, END,
                new ServiceGraphFocus("checkout", "shop", "downstream", 1), true))
                .thenReturn(new TraceCallTopologyReadModel(Map.of(), List.of(inferred)));
        when(decisions.findByDecisionKeyAndWorkspaceId(any(), any())).thenReturn(Optional.empty());
        when(decisions.saveAndFlush(any())).thenAnswer(invocation -> {
            var saved = invocation.getArgument(0, ServiceDependencyDecision.class);
            saved.setId(9L);
            saved.setRevision(0L);
            return saved;
        });

        var result = service.change(change("checkout", "shop", "prod", START, END,
                edgeId, 10L, null, "ignore", null));

        assertEquals("ignore", result.mode());
        assertEquals("orders", result.peerName());
        verify(decisions).saveAndFlush(any(ServiceDependencyDecision.class));
    }

    @Test
    void ignoreRejectsReportedBothEndsAndOutsideTheRequestedWindow() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var reported = new ObservedService("team-a", "prod", "shop", "payments");
        var bothEnds = edge("reported", 10L, 20L, source, reported);
        when(trace.dependenciesEvidence("team-a", "prod", START, END,
                new ServiceGraphFocus("checkout", "shop", "downstream", 1), true))
                .thenReturn(new TraceCallTopologyReadModel(Map.of(), List.of(bothEnds)));

        var failure = assertThrows(ResponseStatusException.class,
                () -> service.change(change("checkout", "shop", "prod", START, END,
                        "reported", null, null, "ignore", null)));

        assertEquals(HttpStatus.BAD_REQUEST, failure.getStatusCode());
        verify(decisions, never()).saveAndFlush(any());
    }

    @Test
    void retargetUsesTheDecisionSourceDeploymentInsteadOfTheArchiveEnvironment() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var peer = new ObservedService("team-a", "prod", "commerce", "orders",
                "postgresql", "db.name");
        when(trace.dependenciesEvidence("team-a", "prod", START, END,
                new ServiceGraphFocus("checkout", "shop", "downstream", 1), true))
                .thenReturn(new TraceCallTopologyReadModel(Map.of(),
                        List.of(edge("inferred", 10L, null, source, peer))));
        when(entities.findFirstByWorkspaceIdAndId("team-a", 20L))
                .thenReturn(Optional.of(ObserveEntity.builder().id(20L).type("service")
                        .name("payments").displayName("payments").environment("staging")
                        .workspaceId("team-a").build()));
        when(decisions.findByDecisionKeyAndWorkspaceId(any(), any())).thenReturn(Optional.empty());
        when(decisions.saveAndFlush(any())).thenAnswer(invocation -> {
            var saved = invocation.getArgument(0, ServiceDependencyDecision.class);
            saved.setId(9L);
            saved.setRevision(0L);
            return saved;
        });

        service.change(change("checkout", "shop", "prod", START, END,
                "inferred", null, 20L, "retarget", null));

        ArgumentCaptor<ServiceDependencyDecision> saved = ArgumentCaptor.forClass(ServiceDependencyDecision.class);
        verify(decisions).saveAndFlush(saved.capture());
        assertEquals("prod", saved.getValue().getTargetEnvironment());
    }

    @Test
    void declareRequiresRegisteredSourceAndTargetAndStoresNoSyntheticSamples() {
        var target = ObserveEntity.builder().id(20L).type("service").name("payments")
                .displayName("payments").namespace("shop").environment("prod").workspaceId("team-a").build();
        when(entities.findFirstByWorkspaceIdAndId("team-a", 20L)).thenReturn(Optional.of(target));
        when(decisions.findByDecisionKeyAndWorkspaceId(any(), any())).thenReturn(Optional.empty());
        when(decisions.saveAndFlush(any())).thenAnswer(invocation -> {
            var saved = invocation.getArgument(0, ServiceDependencyDecision.class);
            saved.setId(11L);
            saved.setRevision(0L);
            return saved;
        });

        var result = service.change(change("checkout", "shop", "prod", START, END,
                null, 10L, 20L, "declare", null));

        assertEquals("declare", result.mode());
        assertEquals("payments", result.peerName());
        assertEquals(20L, result.targetEntityId());
        verify(decisions).saveAndFlush(any(ServiceDependencyDecision.class));
    }

    @Test
    void rejectsDetachedLogicalSourceForDeclaration() {
        var serviceName = "not-checkout";
        var key = new ServiceAssignment.Key("team-a", "shop", serviceName);
        when(registry.matches("team-a", List.of(serviceName))).thenReturn(Map.of(key, List.of()));

        var failure = assertThrows(ResponseStatusException.class,
                () -> service.change(change(serviceName, "shop", "prod", START, END,
                        null, 10L, 20L, "declare", null)));

        assertEquals(HttpStatus.BAD_REQUEST, failure.getStatusCode());
        verify(decisions, never()).saveAndFlush(any());
    }

    @Test
    void declarationUsesManualBindingAcrossEnvironments() {
        var observedAlias = "checkout-observed";
        var key = new ServiceAssignment.Key("team-a", "shop", observedAlias);
        var boundSource = shopArchive(30L, "checkout-catalog", "shop");
        when(registry.matches("team-a", List.of(observedAlias)))
                .thenReturn(Map.of(key, List.of(boundSource)));
        var target = shopArchive(20L, "payments", "shop");
        when(entities.findFirstByWorkspaceIdAndId("team-a", 20L)).thenReturn(Optional.of(target));
        when(decisions.findByDecisionKeyAndWorkspaceId(any(), any())).thenReturn(Optional.empty());
        when(decisions.saveAndFlush(any())).thenAnswer(invocation -> {
            var saved = invocation.getArgument(0, ServiceDependencyDecision.class);
            saved.setId(11L);
            saved.setRevision(0L);
            return saved;
        });

        service.change(change(observedAlias, "shop", "prod", START, END,
                null, 30L, 20L, "declare", null));

        ArgumentCaptor<ServiceDependencyDecision> saved = ArgumentCaptor.forClass(ServiceDependencyDecision.class);
        verify(decisions).saveAndFlush(saved.capture());
        assertEquals(30L, saved.getValue().getSourceEntityId());
        assertEquals(observedAlias, saved.getValue().getSourceServiceName());
        assertEquals("prod", saved.getValue().getTargetEnvironment());
    }

    @Test
    void shopCatalogArchivesUseTheirLogicalAliasesAcrossSourceDeployments() {
        var target = shopArchive(20L, "payments", "shop");
        when(entities.findFirstByWorkspaceIdAndId("team-a", 20L)).thenReturn(Optional.of(target));
        when(decisions.findByDecisionKeyAndWorkspaceId(any(), any())).thenReturn(Optional.empty());
        when(decisions.saveAndFlush(any())).thenAnswer(invocation -> {
            var saved = invocation.getArgument(0, ServiceDependencyDecision.class);
            saved.setId(11L);
            saved.setRevision(0L);
            return saved;
        });

        service.change(change("checkout", "shop", "prod", START, END,
                null, 10L, 20L, "declare", null));

        ArgumentCaptor<ServiceDependencyDecision> saved = ArgumentCaptor.forClass(ServiceDependencyDecision.class);
        verify(decisions).saveAndFlush(saved.capture());
        assertEquals("payments", saved.getValue().getTargetName());
        assertEquals("shop", saved.getValue().getTargetNamespace());
        assertEquals("prod", saved.getValue().getTargetEnvironment());
        assertNotEquals("otel-source-hash", saved.getValue().getTargetName());
    }

    @Test
    void replaysEdgeAndDeclarationAcrossSlidingWindowsWithoutRevision() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var peer = new ObservedService("team-a", "prod", "commerce", "orders", "postgresql", "db.name");
        var edge = edge("inferred", 10L, null, source, peer);
        var existingEdge = decision("ignore", source, edge.id(), peer, null, START, END);
        existingEdge.setId(9L);
        existingEdge.setRevision(3L);
        long laterStart = START + 60_000L;
        long laterEnd = END + 60_000L;
        when(trace.dependenciesEvidence("team-a", "prod", laterStart, laterEnd,
                new ServiceGraphFocus("checkout", "shop", "downstream", 1), true))
                .thenReturn(new TraceCallTopologyReadModel(Map.of(), List.of(edge)));
        when(decisions.findByDecisionKeyAndWorkspaceId(any(), any())).thenReturn(Optional.of(existingEdge));

        var replay = service.change(change("checkout", "shop", "prod", laterStart, laterEnd,
                edge.id(), null, null, "ignore", null));

        assertEquals(3L, replay.revision());
        verify(decisions, never()).saveAndFlush(any());

        var target = ObserveEntity.builder().id(20L).type("service").name("otel-target-hash")
                .displayName("payments").namespace("shop").workspaceId("team-a").build();
        when(entities.findFirstByWorkspaceIdAndId("team-a", 20L)).thenReturn(Optional.of(target));
        var declared = decision("declare", source, null, null, 20L, START, END);
        declared.setTargetName("payments");
        declared.setTargetNamespace("shop");
        declared.setTargetEnvironment("prod");
        declared.setId(12L);
        declared.setRevision(2L);
        when(decisions.findByDecisionKeyAndWorkspaceId(any(), any())).thenReturn(Optional.of(declared));

        var declarationReplay = service.change(change("checkout", "shop", "prod", laterStart, laterEnd,
                null, 10L, 20L, "declare", null));

        assertEquals(2L, declarationReplay.revision());
        verify(decisions, never()).saveAndFlush(any());
    }

    @Test
    void semanticReplayIsIdempotentAndChangedRequestNeedsCurrentRevision() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var peer = new ObservedService("team-a", "prod", "commerce", "orders", "postgresql", "db.name");
        var edge = edge("inferred", 10L, null, source, peer);
        var existing = decision("ignore", source, edge.id(), peer, null, START, END);
        var target = ObserveEntity.builder().id(20L).type("service").name("payments")
                .namespace("shop").environment("prod").workspaceId("team-a").build();
        existing.setId(9L);
        existing.setRevision(3L);
        when(trace.dependenciesEvidence("team-a", "prod", START, END,
                new ServiceGraphFocus("checkout", "shop", "downstream", 1), true))
                .thenReturn(new TraceCallTopologyReadModel(Map.of(), List.of(edge)));
        when(decisions.findByDecisionKeyAndWorkspaceId(any(), any())).thenReturn(Optional.of(existing));
        when(entities.findFirstByWorkspaceIdAndId("team-a", 20L)).thenReturn(Optional.of(target));

        var replay = service.change(change("checkout", "shop", "prod", START, END,
                edge.id(), null, null, "ignore", null));
        assertEquals(3L, replay.revision());
        verify(decisions, never()).saveAndFlush(any());

        var conflict = assertThrows(ResponseStatusException.class,
                () -> service.change(change("checkout", "shop", "prod", START, END,
                        edge.id(), null, 20L, "retarget", 2L)));
        assertEquals(HttpStatus.CONFLICT, conflict.getStatusCode());
    }

    @Test
    void tableRowsExposeTheEdgeIdNeededToChooseBetweenDuplicatePeerNames() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var peer = new ObservedService("team-a", "prod", "commerce", "orders", "postgresql", "db.name");
        var existing = decision("ignore", source, "trace-call:orders-a", peer, null, START, END);
        existing.setId(9L);
        existing.setRevision(3L);
        when(decisions.findByWorkspaceIdAndSourceServiceNameOrderByIdAsc("team-a", "checkout"))
                .thenReturn(List.of(existing));

        var rows = service.read("checkout", "shop", "prod");

        assertEquals("trace-call:orders-a", rows.getFirst().edgeId());
    }

    @Test
    void declarationsAreIndependentForSeparateEnvironments() {
        var target = ObserveEntity.builder().id(20L).type("service").name("payments")
                .namespace("shop").environment("prod").workspaceId("team-a").build();
        when(entities.findFirstByWorkspaceIdAndId("team-a", 20L)).thenReturn(Optional.of(target));
        when(decisions.findByDecisionKeyAndWorkspaceId(any(), any())).thenReturn(Optional.empty());
        when(decisions.saveAndFlush(any())).thenAnswer(invocation -> {
            var saved = invocation.getArgument(0, ServiceDependencyDecision.class);
            saved.setId(11L);
            saved.setRevision(0L);
            return saved;
        });

        service.change(change("checkout", "shop", "prod", START, END,
                null, 10L, 20L, "declare", null));
        target.setEnvironment("staging");
        service.change(change("checkout", "shop", "staging", START, END,
                null, 10L, 20L, "declare", null));

        ArgumentCaptor<ServiceDependencyDecision> saved = ArgumentCaptor.forClass(ServiceDependencyDecision.class);
        verify(decisions, org.mockito.Mockito.times(2)).saveAndFlush(saved.capture());
        assertNotEquals(saved.getAllValues().get(0).getDecisionKey(),
                saved.getAllValues().get(1).getDecisionKey());
    }

    @Test
    void staleConcurrentRetryDoesNotMutateManagedDecisionBeforeConflict() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var peer = new ObservedService("team-a", "prod", "commerce", "orders", "postgresql", "db.name");
        var edge = edge("inferred", 10L, null, source, peer);
        var existing = decision("retarget", source, edge.id(), peer, 20L, START, END);
        existing.setTargetName("payments");
        existing.setTargetNamespace("shop");
        existing.setTargetEnvironment("prod");
        existing.setRevision(3L);
        when(trace.dependenciesEvidence("team-a", "prod", START, END,
                new ServiceGraphFocus("checkout", "shop", "downstream", 1), true))
                .thenReturn(new TraceCallTopologyReadModel(Map.of(), List.of(edge)));
        when(decisions.findByDecisionKeyAndWorkspaceId(any(), any())).thenReturn(Optional.of(existing));

        var conflict = assertThrows(ResponseStatusException.class,
                () -> service.change(change("checkout", "shop", "prod", START, END,
                        edge.id(), null, null, "ignore", 2L)));

        assertEquals(HttpStatus.CONFLICT, conflict.getStatusCode());
        assertEquals("retarget", existing.getMode());
        assertEquals(20L, existing.getTargetEntityId());
        assertEquals("payments", existing.getTargetName());
        verify(decisions, never()).saveAndFlush(any());
    }

    @Test
    void restoreUsesIdAndRevisionAndMapsConcurrentFailureToConflict() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var existing = decision("declare", source, null, null, 20L, null, null);
        existing.setId(9L);
        existing.setRevision(2L);
        when(decisions.findByIdAndWorkspaceId(9L, "team-a")).thenReturn(Optional.of(existing));

        var restored = service.change(new ServiceDependencyDecisionService.Change(
                null, null, "checkout", "shop", "prod", null, null, 20L, "restore", 2L, 9L));

        assertEquals("restore", restored.mode());
        verify(decisions).delete(existing);
        verify(decisions).flush();
        when(decisions.findByIdAndWorkspaceId(9L, "team-a")).thenReturn(Optional.of(existing));
        var failure = assertThrows(ResponseStatusException.class,
                () -> service.change(new ServiceDependencyDecisionService.Change(
                        null, null, "checkout", "shop", "prod", null, null, 20L, "restore", 1L, 9L)));
        assertEquals(HttpStatus.CONFLICT, failure.getStatusCode());
    }

    @Test
    void restoreRequiresTheExactDecisionIdAndNeverGuessesFromRevision() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var first = decision("declare", source, null, null, 20L, null, null);
        first.setId(9L);
        first.setRevision(2L);
        var second = decision("declare", source, null, null, 21L, null, null);
        second.setId(10L);
        second.setRevision(2L);
        lenient().when(decisions.findByWorkspaceIdAndSourceServiceNameOrderByIdAsc("team-a", "checkout"))
                .thenReturn(List.of(first, second));

        var missingId = assertThrows(ResponseStatusException.class,
                () -> service.change(change("checkout", "shop", "prod", null, null,
                        null, 10L, 20L, "restore", 2L)));
        assertEquals(HttpStatus.BAD_REQUEST, missingId.getStatusCode());

        when(decisions.findByIdAndWorkspaceId(999L, "team-a")).thenReturn(Optional.empty());
        var wrongId = assertThrows(ResponseStatusException.class,
                () -> service.change(new ServiceDependencyDecisionService.Change(
                        null, null, "checkout", "shop", "prod",
                        null, 10L, 20L, "restore", 2L, 999L)));
        assertEquals(HttpStatus.CONFLICT, wrongId.getStatusCode());
        verify(decisions, never()).findByWorkspaceIdAndSourceServiceNameOrderByIdAsc(any(), any());
        verify(decisions, never()).delete(any());
        verify(decisions, never()).flush();
    }

    @Test
    void restoreDeletesOnlyTheRequestedIdWhenSeveralRowsShareRevision() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var first = decision("declare", source, null, null, 20L, null, null);
        first.setId(9L);
        first.setRevision(2L);
        var requested = decision("declare", source, null, null, 21L, null, null);
        requested.setId(10L);
        requested.setRevision(2L);
        when(decisions.findByIdAndWorkspaceId(10L, "team-a")).thenReturn(Optional.of(requested));

        var restored = service.change(new ServiceDependencyDecisionService.Change(
                null, null, "checkout", "shop", "prod",
                null, 10L, 21L, "restore", 2L, 10L));

        assertEquals(10L, restored.id());
        verify(decisions).delete(requested);
        verify(decisions).flush();
        verify(decisions, never()).delete(first);
        verify(decisions, never()).findByWorkspaceIdAndSourceServiceNameOrderByIdAsc(any(), any());
    }

    @Test
    void restoreRejectsEveryMismatchedScopeForTheExactId() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var peer = new ObservedService("team-a", "prod", "commerce", "orders",
                "postgresql", "db.name");
        var existing = decision("retarget", source, "edge-a", peer, 20L, START, END);
        existing.setId(9L);
        existing.setRevision(2L);
        when(decisions.findByIdAndWorkspaceId(9L, "team-a")).thenReturn(Optional.of(existing));

        List<ServiceDependencyDecisionService.Change> mismatches = List.of(
                new ServiceDependencyDecisionService.Change(
                        null, null, "payments", "shop", "prod",
                        "edge-a", 10L, 20L, "restore", 2L, 9L),
                new ServiceDependencyDecisionService.Change(
                        null, null, "checkout", "commerce", "prod",
                        "edge-a", 10L, 20L, "restore", 2L, 9L),
                new ServiceDependencyDecisionService.Change(
                        null, null, "checkout", "shop", "staging",
                        "edge-a", 10L, 20L, "restore", 2L, 9L),
                new ServiceDependencyDecisionService.Change(
                        null, null, "checkout", "shop", "prod",
                        "edge-b", 10L, 20L, "restore", 2L, 9L),
                new ServiceDependencyDecisionService.Change(
                        null, null, "checkout", "shop", "prod",
                        "edge-a", 11L, 20L, "restore", 2L, 9L),
                new ServiceDependencyDecisionService.Change(
                        null, null, "checkout", "shop", "prod",
                        "edge-a", 10L, 21L, "restore", 2L, 9L));

        for (var mismatch : mismatches) {
            var failure = assertThrows(ResponseStatusException.class, () -> service.change(mismatch));
            assertEquals(HttpStatus.CONFLICT, failure.getStatusCode());
        }
        verify(decisions, never()).delete(any());
        verify(decisions, never()).flush();
    }

    @Test
    void restoreRejectsCrossScopeIdEvenWhenAnotherRowHasSameRevision() {
        var checkout = new ObservedService("team-a", "prod", "shop", "checkout");
        var checkoutDecision = decision("declare", checkout, null, null, 20L, null, null);
        checkoutDecision.setId(9L);
        checkoutDecision.setRevision(2L);
        when(decisions.findByIdAndWorkspaceId(9L, "team-a")).thenReturn(Optional.of(checkoutDecision));

        var failure = assertThrows(ResponseStatusException.class,
                () -> service.change(new ServiceDependencyDecisionService.Change(
                        null, null, "payments", "shop", "prod",
                        null, 10L, 20L, "restore", 2L, 9L)));

        assertEquals(HttpStatus.CONFLICT, failure.getStatusCode());
        verify(decisions, never()).delete(any());
        verify(decisions, never()).flush();
    }

    @Test
    void optimisticConcurrencyFailureIsConflictNotAccidentalInsert() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var peer = new ObservedService("team-a", "prod", "commerce", "orders", "postgresql", "db.name");
        var edge = edge("inferred", 10L, null, source, peer);
        when(trace.dependenciesEvidence("team-a", "prod", START, END,
                new ServiceGraphFocus("checkout", "shop", "downstream", 1), true))
                .thenReturn(new TraceCallTopologyReadModel(Map.of(), List.of(edge)));
        when(decisions.findByDecisionKeyAndWorkspaceId(any(), any())).thenReturn(Optional.empty());
        when(decisions.saveAndFlush(any())).thenThrow(new ObjectOptimisticLockingFailureException(
                ServiceDependencyDecision.class, 9L));

        var failure = assertThrows(ResponseStatusException.class,
                () -> service.change(change("checkout", "shop", "prod", START, END,
                        edge.id(), null, null, "ignore", null)));

        assertEquals(HttpStatus.CONFLICT, failure.getStatusCode());
        assertTrue(failure.getMessage().contains("changed"));
    }

    private static ServiceDependencyDecisionService.Change change(
            String serviceName, String namespace, String environment, Long start, Long end,
            String edgeId, Long sourceEntityId, Long targetEntityId, String mode, Long revision) {
        return new ServiceDependencyDecisionService.Change(start, end, serviceName, namespace, environment,
                edgeId, sourceEntityId, targetEntityId, mode, revision);
    }

    private static TraceCallTopologyEdgeInfo edge(String id, Long sourceEntityId, Long targetEntityId,
                                                   ObservedService source, ObservedService target) {
        return new TraceCallTopologyEdgeInfo(
                id, sourceEntityId, targetEntityId, "trace-1", "span-1", "POST /orders",
                "2026-12-08T10:00:00Z", "2026-12-08T10:05:00Z", "active", 100,
                new TraceCallTopologyEdgeInfo.RedMetrics(1D / 3600D, 1L, 0D, 0L, 7D, 7D),
                source, target, 1_710_000_001_000L);
    }

    private static ServiceDependencyDecision decision(String mode, ObservedService source, String edgeId,
                                                      ObservedService peer, Long targetEntityId,
                                                      Long start, Long end) {
        var decision = new ServiceDependencyDecision();
        decision.setWorkspaceId(source.workspace());
        decision.setSourceServiceName(source.name());
        decision.setSourceServiceNamespace(source.namespace());
        decision.setSourceEnvironment(source.environment());
        decision.setSourceEntityId(10L);
        decision.setMode(mode);
        decision.setEdgeId(edgeId);
        decision.setOriginalPeerName(peer == null ? null : peer.name());
        decision.setOriginalPeerNamespace(peer == null ? null : peer.namespace());
        decision.setOriginalPeerEnvironment(peer == null ? null : peer.environment());
        decision.setOriginalPeerTechnology(peer == null ? null : peer.peerTechnology());
        decision.setOriginalPeerBasis(peer == null ? null : peer.peerBasis());
        decision.setTargetEntityId(targetEntityId);
        decision.setStartTime(start);
        decision.setEndTime(end);
        return decision;
    }

    private static ObserveEntity shopArchive(Long id, String alias, String namespace) {
        return ObserveEntity.builder().id(id).type("service").name("otel-" + id)
                .displayName(alias).namespace(namespace).workspaceId("team-a").build();
    }
}
