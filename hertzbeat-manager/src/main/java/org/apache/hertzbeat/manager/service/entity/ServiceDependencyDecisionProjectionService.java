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

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.manager.dao.ObserveEntityDao;
import org.apache.hertzbeat.manager.dao.ServiceDependencyDecisionDao;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository.ServiceGraphFocus;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

/** Applies reviewed decisions to a trace-derived graph projection. */
@Service
public class ServiceDependencyDecisionProjectionService {

    static final String MANUAL_RETARGET = "manual-retarget";
    static final String MANUAL_DEPENDENCY = "manual-dependency";

    private final ServiceDependencyDecisionDao decisions;
    private final ObserveEntityDao entities;
    private final EntityIdentityQueryService identities;

    public ServiceDependencyDecisionProjectionService(ServiceDependencyDecisionDao decisions,
                                                      ObserveEntityDao entities,
                                                      EntityIdentityQueryService identities) {
        this.decisions = decisions;
        this.entities = entities;
        this.identities = identities;
    }

    TraceCallTopologyReadModel apply(String workspace,
                                     String environment,
                                     Long start,
                                     Long end,
                                     TraceCallTopologyReadModel model,
                                     Collection<Long> visibleEntityIds,
                                     Collection<ObservedService> visibleServices,
                                     ServiceGraphFocus focus,
                                     boolean includeDeclarations) {
        List<ServiceDependencyDecision> active = decisions.findByWorkspaceIdOrderByIdAsc(workspace);
        if (active.isEmpty()) {
            return model;
        }

        Set<Long> entityIds = new LinkedHashSet<>();
        active.stream().map(ServiceDependencyDecision::getSourceEntityId)
                .filter(Objects::nonNull).forEach(entityIds::add);
        active.stream().map(ServiceDependencyDecision::getTargetEntityId)
                .filter(Objects::nonNull).forEach(entityIds::add);
        Map<Long, ObserveEntity> liveEntityById = entityIds.isEmpty() ? Map.of()
                : entities.findAllByWorkspaceIdAndIdIn(workspace, entityIds).stream()
                        .filter(entity -> entity != null && entity.getId() != null)
                        .collect(Collectors.toMap(
                                ObserveEntity::getId, entity -> entity, (first, ignored) -> first,
                                LinkedHashMap::new));
        Map<Long, List<EntityIdentity>> identityByEntityId = entityIds.isEmpty() ? Map.of()
                : safeIdentities(identities.findIdentities(workspace, entityIds)).stream()
                        .filter(identity -> identity.getEntityId() != null)
                        .collect(Collectors.groupingBy(EntityIdentity::getEntityId));
        Map<Long, CatalogTarget> logicalTargetById =
                logicalTargets(liveEntityById, identityByEntityId);

        List<TraceCallTopologyEdgeInfo> edges = new ArrayList<>();
        Map<Long, ObserveEntity> entityById = new LinkedHashMap<>(model.entityById());
        for (TraceCallTopologyEdgeInfo edge : model.edges()) {
            ServiceDependencyDecision decision = active.stream()
                    .filter(item -> isEdgeDecision(item, edge))
                    .findFirst()
                    .orElse(null);
            if (decision == null) {
                edges.add(edge);
                continue;
            }
            if ("retarget".equals(decision.getMode())) {
                ObserveEntity target = liveEntityById.get(decision.getTargetEntityId());
                CatalogTarget logicalTarget = logicalTargetById.get(decision.getTargetEntityId());
                if (validTarget(target, workspace) && logicalTarget != null) {
                    edges.add(retarget(decision, edge, target, logicalTarget));
                    addDeployedEntity(entityById, target, logicalTarget,
                            decision.getSourceEnvironment());
                } else {
                    edges.add(edge);
                }
            }
        }

        if (includeDeclarations) {
            Set<Long> visibleIds = new LinkedHashSet<>(visibleEntityIds);
            Set<ObservedService> visible = visibleServices == null
                    ? Set.of() : new LinkedHashSet<>(visibleServices);
            for (ServiceDependencyDecision decision : active) {
                if (!"declare".equals(decision.getMode()) || !environmentMatches(decision, environment)
                        || !declarationVisible(decision, visibleIds, visible, focus)) {
                    continue;
                }
                var edge = declaration(decision, liveEntityById, logicalTargetById, workspace);
                if (edge.isEmpty()) {
                    continue;
                }
                edges.add(edge.get());
                addDeployedEntity(entityById, liveEntityById.get(decision.getSourceEntityId()),
                        new CatalogTarget(decision.getSourceServiceName(), decision.getSourceServiceNamespace()),
                        decision.getSourceEnvironment());
                addDeployedEntity(entityById, liveEntityById.get(decision.getTargetEntityId()),
                        logicalTargetById.get(decision.getTargetEntityId()), decision.getSourceEnvironment());
            }
        }
        return new TraceCallTopologyReadModel(entityById, edges, model.partial());
    }

    private boolean isEdgeDecision(ServiceDependencyDecision decision, TraceCallTopologyEdgeInfo edge) {
        return ("ignore".equals(decision.getMode()) || "retarget".equals(decision.getMode()))
                && Objects.equals(decision.getEdgeId(), edge.id())
                && peerEdge(edge)
                && sourceMatches(decision, edge.sourceService());
    }

    private boolean peerEdge(TraceCallTopologyEdgeInfo edge) {
        return edge.targetEntityId() == null
                && edge.targetService() != null
                && StringUtils.hasText(edge.targetService().peerTechnology());
    }

    private boolean sourceMatches(ServiceDependencyDecision decision, ObservedService source) {
        return source != null
                && Objects.equals(decision.getWorkspaceId(), source.workspace())
                && Objects.equals(decision.getSourceServiceName(), source.name())
                && Objects.equals(decision.getSourceServiceNamespace(), source.namespace())
                && Objects.equals(decision.getSourceEnvironment(), source.environment());
    }

    private TraceCallTopologyEdgeInfo retarget(ServiceDependencyDecision decision,
                                               TraceCallTopologyEdgeInfo edge,
                                               ObserveEntity target,
                                               CatalogTarget logicalTarget) {
        ObservedService targetService = new ObservedService(
                decision.getWorkspaceId(), decision.getSourceEnvironment(),
                logicalTarget.namespace(), logicalTarget.name());
        return new TraceCallTopologyEdgeInfo(
                edge.id(), edge.sourceEntityId(), target.getId(), edge.traceId(), edge.sampleSpanId(),
                edge.spanName(), edge.firstSeen(), edge.lastSeen(), edge.status(), edge.score(),
                edge.redMetrics(), edge.sourceService(), targetService, edge.sampleTime(),
                MANUAL_RETARGET, decision.getOriginalPeerName());
    }

    private java.util.Optional<TraceCallTopologyEdgeInfo> declaration(
            ServiceDependencyDecision decision,
            Map<Long, ObserveEntity> liveEntityById,
            Map<Long, CatalogTarget> logicalTargetById,
            String workspace) {
        ObserveEntity source = liveEntityById.get(decision.getSourceEntityId());
        ObserveEntity target = liveEntityById.get(decision.getTargetEntityId());
        CatalogTarget logicalTarget = logicalTargetById.get(decision.getTargetEntityId());
        if (!validRegistered(source, workspace) || !validRegistered(target, workspace)
                || logicalTarget == null) {
            return java.util.Optional.empty();
        }
        var sourceService = new ObservedService(workspace, decision.getSourceEnvironment(),
                decision.getSourceServiceNamespace(), decision.getSourceServiceName());
        var targetService = new ObservedService(workspace, decision.getSourceEnvironment(),
                logicalTarget.namespace(), logicalTarget.name());
        return java.util.Optional.of(new TraceCallTopologyEdgeInfo(
                "manual-dependency:" + decision.getId(), source.getId(), target.getId(),
                null, null, null, null, null, "active", 100, null,
                sourceService, targetService, null, MANUAL_DEPENDENCY, null));
    }

    private boolean declarationVisible(ServiceDependencyDecision decision,
                                       Set<Long> visibleEntityIds,
                                       Set<ObservedService> visibleServices,
                                       ServiceGraphFocus focus) {
        if (visibleEntityIds.contains(decision.getSourceEntityId())
                || visibleEntityIds.contains(decision.getTargetEntityId())) {
            return true;
        }
        ObservedService source = new ObservedService(decision.getWorkspaceId(),
                decision.getSourceEnvironment(), decision.getSourceServiceNamespace(),
                decision.getSourceServiceName());
        ObservedService target = new ObservedService(decision.getWorkspaceId(),
                decision.getSourceEnvironment(), decision.getTargetNamespace(), decision.getTargetName());
        if (visibleServices.contains(source) || visibleServices.contains(target)) {
            return true;
        }
        if (focus == null) {
            return visibleServices.isEmpty() && visibleEntityIds.isEmpty();
        }
        boolean downstream = !"upstream".equals(focus.direction());
        boolean upstream = !"downstream".equals(focus.direction());
        return downstream && focusMatches(focus, source)
                || upstream && focusMatches(focus, target);
    }

    private boolean focusMatches(ServiceGraphFocus focus, ObservedService service) {
        return Objects.equals(focus.service(), service.name())
                && Objects.equals(focus.namespace(), service.namespace());
    }

    private boolean environmentMatches(ServiceDependencyDecision decision, String environment) {
        return !StringUtils.hasText(environment) || "all".equalsIgnoreCase(environment.trim())
                || Objects.equals(environment.trim(), decision.getSourceEnvironment());
    }

    private boolean validTarget(ObserveEntity target, String workspace) {
        return validRegistered(target, workspace);
    }

    private boolean validRegistered(ObserveEntity entity, String workspace) {
        return entity != null && "service".equals(entity.getType())
                && Objects.equals(entity.getWorkspaceId(), workspace);
    }

    private String serviceName(ObserveEntity entity) {
        return StringUtils.hasText(entity.getDisplayName()) ? entity.getDisplayName() : entity.getName();
    }

    private Map<Long, CatalogTarget> logicalTargets(
            Map<Long, ObserveEntity> liveEntityById,
            Map<Long, List<EntityIdentity>> identityByEntityId) {
        Map<Long, CatalogTarget> targets = new LinkedHashMap<>();
        liveEntityById.forEach((id, entity) -> {
            List<EntityIdentity> entityIdentities = identityByEntityId.getOrDefault(id, List.of());
            targets.put(id, new CatalogTarget(
                    logicalIdentity(entityIdentities, "service.name", serviceName(entity)),
                    logicalIdentity(entityIdentities, "service.namespace", entity.getNamespace())));
        });
        return targets;
    }

    private String logicalIdentity(List<EntityIdentity> identities, String key, String fallback) {
        return identities.stream()
                .filter(Objects::nonNull)
                .filter(identity -> key.equals(identity.getIdentityKey()))
                .map(EntityIdentity::getIdentityValue)
                .filter(StringUtils::hasText)
                .findFirst()
                .orElse(fallback);
    }

    private List<EntityIdentity> safeIdentities(List<EntityIdentity> identities) {
        return identities == null ? List.of() : identities;
    }

    private void addDeployedEntity(Map<Long, ObserveEntity> entityById,
                                   ObserveEntity entity,
                                   CatalogTarget logicalTarget,
                                   String environment) {
        if (entity == null || entity.getId() == null || logicalTarget == null) {
            return;
        }
        entityById.put(entity.getId(), ObserveEntity.builder()
                .id(entity.getId())
                .type(entity.getType())
                .name(logicalTarget.name())
                .displayName(logicalTarget.name())
                .namespace(logicalTarget.namespace())
                .environment(environment)
                .status(entity.getStatus())
                .source(entity.getSource())
                .workspaceId(entity.getWorkspaceId())
                .build());
    }

    private record CatalogTarget(String name, String namespace) {
    }
}
