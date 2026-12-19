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
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.manager.dao.ObserveEntityDao;
import org.apache.hertzbeat.manager.dao.ServiceDependencyDecisionDao;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class ServiceDependencyDecisionProjectionServiceTest {

    private static final long START = 1_710_000_000_000L;
    private static final long END = 1_710_003_600_000L;

    @Mock
    private ServiceDependencyDecisionDao decisions;

    @Mock
    private ObserveEntityDao entities;

    @Mock
    private EntityIdentityQueryService identities;

    @Test
    void retargetKeepsOriginalEdgeSamplesAndMarksTheOriginalPeer() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var originalPeer = new ObservedService("team-a", "prod", "commerce", "orders",
                "postgresql", "db.name");
        var original = edge("trace-call:checkout-orders", 10L, null, source, originalPeer);
        var target = shopArchive(20L, "payments-api");
        var decision = decision("retarget", source, 10L, original.id(), originalPeer,
                target.getId(), "payments-api", "shop", "prod", START, END);
        when(decisions.findByWorkspaceIdOrderByIdAsc("team-a")).thenReturn(List.of(decision));
        when(entities.findAllByWorkspaceIdAndIdIn("team-a", Set.of(10L, 20L)))
                .thenReturn(List.of(target));

        var result = projection().apply("team-a", "prod", START, END,
                new TraceCallTopologyReadModel(Map.of(10L, service(10L, "checkout", "shop", "prod")),
                        List.of(original)),
                Set.of(10L), Set.of(source), null, true);

        assertEquals(1, result.edges().size());
        var retargeted = result.edges().getFirst();
        assertEquals(original.id(), retargeted.id());
        assertEquals("trace-1", retargeted.traceId());
        assertEquals("span-1", retargeted.sampleSpanId());
        assertEquals(original.redMetrics().requestCount(), retargeted.redMetrics().requestCount());
        assertEquals(original.sampleTime(), retargeted.sampleTime());
        assertEquals(20L, retargeted.targetEntityId());
        assertEquals("payments-api", retargeted.targetService().name());
        assertEquals("prod", retargeted.targetService().environment());
        assertEquals("manual-retarget", retargeted.relationSource());
        assertEquals("orders", retargeted.targetRef());
        assertTrue(result.entityById().containsKey(20L));
        assertEquals("payments-api", result.entityById().get(20L).getDisplayName());
        assertEquals("prod", result.entityById().get(20L).getEnvironment());
    }

    @Test
    void ignoreRemovesOnlyTheExactCallerInferredPeerEdge() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var peer = new ObservedService("team-a", "prod", "commerce", "orders",
                "postgresql", "db.name");
        var reported = new ObservedService("team-a", "prod", "shop", "payments");
        var inferred = edge("inferred-edge", 10L, null, source, peer);
        var bothEnds = edge("reported-edge", 10L, 20L, source, reported);
        var inferredDecision = decision("ignore", source, 10L, inferred.id(), peer,
                null, null, null, null, START, END);
        var staleBothEndsDecision = decision("ignore", source, 10L, bothEnds.id(), null,
                null, null, null, null, START, END);
        staleBothEndsDecision.setId(8L);
        when(decisions.findByWorkspaceIdOrderByIdAsc("team-a"))
                .thenReturn(List.of(inferredDecision, staleBothEndsDecision));

        var result = projection().apply("team-a", "prod", START, END,
                new TraceCallTopologyReadModel(Map.of(), List.of(inferred, bothEnds)),
                Set.of(), Set.of(source), null, true);

        assertEquals(List.of("reported-edge"),
                result.edges().stream().map(TraceCallTopologyEdgeInfo::id).toList());
    }

    @Test
    void decisionsPersistAcrossSlidingWindowsAndNeverHideDoubleEndedCalls() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var peer = new ObservedService("team-a", "prod", "commerce", "orders",
                "postgresql", "db.name");
        var reported = new ObservedService("team-a", "prod", "shop", "payments");
        var inferred = edge("inferred-edge", 10L, null, source, peer);
        var reportedWithTheSameId = edge("inferred-edge", 10L, 20L, source, reported);
        var decision = decision("ignore", source, 10L, inferred.id(), peer,
                null, null, null, null, START, END);
        when(decisions.findByWorkspaceIdOrderByIdAsc("team-a")).thenReturn(List.of(decision));

        var result = projection().apply("team-a", "prod", START + 60_000L, END + 60_000L,
                new TraceCallTopologyReadModel(Map.of(), List.of(inferred, reportedWithTheSameId)),
                Set.of(), Set.of(source), null, true);

        assertEquals(List.of(reportedWithTheSameId), result.edges());
    }

    @Test
    void decisionDoesNotHideEdgeAfterSourceDeploymentChanges() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var changedSource = new ObservedService("team-a", "staging", "shop", "checkout");
        var peer = new ObservedService("team-a", "production", "commerce", "orders",
                "postgresql", "db.name");
        var changedEdge = edge("inferred-edge", 10L, null, changedSource, peer);
        var decision = decision("ignore", source, 10L, changedEdge.id(), peer,
                null, null, null, null, START, END);
        when(decisions.findByWorkspaceIdOrderByIdAsc("team-a")).thenReturn(List.of(decision));

        var result = projection().apply("team-a", "staging", START, END,
                new TraceCallTopologyReadModel(Map.of(), List.of(changedEdge)),
                Set.of(), Set.of(changedSource), null, true);

        assertEquals(List.of(changedEdge), result.edges());
    }

    @Test
    void declarationHasNoSamplesAndDisappearsOnlyWhenItsRegisteredTargetIsGone() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var decision = decision("declare", source, 10L, null, null,
                20L, "payments-api", "shop", "prod", null, null);
        when(decisions.findByWorkspaceIdOrderByIdAsc("team-a")).thenReturn(List.of(decision));
        var sourceEntity = service(10L, "checkout", "shop", "prod");
        var targetEntity = service(20L, "payments-api", "shop", "prod");
        when(entities.findAllByWorkspaceIdAndIdIn("team-a", Set.of(10L, 20L)))
                .thenReturn(List.of(sourceEntity, targetEntity), List.of(sourceEntity, targetEntity),
                        List.of(sourceEntity));

        var result = projection().apply("team-a", "prod", START, END,
                TraceCallTopologyReadModel.empty(), Set.of(10L), Set.of(source), null, true);

        assertEquals(1, result.edges().size());
        var declared = result.edges().getFirst();
        assertTrue(declared.id().startsWith("manual-dependency:"));
        assertEquals("manual-dependency", declared.relationSource());
        assertNull(declared.traceId());
        assertNull(declared.sampleSpanId());
        assertNull(declared.sampleTime());
        assertNull(declared.redMetrics());

        targetEntity.setEnvironment("staging");
        var changed = projection().apply("team-a", "prod", START, END,
                TraceCallTopologyReadModel.empty(), Set.of(10L), Set.of(source), null, true);
        assertEquals("prod", changed.edges().getFirst().targetService().environment());

        var deleted = projection().apply("team-a", "prod", START, END,
                TraceCallTopologyReadModel.empty(), Set.of(10L), Set.of(source), null, true);
        assertTrue(deleted.edges().isEmpty());
    }

    @Test
    void shopArchivesRenderLogicalNamesInTheDecisionSourceDeployment() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var decision = decision("declare", source, 10L, null, null,
                20L, "payments-api", "shop", "prod", START, END);
        when(decisions.findByWorkspaceIdOrderByIdAsc("team-a")).thenReturn(List.of(decision));
        var sourceEntity = shopArchive(10L, "checkout");
        var targetEntity = shopArchive(20L, "payments-api");
        when(entities.findAllByWorkspaceIdAndIdIn("team-a", Set.of(10L, 20L)))
                .thenReturn(List.of(sourceEntity, targetEntity));

        var result = projection().apply("team-a", "prod", START + 60_000L, END + 60_000L,
                TraceCallTopologyReadModel.empty(), Set.of(10L), Set.of(source), null, true);

        assertEquals(1, result.edges().size());
        var declared = result.edges().getFirst();
        assertEquals("payments-api", declared.targetService().name());
        assertEquals("shop", declared.targetService().namespace());
        assertEquals("prod", declared.targetService().environment());
        assertEquals("payments-api", result.entityById().get(20L).getDisplayName());
        assertEquals("prod", result.entityById().get(20L).getEnvironment());
    }

    @Test
    void retargetRendersTheCurrentCatalogAliasWithoutLeakingTheArchiveName() {
        var source = new ObservedService("team-a", "prod", "shop", "checkout");
        var peer = new ObservedService("team-a", "prod", "commerce", "orders",
                "postgresql", "db.name");
        var original = edge("trace-call:checkout-orders", 10L, null, source, peer);
        var target = shopArchive(20L, "payments-old");
        var decision = decision("retarget", source, 10L, original.id(), peer,
                target.getId(), "payments-old", "shop", "prod", START, END);
        when(decisions.findByWorkspaceIdOrderByIdAsc("team-a")).thenReturn(List.of(decision));
        when(entities.findAllByWorkspaceIdAndIdIn("team-a", Set.of(10L, 20L)))
                .thenReturn(List.of(target));
        when(identities.findIdentities("team-a", Set.of(10L, 20L))).thenReturn(List.of(
                EntityIdentity.builder().entityId(20L).identityKey("service.name")
                        .identityValue("payments-api").build(),
                EntityIdentity.builder().entityId(20L).identityKey("service.namespace")
                        .identityValue("shop").build()));

        var result = projection().apply("team-a", "prod", START, END,
                new TraceCallTopologyReadModel(Map.of(), List.of(original)),
                Set.of(10L), Set.of(source), null, true);

        assertEquals("payments-api", result.edges().getFirst().targetService().name());
        assertEquals("payments-api", result.entityById().get(20L).getDisplayName());
    }

    private ServiceDependencyDecisionProjectionService projection() {
        return new ServiceDependencyDecisionProjectionService(decisions, entities, identities);
    }

    private static ServiceDependencyDecision decision(String mode,
                                                      ObservedService source,
                                                      Long sourceEntityId,
                                                      String edgeId,
                                                      ObservedService peer,
                                                      Long targetEntityId,
                                                      String targetName,
                                                      String targetNamespace,
                                                      String targetEnvironment,
                                                      Long start,
                                                      Long end) {
        var decision = new ServiceDependencyDecision();
        decision.setId(7L);
        decision.setRevision(1L);
        decision.setWorkspaceId(source.workspace());
        decision.setSourceServiceName(source.name());
        decision.setSourceServiceNamespace(source.namespace());
        decision.setSourceEnvironment(source.environment());
        decision.setSourceEntityId(sourceEntityId);
        decision.setMode(mode);
        decision.setEdgeId(edgeId);
        decision.setStartTime(start);
        decision.setEndTime(end);
        decision.setOriginalPeerName(peer == null ? null : peer.name());
        decision.setOriginalPeerNamespace(peer == null ? null : peer.namespace());
        decision.setOriginalPeerEnvironment(peer == null ? null : peer.environment());
        decision.setOriginalPeerTechnology(peer == null ? null : peer.peerTechnology());
        decision.setOriginalPeerBasis(peer == null ? null : peer.peerBasis());
        decision.setTargetEntityId(targetEntityId);
        decision.setTargetName(targetName);
        decision.setTargetNamespace(targetNamespace);
        decision.setTargetEnvironment(targetEnvironment);
        return decision;
    }

    private static TraceCallTopologyEdgeInfo edge(String id, Long sourceEntityId, Long targetEntityId,
                                                   ObservedService source, ObservedService target) {
        return new TraceCallTopologyEdgeInfo(
                id, sourceEntityId, targetEntityId, "trace-1", "span-1", "POST /orders",
                "2026-12-08T10:00:00Z", "2026-12-08T10:05:00Z", "active", 100,
                new TraceCallTopologyEdgeInfo.RedMetrics(1D / 3600D, 1L, 0D, 0L, 7D, 7D),
                source, target, 1_710_000_001_000L);
    }

    private static ObserveEntity service(Long id, String name, String namespace, String environment) {
        return ObserveEntity.builder()
                .id(id)
                .type("service")
                .name(name)
                .displayName(name)
                .namespace(namespace)
                .environment(environment)
                .workspaceId("team-a")
                .build();
    }

    private static ObserveEntity shopArchive(Long id, String alias) {
        return ObserveEntity.builder()
                .id(id)
                .type("service")
                .name("otel-" + id)
                .displayName(alias)
                .namespace("shop")
                .workspaceId("team-a")
                .build();
    }
}
