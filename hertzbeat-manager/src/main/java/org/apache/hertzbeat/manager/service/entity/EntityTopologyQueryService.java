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

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.entity.manager.EntityDefinitionActivity;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.EntityMonitorBind;
import org.apache.hertzbeat.common.entity.manager.EntityRelation;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.manager.pojo.dto.EntityTopologyGraphInfo;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository.ServiceGraphFocus;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

/**
 * Builds topology graph read models from persisted entity relation evidence.
 */
@Service
public class EntityTopologyQueryService {

    private static final int DEFAULT_DEPTH = 1;
    private static final int MAX_DEPTH = 2;
    private static final int DEFAULT_TOPOLOGY_ENTITY_LIMIT = 64;
    private static final int MAX_TOPOLOGY_EDGE_PAGE_SIZE = 200;
    private static final int IMPACT_TIMELINE_LIMIT = 12;
    private static final String PARTIAL_REASON_ENTITY_SEED_LIMIT = "entity_seed_limit";
    private static final String PARTIAL_REASON_EDGE_PAGE = "edge_page";
    private static final String SOURCE_KIND_ENTITY_RELATION = "entity-relation";
    private static final String SOURCE_KIND_MONITOR_BIND = "monitor-bind";
    private static final String SOURCE_KIND_OTLP_TRACE_CALL = "otlp-trace-call";
    private static final String SOURCE_KIND_MANUAL_RETARGET =
            ServiceDependencyDecisionProjectionService.MANUAL_RETARGET;
    private static final String SOURCE_KIND_MANUAL_DEPENDENCY =
            ServiceDependencyDecisionProjectionService.MANUAL_DEPENDENCY;
    private static final String SOURCE_KIND_K8S_WORKLOAD = "k8s-workload";
    private static final String SOURCE_KIND_GREPTIME_SEMANTIC = "greptime-semantic";
    private static final String SOURCE_KIND_INVALID_ERROR = "topology_source_kind_invalid";
    private static final String RELATION_TYPE_MONITORS = "monitors";
    private static final String RELATION_TYPE_TRACE_CALL = "trace-call";
    private static final String RELATION_TYPE_DEPLOYED_ON = "deployed_on";
    private static final String RELATION_TYPE_RUNS_ON = "runs_on";
    private static final String IDENTITY_K8S_POD_NAME = "k8s.pod.name";
    private static final String IDENTITY_HOST_NAME = "host.name";
    private static final String RELATION_ATTRIBUTE_IDENTITY_KEY = "identityKey";
    private static final String RELATION_ATTRIBUTE_IDENTITY_VALUE = "identityValue";
    private static final String UNKNOWN_STATUS = "unknown";

    private final EntityWorkspaceAccessService entityWorkspaceAccessService;
    private final EntityRelationQueryService entityRelationQueryService;
    private final EntityMonitorBindQueryService entityMonitorBindQueryService;
    private final EntityMonitorQueryService entityMonitorQueryService;
    private final EntityIdentityReadModelService entityIdentityReadModelService;
    private final TraceCallTopologyQueryService traceCallTopologyQueryService;
    private final EntityActivityReadModelService entityActivityReadModelService;
    private final EntitySemanticRelationQueryService entitySemanticRelationQueryService;

    public EntityTopologyQueryService(EntityWorkspaceAccessService entityWorkspaceAccessService,
                                      EntityRelationQueryService entityRelationQueryService,
                                      EntityMonitorBindQueryService entityMonitorBindQueryService,
                                      EntityMonitorQueryService entityMonitorQueryService,
                                      EntityIdentityReadModelService entityIdentityReadModelService,
                                      TraceCallTopologyQueryService traceCallTopologyQueryService,
                                      EntityActivityReadModelService entityActivityReadModelService,
                                      EntitySemanticRelationQueryService entitySemanticRelationQueryService) {
        this.entityWorkspaceAccessService = entityWorkspaceAccessService;
        this.entityRelationQueryService = entityRelationQueryService;
        this.entityMonitorBindQueryService = entityMonitorBindQueryService;
        this.entityMonitorQueryService = entityMonitorQueryService;
        this.entityIdentityReadModelService = entityIdentityReadModelService;
        this.traceCallTopologyQueryService = traceCallTopologyQueryService;
        this.entityActivityReadModelService = entityActivityReadModelService;
        this.entitySemanticRelationQueryService = entitySemanticRelationQueryService;
    }

    public EntityTopologyGraphInfo buildFocusedTopology(Long focusEntityId,
                                                        int requestedDepth,
                                                        String environment,
                                                        String sourceKind) {
        return buildFocusedTopology(focusEntityId, requestedDepth, environment, sourceKind, null, null);
    }

    public EntityTopologyGraphInfo buildFocusedTopology(Long focusEntityId,
                                                        int requestedDepth,
                                                        String environment,
                                                        String sourceKind,
                                                        Long start,
                                                        Long end) {
        return buildFocusedTopology(focusEntityId, requestedDepth, environment, sourceKind, start, end,
                null, null, null, null);
    }

    public EntityTopologyGraphInfo buildFocusedTopology(Long focusEntityId,
                                                        int requestedDepth,
                                                        String environment,
                                                        String sourceKind,
                                                        Long start,
                                                        Long end,
                                                        String relationType,
                                                        Boolean hideInternal,
                                                        Integer pageIndex,
                                                        Integer pageSize) {
        return buildFocusedTopology(AuthTokenScopes.DEFAULT_WORKSPACE_ID, focusEntityId, requestedDepth,
                environment, sourceKind, start, end, relationType, hideInternal, pageIndex, pageSize);
    }

    public EntityTopologyGraphInfo buildFocusedTopology(String workspaceId,
                                                        Long focusEntityId,
                                                        int requestedDepth,
                                                        String environment,
                                                        String sourceKind,
                                                        Long start,
                                                        Long end,
                                                        String relationType,
                                                        Boolean hideInternal,
                                                        Integer pageIndex,
                                                        Integer pageSize) {
        int depth = normalizeDepth(requestedDepth);
        EntityTopologyGraphInfo graph = new EntityTopologyGraphInfo();
        String normalizedSourceKind = normalizeSourceKind(sourceKind);
        String normalizedRelationType = normalizeOptionalText(relationType);
        TopologySourceSelection sourceSelection = sourceSelection(sourceKind);
        graph.setApiBacked(true);
        graph.setFocusEntityId(focusEntityId);
        graph.setDepth(depth);
        graph.setSourceKinds(List.of());
        initializeEdgePageEvidence(graph, pageIndex, pageSize);
        if (focusEntityId == null) {
            return buildDefaultTopologyGraph(graph, depth, environment, normalizedSourceKind,
                    sourceSelection, workspaceId, start, end, normalizedRelationType, hideInternal, pageIndex, pageSize);
        }
        var focusEntity = entityWorkspaceAccessService.findAccessibleEntityForRequestWorkspace(focusEntityId);
        if (focusEntity.isEmpty() || !matchesEnvironment(focusEntity.get(), environment)) {
            return graph;
        }

        List<EntityRelation> relations = sourceSelection.includeEntityRelations()
                ? collectRelations(focusEntityId, depth)
                : List.of();
        Set<Long> entityIds = collectEntityIds(focusEntityId, relations);
        Map<Long, ObserveEntity> entityById = accessibleEntityMap(entityIds, environment);
        if (!entityById.containsKey(focusEntityId)) {
            return graph;
        }
        relations = mergeRelations(relations, sourceSelection.includeEntityRelations()
                ? deriveIdentityOwnershipRelations(entityById, environment)
                : List.of());

        TraceCallTopologyReadModel traceCallReadModel = sourceSelection.includeTraceCalls()
                ? traceCallTopologyReadModel(workspaceId, entityById.values(), environment, start, end, hideInternal)
                : TraceCallTopologyReadModel.empty();
        if (traceCallReadModel.partial()) {
            addPartialReason(graph, PARTIAL_REASON_ENTITY_SEED_LIMIT);
        }
        Map<Long, ObserveEntity> traceEntityById = traceCallReadModel.entityById();
        List<TraceCallTopologyEdgeInfo> traceCallEdges = traceCallReadModel.edges();
        if (traceEntityById != null) {
            traceEntityById.forEach(entityById::putIfAbsent);
        }
        if (traceCallEdges == null) {
            traceCallEdges = List.of();
        }
        SemanticRelationReadModel semanticReadModel = sourceSelection.includeSemanticRelations()
                ? entitySemanticRelationQueryService.findRelations(workspaceId, entityById.values(), start, end)
                : SemanticRelationReadModel.empty();
        if (semanticReadModel != null) {
            semanticReadModel.entityById().forEach(entityById::putIfAbsent);
            relations = mergeRelations(relations, semanticReadModel.relations());
        }
        List<EntityMonitorBind> monitorBinds = sourceSelection.includeMonitorBinds()
                ? collectMonitorBinds(entityById.keySet())
                : List.of();
        Map<Long, Monitor> monitorById = monitorMap(monitorBinds);
        EdgePageResult edgePageResult = filterAndPageEdges(
                buildEdges(relations, entityById.keySet(), monitorBinds, monitorById, traceCallEdges),
                normalizedRelationType, hideInternal, pageIndex, pageSize);
        List<EntityTopologyGraphInfo.Edge> visibleEdges = edgePageResult.edges();
        applyEdgePageEvidence(graph, edgePageResult);
        graph.setSourceKinds(buildSourceKinds(normalizedSourceKind, visibleEdges));
        graph.setNodes(filterNodesByVisibleEdges(
                buildNodes(entityById, monitorBinds, monitorById, focusEntityId, traceCallEdges),
                visibleEdges, focusEntityId, normalizedRelationType, pageSize));
        graph.setEdges(visibleEdges);
        graph.setImpactTimeline(buildImpactTimeline(entityById, relations, monitorBinds));
        return graph;
    }

    public EntityTopologyGraphInfo serviceDependencies(String workspace, String environment, long start, long end,
            ServiceGraphFocus focus, boolean hideInternal, String relationType, Integer pageIndex, Integer pageSize) {
        var model = traceCallTopologyQueryService.dependencies(workspace, environment, start, end, focus, hideInternal);
        return serviceGraph(model, relationType, hideInternal, pageIndex, pageSize, focus == null ? 1 : focus.depth());
    }

    /** The graph contains just this storage batch. Evidence-table pagination stays independent. */
    public record RelationPage(EntityTopologyGraphInfo graph, String nextCursor, Map<String, Long> sampleTimes) {
    }

    public RelationPage serviceRelations(String workspace, String environment, long start, long end,
            ServiceGraphFocus focus, boolean hideInternal, String relationType, String after) {
        int depth = focus == null ? 1 : focus.depth();
        var scope = ServiceRelationCursor.of(workspace, environment, start, end, focus == null ? null : focus.service(),
                focus == null ? null : focus.namespace(), focus == null ? null : focus.direction(), depth, hideInternal, relationType);
        String position = scope.position(after);
        if (StringUtils.hasText(relationType) && !RELATION_TYPE_TRACE_CALL.equalsIgnoreCase(relationType)) {
            var empty = serviceGraph(new TraceCallTopologyReadModel(Map.of(), List.of()), relationType, hideInternal, 0, 0, depth);
            return new RelationPage(empty, null, Map.of());
        }
        var batch = traceCallTopologyQueryService.batch(workspace, environment, start, end, focus, hideInternal, position);
        var graph = serviceGraph(batch.model(), relationType, hideInternal, 0, 0, depth);
        Set<String> visible = graph.getEdges().stream().map(EntityTopologyGraphInfo.Edge::getId).collect(Collectors.toSet());
        Map<String, Long> times = new LinkedHashMap<>();
        batch.model().edges().forEach(edge -> {
            if (visible.contains(edge.id()) && edge.sampleTime() != null) {
                times.put(edge.id(), edge.sampleTime());
            }
        });
        return new RelationPage(graph, scope.next(batch.next()), times);
    }

    private EntityTopologyGraphInfo serviceGraph(TraceCallTopologyReadModel model, String relationType,
                                                 boolean hideInternal, Integer pageIndex, Integer pageSize, int depth) {
        var graph = new EntityTopologyGraphInfo();
        graph.setApiBacked(true);
        graph.setDepth(depth);
        var edges = buildTraceCallEdges(model.edges(), model.entityById().keySet(), true);
        var page = filterAndPageEdges(edges, relationType, hideInternal, pageIndex, pageSize);
        applyEdgePageEvidence(graph, page);
        if (model.partial()) {
            addPartialReason(graph, PARTIAL_REASON_ENTITY_SEED_LIMIT);
        }
        graph.setSourceKinds(buildSourceKinds(SOURCE_KIND_OTLP_TRACE_CALL, page.edges()));
        graph.setEdges(page.edges());
        graph.setNodes(filterNodesByVisibleEdges(serviceNodes(model),
                page.edges(), null, relationType, pageSize));
        return graph;
    }

    private EntityTopologyGraphInfo buildDefaultTopologyGraph(EntityTopologyGraphInfo graph,
                                                              int depth,
                                                              String environment,
                                                              String sourceKind,
                                                              TopologySourceSelection sourceSelection,
                                                              String workspaceId,
                                                              Long start,
                                                              Long end,
                                                              String relationType,
                                                              Boolean hideInternal,
                                                              Integer pageIndex,
                                                              Integer pageSize) {
        if (SOURCE_KIND_OTLP_TRACE_CALL.equals(sourceKind)) {
            var model = traceCallTopologyOverviewReadModel(workspaceId, environment, start, end, hideInternal);
            return serviceGraph(model, relationType, !Boolean.FALSE.equals(hideInternal), pageIndex, pageSize, depth);
        }
        DefaultSeedSelection seedSelection = defaultSeedEntities(environment);
        List<ObserveEntity> seedEntities = seedSelection.entities();
        if (seedSelection.partial()) {
            addPartialReason(graph, PARTIAL_REASON_ENTITY_SEED_LIMIT);
        }
        if (seedEntities.isEmpty() && !sourceSelection.includeTraceCalls()) {
            return graph;
        }
        Set<Long> seedEntityIds = seedEntities.stream()
                .map(ObserveEntity::getId)
                .filter(Objects::nonNull)
                .collect(java.util.stream.Collectors.toCollection(LinkedHashSet::new));
        List<EntityRelation> relations = sourceSelection.includeEntityRelations()
                ? collectDefaultRelations(seedEntityIds, depth)
                : List.of();
        Set<Long> entityIds = collectEntityIds(seedEntityIds, relations);
        Map<Long, ObserveEntity> entityById = accessibleEntityMap(entityIds, environment);
        if (entityById.isEmpty() && !sourceSelection.includeTraceCalls()) {
            return graph;
        }
        relations = mergeRelations(relations, sourceSelection.includeEntityRelations()
                ? deriveIdentityOwnershipRelations(entityById, environment)
                : List.of());

        TraceCallTopologyReadModel traceCallReadModel = sourceSelection.includeTraceCalls()
                ? traceCallTopologyOverviewReadModel(workspaceId, environment, start, end, hideInternal)
                : TraceCallTopologyReadModel.empty();
        if (traceCallReadModel.partial()) {
            addPartialReason(graph, PARTIAL_REASON_ENTITY_SEED_LIMIT);
        }
        Map<Long, ObserveEntity> traceEntityById = traceCallReadModel.entityById();
        List<TraceCallTopologyEdgeInfo> traceCallEdges = traceCallReadModel.edges();
        if (traceEntityById != null) {
            traceEntityById.forEach(entityById::putIfAbsent);
        }
        if (traceCallEdges == null) {
            traceCallEdges = List.of();
        }
        SemanticRelationReadModel semanticReadModel = sourceSelection.includeSemanticRelations()
                ? entitySemanticRelationQueryService.findRelations(workspaceId, entityById.values(), start, end)
                : SemanticRelationReadModel.empty();
        if (semanticReadModel != null) {
            semanticReadModel.entityById().forEach(entityById::putIfAbsent);
            relations = mergeRelations(relations, semanticReadModel.relations());
        }
        List<EntityMonitorBind> monitorBinds = sourceSelection.includeMonitorBinds()
                ? collectMonitorBinds(entityById.keySet())
                : List.of();
        Map<Long, Monitor> monitorById = monitorMap(monitorBinds);
        EdgePageResult edgePageResult = filterAndPageEdges(
                buildEdges(relations, entityById.keySet(), monitorBinds, monitorById, traceCallEdges),
                relationType, hideInternal, pageIndex, pageSize);
        List<EntityTopologyGraphInfo.Edge> visibleEdges = edgePageResult.edges();
        applyEdgePageEvidence(graph, edgePageResult);
        graph.setSourceKinds(buildSourceKinds(sourceKind, visibleEdges));
        graph.setNodes(filterNodesByVisibleEdges(
                buildNodes(entityById, monitorBinds, monitorById, null, traceCallEdges),
                visibleEdges, null, relationType, pageSize));
        graph.setEdges(visibleEdges);
        graph.setImpactTimeline(buildImpactTimeline(entityById, relations, monitorBinds));
        return graph;
    }

    private DefaultSeedSelection defaultSeedEntities(String environment) {
        Sort sort = Sort.by(Sort.Order.desc("gmtUpdate"), Sort.Order.desc("id"));
        PageRequest seedPage = PageRequest.of(0, DEFAULT_TOPOLOGY_ENTITY_LIMIT + 1, sort);
        List<ObserveEntity> entities = hasSpecificEnvironment(environment)
                ? entityWorkspaceAccessService.findAccessibleEntitiesForRequestWorkspace(
                        environment.trim(), seedPage)
                : entityWorkspaceAccessService.findAccessibleEntitiesForRequestWorkspace(seedPage);
        if (entities == null) {
            return new DefaultSeedSelection(List.of(), false);
        }
        boolean partial = entities.size() > DEFAULT_TOPOLOGY_ENTITY_LIMIT;
        List<ObserveEntity> retained = entities.stream()
                .limit(DEFAULT_TOPOLOGY_ENTITY_LIMIT)
                .filter(entity -> entity.getId() != null)
                .filter(entity -> matchesEnvironment(entity, environment))
                .toList();
        return new DefaultSeedSelection(retained, partial);
    }

    private boolean hasSpecificEnvironment(String environment) {
        return StringUtils.hasText(environment) && !"all".equalsIgnoreCase(environment.trim());
    }

    private record DefaultSeedSelection(List<ObserveEntity> entities, boolean partial) {
    }

    private TraceCallTopologyReadModel traceCallTopologyReadModel(String workspaceId,
                                                                  Collection<ObserveEntity> seedEntities,
                                                                  String environment,
                                                                  Long start,
                                                                  Long end,
                                                                  Boolean hideInternal) {
        TraceCallTopologyReadModel readModel = traceCallTopologyQueryService.findTraceCallEdges(
                workspaceId, seedEntities, environment, start, end, hideInternal == null || hideInternal);
        return readModel == null ? TraceCallTopologyReadModel.empty() : readModel;
    }

    private TraceCallTopologyReadModel traceCallTopologyOverviewReadModel(String workspaceId,
                                                                          String environment,
                                                                          Long start,
                                                                          Long end,
                                                                          Boolean hideInternal) {
        TraceCallTopologyReadModel readModel = traceCallTopologyQueryService.findTraceCallEdgesForOverview(
                workspaceId, environment, start, end, hideInternal == null || hideInternal);
        return readModel == null ? TraceCallTopologyReadModel.empty() : readModel;
    }

    private TopologySourceSelection sourceSelection(String sourceKind) {
        if (!StringUtils.hasText(sourceKind)) {
            return TopologySourceSelection.standard();
        }
        String normalized = sourceKind.trim().toLowerCase(Locale.ROOT);
        return switch (normalized) {
            case SOURCE_KIND_MONITOR_BIND, "monitor-ownership" ->
                    new TopologySourceSelection(false, true, false, false);
            case SOURCE_KIND_OTLP_TRACE_CALL, "otel" -> new TopologySourceSelection(false, false, true, false);
            case SOURCE_KIND_GREPTIME_SEMANTIC -> new TopologySourceSelection(false, false, false, true);
            case SOURCE_KIND_ENTITY_RELATION,
                    "cmdb-manual-label",
                    "database-middleware-connection",
                    "template-dependency",
                    SOURCE_KIND_K8S_WORKLOAD -> new TopologySourceSelection(true, false, false, false);
            case "all", "alert-impact" -> TopologySourceSelection.all();
            default -> throw new IllegalArgumentException(SOURCE_KIND_INVALID_ERROR);
        };
    }

    private record TopologySourceSelection(boolean includeEntityRelations,
                                           boolean includeMonitorBinds,
                                           boolean includeTraceCalls,
                                           boolean includeSemanticRelations) {

        private static TopologySourceSelection all() {
            return new TopologySourceSelection(true, true, true, true);
        }

        private static TopologySourceSelection standard() {
            return new TopologySourceSelection(true, true, true, false);
        }
    }

    private List<EntityRelation> collectRelations(Long focusEntityId, int depth) {
        Map<String, EntityRelation> relationByKey = new LinkedHashMap<>();
        List<EntityRelation> firstHopRelations = addRelations(relationByKey, focusEntityId);
        if (depth <= 1) {
            return new ArrayList<>(relationByKey.values());
        }
        collectEntityIds(focusEntityId, firstHopRelations).stream()
                .filter(entityId -> !Objects.equals(entityId, focusEntityId))
                .forEach(entityId -> addRelations(relationByKey, entityId));
        return new ArrayList<>(relationByKey.values());
    }

    private List<EntityRelation> collectDefaultRelations(Collection<Long> seedEntityIds, int depth) {
        Map<String, EntityRelation> relationByKey = new LinkedHashMap<>();
        seedEntityIds.forEach(entityId -> addRelations(relationByKey, entityId));
        if (depth <= 1) {
            return new ArrayList<>(relationByKey.values());
        }
        Set<Long> seedIds = new LinkedHashSet<>(seedEntityIds);
        collectEntityIds(seedEntityIds, relationByKey.values()).stream()
                .filter(entityId -> !seedIds.contains(entityId))
                .forEach(entityId -> addRelations(relationByKey, entityId));
        return new ArrayList<>(relationByKey.values());
    }

    private List<EntityRelation> addRelations(Map<String, EntityRelation> relationByKey, Long entityId) {
        if (entityId == null) {
            return List.of();
        }
        List<EntityRelation> relations = entityRelationQueryService.findEntityRelations(entityId);
        if (relations == null) {
            return List.of();
        }
        relations.forEach(relation -> relationByKey.putIfAbsent(relationKey(relation), relation));
        return relations;
    }

    private List<EntityMonitorBind> collectMonitorBinds(Collection<Long> entityIds) {
        List<EntityMonitorBind> binds = new ArrayList<>();
        for (Long entityId : entityIds) {
            List<EntityMonitorBind> found = entityMonitorBindQueryService.findMonitorBinds(entityId);
            if (found != null) {
                binds.addAll(found);
            }
        }
        binds.sort(Comparator.comparing(bind -> bind.getId() == null ? Long.MAX_VALUE : bind.getId()));
        return binds;
    }

    private Map<Long, Monitor> monitorMap(Collection<EntityMonitorBind> binds) {
        Set<Long> monitorIds = new LinkedHashSet<>();
        for (EntityMonitorBind bind : binds) {
            if (bind.getMonitorId() != null) {
                monitorIds.add(bind.getMonitorId());
            }
        }
        Map<Long, Monitor> monitorById = new LinkedHashMap<>();
        if (monitorIds.isEmpty()) {
            return monitorById;
        }
        entityMonitorQueryService.findMonitorsByIds(monitorIds).stream()
                .filter(monitor -> monitor.getId() != null)
                .forEach(monitor -> monitorById.put(monitor.getId(), monitor));
        return monitorById;
    }

    private List<String> buildSourceKinds(String requestedSourceKind,
                                          Collection<EntityTopologyGraphInfo.Edge> visibleEdges) {
        if (visibleEdges == null || visibleEdges.isEmpty()) {
            return List.of();
        }
        Set<String> sourceKinds = new LinkedHashSet<>();
        sourceKinds.add(requestedSourceKind);
        for (EntityTopologyGraphInfo.Edge edge : visibleEdges) {
            if (edge == null) {
                continue;
            }
            if (RELATION_TYPE_TRACE_CALL.equals(edge.getRelationType()) && edge.getSampleTraceId() != null) {
                // Span names are user data. A name equal to a source kind must not change filtering.
                sourceKinds.add(SOURCE_KIND_OTLP_TRACE_CALL);
            } else {
                addSourceKindsFromEdgeEvidence(sourceKinds, edge.getEvidenceBadges());
            }
            addSourceKindFromEdgeSource(sourceKinds, edge.getRelationSource());
        }
        return new ArrayList<>(sourceKinds);
    }

    private void addSourceKindsFromEdgeEvidence(Set<String> sourceKinds, Collection<String> evidenceBadges) {
        if (evidenceBadges == null) {
            return;
        }
        evidenceBadges.forEach(source -> addSourceKindFromEdgeSource(sourceKinds, source));
    }

    private void addSourceKindFromEdgeSource(Set<String> sourceKinds, String source) {
        if (!StringUtils.hasText(source)) {
            return;
        }
        String normalized = source.trim().toLowerCase();
        if (SOURCE_KIND_ENTITY_RELATION.equals(normalized)
                || SOURCE_KIND_MONITOR_BIND.equals(normalized)
                || SOURCE_KIND_OTLP_TRACE_CALL.equals(normalized)
                || SOURCE_KIND_MANUAL_RETARGET.equals(normalized)
                || SOURCE_KIND_MANUAL_DEPENDENCY.equals(normalized)
                || SOURCE_KIND_K8S_WORKLOAD.equals(normalized)
                || SOURCE_KIND_GREPTIME_SEMANTIC.equals(normalized)) {
            sourceKinds.add(normalized);
        }
    }

    private Set<Long> collectEntityIds(Long focusEntityId, Collection<EntityRelation> relations) {
        return collectEntityIds(List.of(focusEntityId), relations);
    }

    private Set<Long> collectEntityIds(Collection<Long> seedEntityIds, Collection<EntityRelation> relations) {
        Set<Long> ids = new LinkedHashSet<>();
        seedEntityIds.stream().filter(Objects::nonNull).forEach(ids::add);
        for (EntityRelation relation : relations) {
            if (relation.getSourceEntityId() != null) {
                ids.add(relation.getSourceEntityId());
            }
            if (relation.getTargetEntityId() != null) {
                ids.add(relation.getTargetEntityId());
            }
        }
        return ids;
    }

    private Map<Long, ObserveEntity> accessibleEntityMap(Collection<Long> entityIds, String environment) {
        Map<Long, ObserveEntity> entityById = new LinkedHashMap<>();
        entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(entityIds).stream()
                .filter(entity -> matchesEnvironment(entity, environment))
                .sorted(Comparator.comparing(ObserveEntity::getId))
                .forEach(entity -> entityById.put(entity.getId(), entity));
        return entityById;
    }

    private List<EntityRelation> deriveIdentityOwnershipRelations(Map<Long, ObserveEntity> entityById,
                                                                  String environment) {
        if (entityById.isEmpty() || entityIdentityReadModelService == null) {
            return List.of();
        }
        Map<Long, List<EntityIdentity>> identityByEntityId = loadIdentities(entityById.keySet());
        expandIdentityOwnershipEntities(entityById, identityByEntityId, environment);
        identityByEntityId.putAll(loadMissingIdentities(entityById.keySet(), identityByEntityId.keySet()));
        return buildIdentityOwnershipRelations(entityById, identityByEntityId);
    }

    private Map<Long, List<EntityIdentity>> loadIdentities(Collection<Long> entityIds) {
        Map<Long, List<EntityIdentity>> identityByEntityId = new LinkedHashMap<>();
        for (Long entityId : entityIds) {
            if (entityId == null) {
                continue;
            }
            List<EntityIdentity> identities = entityIdentityReadModelService.findIdentities(entityId);
            identityByEntityId.put(entityId, identities == null ? List.of() : identities);
        }
        return identityByEntityId;
    }

    private Map<Long, List<EntityIdentity>> loadMissingIdentities(
            Collection<Long> entityIds,
            Collection<Long> loadedEntityIds) {
        Set<Long> loaded = new LinkedHashSet<>(loadedEntityIds);
        List<Long> missingIds = entityIds.stream()
                .filter(Objects::nonNull)
                .filter(entityId -> !loaded.contains(entityId))
                .toList();
        return loadIdentities(missingIds);
    }

    private void expandIdentityOwnershipEntities(Map<Long, ObserveEntity> entityById,
                                                 Map<Long, List<EntityIdentity>> identityByEntityId,
                                                 String environment) {
        Set<String> identityKeys = new LinkedHashSet<>();
        Set<String> normalizedValues = new LinkedHashSet<>();
        for (List<EntityIdentity> identities : identityByEntityId.values()) {
            for (EntityIdentity identity : identities) {
                if (isOwnershipIdentity(identity)) {
                    identityKeys.add(identity.getIdentityKey());
                    normalizedValues.add(identityValue(identity));
                }
            }
        }
        normalizedValues.removeIf(value -> !StringUtils.hasText(value));
        if (identityKeys.isEmpty() || normalizedValues.isEmpty()) {
            return;
        }
        List<EntityIdentity> matches = entityIdentityReadModelService.findMatchingIdentities(identityKeys,
                normalizedValues);
        if (matches == null || matches.isEmpty()) {
            return;
        }
        Set<Long> missingEntityIds = matches.stream()
                .map(EntityIdentity::getEntityId)
                .filter(Objects::nonNull)
                .filter(entityId -> !entityById.containsKey(entityId))
                .collect(java.util.stream.Collectors.toCollection(LinkedHashSet::new));
        if (missingEntityIds.isEmpty()) {
            return;
        }
        entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(missingEntityIds).stream()
                .filter(entity -> matchesEnvironment(entity, environment))
                .sorted(Comparator.comparing(ObserveEntity::getId))
                .forEach(entity -> entityById.putIfAbsent(entity.getId(), entity));
    }

    private boolean isOwnershipIdentity(EntityIdentity identity) {
        if (identity == null || !StringUtils.hasText(identity.getIdentityKey())
                || !StringUtils.hasText(identityValue(identity))) {
            return false;
        }
        return IDENTITY_K8S_POD_NAME.equals(identity.getIdentityKey())
                || IDENTITY_HOST_NAME.equals(identity.getIdentityKey());
    }

    private List<EntityRelation> buildIdentityOwnershipRelations(
            Map<Long, ObserveEntity> entityById,
            Map<Long, List<EntityIdentity>> identityByEntityId) {
        Map<String, List<Long>> podEntityIdsByName = new LinkedHashMap<>();
        Map<String, List<Long>> hostEntityIdsByName = new LinkedHashMap<>();
        for (ObserveEntity entity : entityById.values()) {
            List<EntityIdentity> identities = identityByEntityId.getOrDefault(entity.getId(), List.of());
            String podName = identityValue(identities, IDENTITY_K8S_POD_NAME);
            if (StringUtils.hasText(podName) && isPodEntity(entity)) {
                podEntityIdsByName.computeIfAbsent(podName, ignored -> new ArrayList<>()).add(entity.getId());
            }
            String hostName = identityValue(identities, IDENTITY_HOST_NAME);
            if (StringUtils.hasText(hostName) && isHostEntity(entity)) {
                hostEntityIdsByName.computeIfAbsent(hostName, ignored -> new ArrayList<>()).add(entity.getId());
            }
        }

        Map<String, EntityRelation> relationByKey = new LinkedHashMap<>();
        for (ObserveEntity entity : entityById.values()) {
            List<EntityIdentity> identities = identityByEntityId.getOrDefault(entity.getId(), List.of());
            if (isServiceEntity(entity)) {
                addIdentityRelations(relationByKey, entity, identityValue(identities, IDENTITY_K8S_POD_NAME),
                        podEntityIdsByName, RELATION_TYPE_DEPLOYED_ON, IDENTITY_K8S_POD_NAME, entityById);
                if (!StringUtils.hasText(identityValue(identities, IDENTITY_K8S_POD_NAME))) {
                    addIdentityRelations(relationByKey, entity, identityValue(identities, IDENTITY_HOST_NAME),
                            hostEntityIdsByName, RELATION_TYPE_RUNS_ON, IDENTITY_HOST_NAME, entityById);
                }
            }
            if (isPodEntity(entity)) {
                addIdentityRelations(relationByKey, entity, identityValue(identities, IDENTITY_HOST_NAME),
                        hostEntityIdsByName, RELATION_TYPE_RUNS_ON, IDENTITY_HOST_NAME, entityById);
            }
        }
        return new ArrayList<>(relationByKey.values());
    }

    private void addIdentityRelations(Map<String, EntityRelation> relationByKey,
                                      ObserveEntity source,
                                      String identityValue,
                                      Map<String, List<Long>> targetEntityIdsByIdentity,
                                      String relationType,
                                      String identityKey,
                                      Map<Long, ObserveEntity> entityById) {
        if (!StringUtils.hasText(identityValue)) {
            return;
        }
        for (Long targetEntityId : targetEntityIdsByIdentity.getOrDefault(identityValue, List.of())) {
            if (Objects.equals(source.getId(), targetEntityId)) {
                continue;
            }
            ObserveEntity target = entityById.get(targetEntityId);
            if (target == null) {
                continue;
            }
            EntityRelation relation = EntityRelation.builder()
                    .sourceEntityId(source.getId())
                    .targetEntityId(targetEntityId)
                    .targetRef(entityTargetRef(target))
                    .relationType(relationType)
                    .relationSource(SOURCE_KIND_K8S_WORKLOAD)
                    .status("confirmed")
                    .score(90)
                    .attributes(Map.of(
                            RELATION_ATTRIBUTE_IDENTITY_KEY, identityKey,
                            RELATION_ATTRIBUTE_IDENTITY_VALUE, identityValue))
                    .build();
            relationByKey.putIfAbsent(relationKey(relation), relation);
        }
    }

    private List<EntityTopologyGraphInfo.Node> buildNodes(Map<Long, ObserveEntity> entityById,
                                                          List<EntityMonitorBind> monitorBinds,
                                                          Map<Long, Monitor> monitorById,
                                                          Long focusEntityId,
                                                          List<TraceCallTopologyEdgeInfo> traceCallEdges) {
        Map<String, EntityTopologyGraphInfo.RedMetrics> metricsByNode =
                buildNodeRedMetrics(traceCallEdges, false);
        List<EntityTopologyGraphInfo.Node> nodes = new ArrayList<>(entityById.values().stream()
                .sorted(Comparator.comparing(entity -> Objects.equals(entity.getId(), focusEntityId) ? 0 : 1))
                .map(entity -> new EntityTopologyGraphInfo.Node(
                        String.valueOf(entity.getId()),
                        entity.getId(),
                        displayName(entity),
                        valueOrUnknown(entity.getType()),
                        valueOrUnknown(entity.getNamespace()),
                        valueOrUnknown(entity.getEnvironment()),
                        valueOrUnknown(entity.getStatus()),
                        Objects.equals(entity.getId(), focusEntityId),
                        List.of(SOURCE_KIND_ENTITY_RELATION, valueOrUnknown(entity.getSource())),
                        metricsByNode.getOrDefault(entity.getId().toString(), emptyRedMetrics())))
                .toList());
        Map<String, EntityTopologyGraphInfo.Node> observedNodes = new LinkedHashMap<>();
        for (TraceCallTopologyEdgeInfo edge : traceCallEdges) {
            addObservedNode(observedNodes, metricsByNode, edge.sourceEntityId(), edge.sourceService());
            addObservedNode(observedNodes, metricsByNode, edge.targetEntityId(), edge.targetService());
        }
        nodes.addAll(observedNodes.values());
        nodes.addAll(buildMonitorNodes(monitorBinds, monitorById, entityById));
        return nodes;
    }

    private List<EntityTopologyGraphInfo.Node> serviceNodes(TraceCallTopologyReadModel model) {
        var edges = model.edges();
        var metrics = buildNodeRedMetrics(edges, true);
        Map<String, EntityTopologyGraphInfo.Node> nodes = new LinkedHashMap<>();
        for (var edge : edges) {
            addServiceEndpoint(nodes, metrics, edge.sourceEntityId(), edge.sourceService());
            addServiceEndpoint(nodes, metrics, edge.targetEntityId(), edge.targetService());
        }
        for (var entity : model.entityById().values()) {
            String id = entity.getId().toString();
            if (metrics.containsKey(id)) {
                nodes.putIfAbsent(id, new EntityTopologyGraphInfo.Node(id, entity.getId(), displayName(entity),
                        entity.getType(), entity.getNamespace(), entity.getEnvironment(), entity.getStatus(), false,
                        List.of(SOURCE_KIND_OTLP_TRACE_CALL), metrics.get(id)));
            }
        }
        return List.copyOf(nodes.values());
    }

    private void addObservedNode(Map<String, EntityTopologyGraphInfo.Node> nodes,
                                 Map<String, EntityTopologyGraphInfo.RedMetrics> metricsByNode,
                                 Long entityId, ObservedService service) {
        if (entityId == null && service != null) {
            addServiceEndpoint(nodes, metricsByNode, null, service);
        }
    }

    private void addServiceEndpoint(Map<String, EntityTopologyGraphInfo.Node> nodes,
                                    Map<String, EntityTopologyGraphInfo.RedMetrics> metrics,
                                    Long entityId, ObservedService service) {
        if (service == null) {
            return;
        }
        String nodeId = service.nodeId();
        nodes.computeIfAbsent(nodeId, id -> new EntityTopologyGraphInfo.Node(id, entityId,
                service.name(), service.peerTechnology() == null ? "service" : service.peerTechnology(),
                service.namespace(), service.environment(), UNKNOWN_STATUS, false,
                service.peerTechnology() == null ? List.of(SOURCE_KIND_OTLP_TRACE_CALL)
                        : List.of(SOURCE_KIND_OTLP_TRACE_CALL, "inferred-peer", service.peerBasis()),
                metrics.getOrDefault(id, emptyRedMetrics())));
    }

    private List<EntityTopologyGraphInfo.Node> buildMonitorNodes(List<EntityMonitorBind> monitorBinds,
                                                                 Map<Long, Monitor> monitorById,
                                                                 Map<Long, ObserveEntity> entityById) {
        List<EntityTopologyGraphInfo.Node> nodes = new ArrayList<>();
        for (EntityMonitorBind bind : monitorBinds) {
            Monitor monitor = monitorById.get(bind.getMonitorId());
            if (monitor == null) {
                continue;
            }
            ObserveEntity entity = entityById.get(bind.getEntityId());
            nodes.add(new EntityTopologyGraphInfo.Node(
                    monitorNodeId(bind.getMonitorId()),
                    monitor.getId(),
                    monitorDisplayName(monitor),
                    "monitor",
                    valueOrUnknown(monitor.getApp()),
                    monitorEnvironment(monitor, entity),
                    monitorHealth(monitor),
                    false,
                    List.of(SOURCE_KIND_MONITOR_BIND, valueOrUnknown(bind.getBindSource())),
                    emptyRedMetrics()));
        }
        return nodes;
    }

    private List<EntityTopologyGraphInfo.Edge> buildEdges(List<EntityRelation> relations,
                                                          Set<Long> visibleEntityIds,
                                                          List<EntityMonitorBind> monitorBinds,
                                                          Map<Long, Monitor> monitorById,
                                                          List<TraceCallTopologyEdgeInfo> traceCallEdges) {
        List<EntityTopologyGraphInfo.Edge> edges = new ArrayList<>(relations.stream()
                .filter(relation -> relation.getSourceEntityId() != null)
                .filter(relation -> visibleEntityIds.contains(relation.getSourceEntityId()))
                .filter(relation -> relation.getTargetEntityId() == null
                        || visibleEntityIds.contains(relation.getTargetEntityId()))
                .map(relation -> new EntityTopologyGraphInfo.Edge(
                        relationKey(relation),
                        relation.getId(),
                        String.valueOf(relation.getSourceEntityId()),
                        relation.getTargetEntityId() == null ? null : String.valueOf(relation.getTargetEntityId()),
                        relation.getSourceEntityId(),
                        relation.getTargetEntityId(),
                        relation.getTargetRef(),
                        null,
                        null,
                        null,
                        null,
                        valueOrUnknown(relation.getRelationType()),
                        valueOrUnknown(relation.getRelationSource()),
                        valueOrUnknown(relation.getStatus()),
                        relation.getScore(),
                        relationEvidenceBadges(relation),
                        emptyRedMetrics()))
                .toList());
        edges.addAll(buildMonitorBindEdges(monitorBinds, visibleEntityIds, monitorById));
        edges.addAll(buildTraceCallEdges(traceCallEdges, visibleEntityIds, false));
        return edges;
    }

    private EdgePageResult filterAndPageEdges(List<EntityTopologyGraphInfo.Edge> edges,
                                              String relationType,
                                              Boolean hideInternal,
                                              Integer pageIndex,
                                              Integer pageSize) {
        List<EntityTopologyGraphInfo.Edge> filtered = edges.stream()
                .filter(edge -> matchesRelationType(edge, relationType))
                .filter(edge -> !isInternalEdge(edge, hideInternal))
                .toList();
        int normalizedPageIndex = normalizePageIndex(pageIndex);
        int normalizedPageSize = normalizePageSize(pageSize);
        if (normalizedPageSize <= 0) {
            return new EdgePageResult(filtered,
                    new EntityTopologyGraphInfo.EdgePage(normalizedPageIndex, 0, filtered.size(), false),
                    normalizedPageIndex > 0);
        }
        long offset = (long) normalizedPageIndex * normalizedPageSize;
        List<EntityTopologyGraphInfo.Edge> visible;
        if (offset >= filtered.size()) {
            visible = List.of();
        } else {
            visible = filtered.stream()
                    .skip(offset)
                    .limit(normalizedPageSize)
                    .toList();
        }
        boolean hasNext = offset + visible.size() < filtered.size();
        boolean partial = normalizedPageIndex > 0 || hasNext;
        return new EdgePageResult(visible,
                new EntityTopologyGraphInfo.EdgePage(
                        normalizedPageIndex, normalizedPageSize, filtered.size(), hasNext),
                partial);
    }

    private void applyEdgePageEvidence(EntityTopologyGraphInfo graph, EdgePageResult result) {
        graph.setEdgePage(result.page());
        if (result.partial()) {
            addPartialReason(graph, PARTIAL_REASON_EDGE_PAGE);
        }
    }

    private void addPartialReason(EntityTopologyGraphInfo graph, String reason) {
        graph.setPartial(true);
        Set<String> reasons = new LinkedHashSet<>(graph.getPartialReasons());
        reasons.add(reason);
        LinkedHashSet<String> stableReasons = new LinkedHashSet<>();
        if (reasons.contains(PARTIAL_REASON_ENTITY_SEED_LIMIT)) {
            stableReasons.add(PARTIAL_REASON_ENTITY_SEED_LIMIT);
        }
        if (reasons.contains(PARTIAL_REASON_EDGE_PAGE)) {
            stableReasons.add(PARTIAL_REASON_EDGE_PAGE);
        }
        graph.setPartialReasons(stableReasons);
    }

    private void initializeEdgePageEvidence(EntityTopologyGraphInfo graph,
                                            Integer pageIndex,
                                            Integer pageSize) {
        int normalizedPageIndex = normalizePageIndex(pageIndex);
        graph.setEdgePage(new EntityTopologyGraphInfo.EdgePage(
                normalizedPageIndex, normalizePageSize(pageSize), 0, false));
        if (normalizedPageIndex > 0) {
            addPartialReason(graph, PARTIAL_REASON_EDGE_PAGE);
        }
    }

    private record EdgePageResult(List<EntityTopologyGraphInfo.Edge> edges,
                                  EntityTopologyGraphInfo.EdgePage page,
                                  boolean partial) {
    }

    private List<EntityTopologyGraphInfo.Node> filterNodesByVisibleEdges(
            List<EntityTopologyGraphInfo.Node> nodes,
            List<EntityTopologyGraphInfo.Edge> edges,
            Long focusEntityId,
            String relationType,
            Integer pageSize) {
        if (!StringUtils.hasText(relationType) && normalizePageSize(pageSize) <= 0) {
            return nodes;
        }
        Set<String> visibleNodeIds = new LinkedHashSet<>();
        if (focusEntityId != null) {
            visibleNodeIds.add(String.valueOf(focusEntityId));
        }
        for (EntityTopologyGraphInfo.Edge edge : edges) {
            if (StringUtils.hasText(edge.getSourceNodeId())) {
                visibleNodeIds.add(edge.getSourceNodeId());
            }
            if (StringUtils.hasText(edge.getTargetNodeId())) {
                visibleNodeIds.add(edge.getTargetNodeId());
            }
        }
        return nodes.stream()
                .filter(node -> visibleNodeIds.contains(node.getId()))
                .toList();
    }

    private boolean matchesRelationType(EntityTopologyGraphInfo.Edge edge, String relationType) {
        return !StringUtils.hasText(relationType)
                || relationType.equalsIgnoreCase(valueOrUnknown(edge.getRelationType()));
    }

    private boolean isInternalEdge(EntityTopologyGraphInfo.Edge edge, Boolean hideInternal) {
        if (!Boolean.TRUE.equals(hideInternal)) {
            return false;
        }
        return containsHertzBeatInternalRef(edge.getRelationSource())
                || containsHertzBeatInternalRef(edge.getSourceNodeId())
                || containsHertzBeatInternalRef(edge.getTargetNodeId())
                || containsHertzBeatInternalRef(edge.getTargetRef());
    }

    private boolean containsHertzBeatInternalRef(String value) {
        return StringUtils.hasText(value) && value.toLowerCase().contains("hertzbeat");
    }

    private List<EntityTopologyGraphInfo.Edge> buildMonitorBindEdges(List<EntityMonitorBind> monitorBinds,
                                                                     Set<Long> visibleEntityIds,
                                                                     Map<Long, Monitor> monitorById) {
        List<EntityTopologyGraphInfo.Edge> edges = new ArrayList<>();
        for (EntityMonitorBind bind : monitorBinds) {
            if (bind.getEntityId() == null
                    || bind.getMonitorId() == null
                    || !visibleEntityIds.contains(bind.getEntityId())
                    || !monitorById.containsKey(bind.getMonitorId())) {
                continue;
            }
            edges.add(new EntityTopologyGraphInfo.Edge(
                    monitorBindEdgeId(bind),
                    bind.getId(),
                    String.valueOf(bind.getEntityId()),
                    monitorNodeId(bind.getMonitorId()),
                    bind.getEntityId(),
                    null,
                    monitorNodeId(bind.getMonitorId()),
                    null,
                    null,
                    null,
                    null,
                    RELATION_TYPE_MONITORS,
                    SOURCE_KIND_MONITOR_BIND,
                    valueOrUnknown(bind.getStatus()),
                    bind.getScore(),
                    List.of(SOURCE_KIND_MONITOR_BIND, valueOrUnknown(bind.getBindSource())),
                    emptyRedMetrics()));
        }
        return edges;
    }

    private List<EntityTopologyGraphInfo.Edge> buildTraceCallEdges(List<TraceCallTopologyEdgeInfo> traceCallEdges,
                                                                   Set<Long> visibleEntityIds, boolean deployments) {
        List<EntityTopologyGraphInfo.Edge> edges = new ArrayList<>();
        for (TraceCallTopologyEdgeInfo traceEdge : traceCallEdges) {
            if ((traceEdge.sourceEntityId() == null ? traceEdge.sourceService() == null : !visibleEntityIds.contains(traceEdge.sourceEntityId()))
                    || (traceEdge.targetEntityId() == null ? traceEdge.targetService() == null : !visibleEntityIds.contains(traceEdge.targetEntityId()))) {
                continue;
            }
            String targetRef = traceEdge.targetRef();
            if (!StringUtils.hasText(targetRef) && StringUtils.hasText(traceEdge.traceId())) {
                targetRef = "trace:" + traceEdge.traceId();
            }
            edges.add(new EntityTopologyGraphInfo.Edge(
                    traceEdge.id(),
                    null,
                    traceEdge.sourceNodeId(deployments),
                    traceEdge.targetNodeId(deployments),
                    traceEdge.sourceEntityId(),
                    traceEdge.targetEntityId(),
                    targetRef,
                    traceEdge.traceId(),
                    traceEdge.sampleSpanId(),
                    traceEdge.firstSeen(),
                    traceEdge.lastSeen(),
                    RELATION_TYPE_TRACE_CALL,
                    StringUtils.hasText(traceEdge.relationSource())
                            ? traceEdge.relationSource()
                            : SOURCE_KIND_OTLP_TRACE_CALL,
                    valueOrUnknown(traceEdge.status()),
                    traceEdge.score(),
                    traceEvidenceBadges(traceEdge),
                    toGraphRedMetrics(traceEdge.redMetrics())));
        }
        return edges;
    }

    private Map<String, EntityTopologyGraphInfo.RedMetrics> buildNodeRedMetrics(Collection<TraceCallTopologyEdgeInfo> edges, boolean deployments) {
        Map<String, RedMetricAccumulator> sums = new LinkedHashMap<>();
        for (var edge : edges) {
            if (edge.redMetrics() == null) {
                continue;
            }
            if (edge.sourceEntityId() != null || edge.sourceService() != null) {
                sums.computeIfAbsent(edge.sourceNodeId(deployments), ignored -> new RedMetricAccumulator()).add(edge.redMetrics());
            }
            if (edge.targetEntityId() != null || edge.targetService() != null) {
                sums.computeIfAbsent(edge.targetNodeId(deployments), ignored -> new RedMetricAccumulator()).add(edge.redMetrics());
            }
        }
        Map<String, EntityTopologyGraphInfo.RedMetrics> result = new LinkedHashMap<>();
        sums.forEach((node, sum) -> result.put(node, sum.toGraphRedMetrics()));
        return result;
    }

    private EntityTopologyGraphInfo.RedMetrics toGraphRedMetrics(TraceCallTopologyEdgeInfo.RedMetrics metrics) {
        if (metrics == null) {
            return emptyRedMetrics();
        }
        return new EntityTopologyGraphInfo.RedMetrics(
                metrics.requestRatePerSecond(),
                metrics.requestCount(),
                metrics.errorRate(),
                metrics.errorCount(),
                metrics.latencyP95Ms(),
                metrics.latencyAvgMs(), metrics.measurements());
    }

    private EntityTopologyGraphInfo.RedMetrics emptyRedMetrics() {
        return new EntityTopologyGraphInfo.RedMetrics();
    }

    private List<String> traceEvidenceBadges(TraceCallTopologyEdgeInfo edge) {
        if (SOURCE_KIND_MANUAL_DEPENDENCY.equals(edge.relationSource())) {
            return List.of(SOURCE_KIND_MANUAL_DEPENDENCY);
        }
        List<String> badges = new ArrayList<>();
        badges.add(SOURCE_KIND_OTLP_TRACE_CALL);
        if (StringUtils.hasText(edge.relationSource())
                && !SOURCE_KIND_OTLP_TRACE_CALL.equals(edge.relationSource())) {
            badges.add(edge.relationSource());
        }
        if (edge.targetService() != null && StringUtils.hasText(edge.targetService().peerBasis())) {
            badges.add("inferred-peer");
            badges.add(edge.targetService().peerBasis());
        }
        if (StringUtils.hasText(edge.traceId())) {
            badges.add(edge.traceId());
            if (StringUtils.hasText(edge.spanName())) {
                badges.add(edge.spanName());
            }
        }
        return badges;
    }

    private static class RedMetricAccumulator {

        private double requestRatePerSecond;
        private long requestCount;
        private long errorCount;
        private double weightedLatencyAvgMs;
        private long latencyAvgWeight;
        private int populations;
        private Double latencyP95Ms;

        private void add(TraceCallTopologyEdgeInfo.RedMetrics metrics) {
            if (metrics.requestRatePerSecond() != null) {
                requestRatePerSecond += metrics.requestRatePerSecond();
            }
            long metricRequestCount = metrics.requestCount() == null ? 0L : metrics.requestCount();
            requestCount += metricRequestCount;
            if (metrics.errorCount() != null) {
                errorCount += metrics.errorCount();
            }
            // A combined percentile requires the original distribution or mergeable sketches.
            if (metricRequestCount > 0L) {
                populations++;
                latencyP95Ms = populations == 1 ? metrics.latencyP95Ms() : null;
            }
            if (metrics.latencyAvgMs() != null && metricRequestCount > 0L) {
                weightedLatencyAvgMs += metrics.latencyAvgMs() * metricRequestCount;
                latencyAvgWeight += metricRequestCount;
            }
        }

        private EntityTopologyGraphInfo.RedMetrics toGraphRedMetrics() {
            Double errorRate = requestCount == 0L ? null : (double) errorCount / requestCount;
            Double latencyAvgMs = latencyAvgWeight == 0L ? null : weightedLatencyAvgMs / latencyAvgWeight;
            return new EntityTopologyGraphInfo.RedMetrics(
                    requestRatePerSecond,
                    requestCount,
                    errorRate,
                    errorCount,
                    latencyP95Ms,
                    latencyAvgMs, null);
        }
    }

    private List<EntityTopologyGraphInfo.TimelineEvent> buildImpactTimeline(
            Map<Long, ObserveEntity> entityById,
            List<EntityRelation> relations,
            List<EntityMonitorBind> monitorBinds) {
        List<EntityTopologyGraphInfo.TimelineEvent> events = new ArrayList<>();
        events.addAll(buildEntityActivityTimelineEvents(entityById));
        events.addAll(buildRelationTimelineEvents(relations));
        events.addAll(buildMonitorBindTimelineEvents(monitorBinds));
        events.sort(Comparator
                .comparing(EntityTopologyGraphInfo.TimelineEvent::getOccurredAt,
                        Comparator.nullsLast(Comparator.reverseOrder()))
                .thenComparing(EntityTopologyGraphInfo.TimelineEvent::getId));
        return events.stream()
                .limit(IMPACT_TIMELINE_LIMIT)
                .toList();
    }

    private List<EntityTopologyGraphInfo.TimelineEvent> buildEntityActivityTimelineEvents(
            Map<Long, ObserveEntity> entityById) {
        if (entityById.isEmpty() || entityActivityReadModelService == null) {
            return List.of();
        }
        List<Long> entityIds = new ArrayList<>(entityById.keySet());
        Map<Long, EntityDefinitionActivity> activityByEntityId =
                entityActivityReadModelService.findLatestDefinitionActivities(entityIds);
        if (activityByEntityId == null || activityByEntityId.isEmpty()) {
            return List.of();
        }
        return activityByEntityId.values().stream()
                .filter(activity -> activity != null && entityById.containsKey(activity.getEntityId()))
                .filter(activity -> activity.getGmtCreate() != null)
                .map(activity -> new EntityTopologyGraphInfo.TimelineEvent(
                        "activity:" + activity.getId(),
                        null,
                        activity.getEntityId(),
                        "cmdb-manual-label",
                        "entity-definition",
                        valueOrUnknown(activity.getSummary()),
                        valueOrUnknown(activity.getDetail()),
                        actor(activity.getCreator(), null),
                        activity.getGmtCreate()))
                .toList();
    }

    private List<EntityTopologyGraphInfo.TimelineEvent> buildRelationTimelineEvents(List<EntityRelation> relations) {
        return relations.stream()
                .filter(relation -> relation != null && relationEventTime(relation) != null)
                .map(relation -> new EntityTopologyGraphInfo.TimelineEvent(
                        "relation:" + relationKey(relation),
                        relationKey(relation),
                        relation.getSourceEntityId(),
                        relationTimelineSourceKind(relation),
                        "relation-updated",
                        valueOrUnknown(relation.getRelationType()),
                        timelineDetail(relation.getRelationSource(), relation.getStatus()),
                        actor(relation.getCreator(), relation.getModifier()),
                        relationEventTime(relation)))
                .toList();
    }

    private List<EntityTopologyGraphInfo.TimelineEvent> buildMonitorBindTimelineEvents(
            List<EntityMonitorBind> monitorBinds) {
        return monitorBinds.stream()
                .filter(bind -> bind != null && bindEventTime(bind) != null)
                .map(bind -> new EntityTopologyGraphInfo.TimelineEvent(
                        "monitor-bind:" + valueOrUnknown(String.valueOf(bind.getId())),
                        monitorBindEdgeId(bind),
                        bind.getEntityId(),
                        SOURCE_KIND_MONITOR_BIND,
                        "monitor-bind-updated",
                        valueOrUnknown(bind.getBindSource()),
                        timelineDetail(bind.getBindType(), bind.getStatus()),
                        actor(bind.getCreator(), bind.getModifier()),
                        bindEventTime(bind)))
                .toList();
    }

    private String relationTimelineSourceKind(EntityRelation relation) {
        String source = valueOrUnknown(relation.getRelationSource()).toLowerCase();
        String type = valueOrUnknown(relation.getRelationType()).toLowerCase();
        if (source.contains("trace") || type.contains("trace") || type.contains("call")) {
            return SOURCE_KIND_OTLP_TRACE_CALL;
        }
        if (source.contains("monitor") || type.contains("monitor")) {
            return SOURCE_KIND_MONITOR_BIND;
        }
        if (source.contains("template") || type.contains("template")) {
            return "template-dependency";
        }
        if (source.contains("k8s") || type.contains("k8s") || type.contains("workload")) {
            return "k8s-workload";
        }
        if (source.contains("database") || source.contains("middleware") || type.contains("database")) {
            return "database-middleware-connection";
        }
        return "cmdb-manual-label";
    }

    private LocalDateTime relationEventTime(EntityRelation relation) {
        return relation.getGmtUpdate() == null ? relation.getGmtCreate() : relation.getGmtUpdate();
    }

    private LocalDateTime bindEventTime(EntityMonitorBind bind) {
        return bind.getGmtUpdate() == null ? bind.getGmtCreate() : bind.getGmtUpdate();
    }

    private String actor(String creator, String modifier) {
        if (StringUtils.hasText(modifier)) {
            return modifier;
        }
        return StringUtils.hasText(creator) ? creator : "system";
    }

    private String timelineDetail(String left, String right) {
        String first = valueOrUnknown(left);
        String second = valueOrUnknown(right);
        if (UNKNOWN_STATUS.equals(first)) {
            return second;
        }
        if (UNKNOWN_STATUS.equals(second)) {
            return first;
        }
        return first + " / " + second;
    }

    private int normalizeDepth(int requestedDepth) {
        if (requestedDepth <= 0) {
            return DEFAULT_DEPTH;
        }
        return Math.min(requestedDepth, MAX_DEPTH);
    }

    private String normalizeSourceKind(String sourceKind) {
        return "otel".equalsIgnoreCase(sourceKind == null ? null : sourceKind.trim()) ? SOURCE_KIND_OTLP_TRACE_CALL
                : StringUtils.hasText(sourceKind) ? sourceKind.trim() : SOURCE_KIND_ENTITY_RELATION;
    }

    private String normalizeOptionalText(String value) {
        return StringUtils.hasText(value) ? value.trim() : null;
    }

    private int normalizePageIndex(Integer pageIndex) {
        return pageIndex == null || pageIndex < 0 ? 0 : pageIndex;
    }

    private int normalizePageSize(Integer pageSize) {
        if (pageSize == null || pageSize <= 0) {
            return 0;
        }
        return Math.min(pageSize, MAX_TOPOLOGY_EDGE_PAGE_SIZE);
    }

    private boolean matchesEnvironment(ObserveEntity entity, String environment) {
        if (!StringUtils.hasText(environment) || "all".equalsIgnoreCase(environment.trim())) {
            return true;
        }
        return environment.trim().equalsIgnoreCase(entity.getEnvironment());
    }

    private String displayName(ObserveEntity entity) {
        if (StringUtils.hasText(entity.getDisplayName())) {
            return entity.getDisplayName();
        }
        return valueOrUnknown(entity.getName());
    }

    private String monitorNodeId(Long monitorId) {
        return "monitor:" + monitorId;
    }

    private String monitorBindEdgeId(EntityMonitorBind bind) {
        if (bind.getId() != null) {
            return SOURCE_KIND_MONITOR_BIND + ":" + bind.getId();
        }
        return SOURCE_KIND_MONITOR_BIND + ":" + bind.getEntityId() + ":" + bind.getMonitorId();
    }

    private String monitorDisplayName(Monitor monitor) {
        if (StringUtils.hasText(monitor.getName())) {
            return monitor.getName();
        }
        if (StringUtils.hasText(monitor.getInstance())) {
            return monitor.getInstance();
        }
        return monitorNodeId(monitor.getId());
    }

    private String monitorEnvironment(Monitor monitor, ObserveEntity entity) {
        if (entity != null && StringUtils.hasText(entity.getEnvironment())) {
            return entity.getEnvironment();
        }
        if (monitor.getLabels() != null && StringUtils.hasText(monitor.getLabels().get("env"))) {
            return monitor.getLabels().get("env");
        }
        return UNKNOWN_STATUS;
    }

    private String monitorHealth(Monitor monitor) {
        return switch (monitor.getStatus()) {
            case 1 -> "healthy";
            case 2 -> "critical";
            case 0 -> "warning";
            default -> UNKNOWN_STATUS;
        };
    }

    private List<EntityRelation> mergeRelations(List<EntityRelation> persistedRelations,
                                                List<EntityRelation> derivedRelations) {
        if (derivedRelations.isEmpty()) {
            return persistedRelations;
        }
        Map<String, EntityRelation> relationByKey = new LinkedHashMap<>();
        persistedRelations.forEach(relation -> relationByKey.putIfAbsent(relationKey(relation), relation));
        derivedRelations.forEach(relation -> relationByKey.putIfAbsent(relationKey(relation), relation));
        return new ArrayList<>(relationByKey.values());
    }

    private List<String> relationEvidenceBadges(EntityRelation relation) {
        List<String> badges = new ArrayList<>();
        String relationSource = valueOrUnknown(relation.getRelationSource());
        if (!SOURCE_KIND_K8S_WORKLOAD.equals(relationSource)
                && !SOURCE_KIND_GREPTIME_SEMANTIC.equals(relationSource)) {
            badges.add(SOURCE_KIND_ENTITY_RELATION);
        }
        badges.add(relationSource);
        String identityKey = relation.getAttributes() == null
                ? null
                : relation.getAttributes().get(RELATION_ATTRIBUTE_IDENTITY_KEY);
        if (StringUtils.hasText(identityKey)) {
            badges.add(identityKey);
        }
        return badges;
    }

    private String identityValue(List<EntityIdentity> identities, String identityKey) {
        return identities.stream()
                .filter(identity -> identityKey.equals(identity.getIdentityKey()))
                .map(this::identityValue)
                .filter(StringUtils::hasText)
                .findFirst()
                .orElse(null);
    }

    private String identityValue(EntityIdentity identity) {
        if (identity == null) {
            return null;
        }
        if (StringUtils.hasText(identity.getNormalizedValue())) {
            return identity.getNormalizedValue();
        }
        return StringUtils.hasText(identity.getIdentityValue())
                ? identity.getIdentityValue().trim().toLowerCase(java.util.Locale.ROOT)
                : null;
    }

    private boolean isServiceEntity(ObserveEntity entity) {
        String type = valueOrUnknown(entity.getType()).toLowerCase();
        return "service".equals(type) || "api".equals(type);
    }

    private boolean isPodEntity(ObserveEntity entity) {
        String type = valueOrUnknown(entity.getType()).toLowerCase();
        return type.contains("pod") || type.contains("workload") || type.startsWith("k8s");
    }

    private boolean isHostEntity(ObserveEntity entity) {
        String type = valueOrUnknown(entity.getType()).toLowerCase();
        return "host".equals(type) || "system".equals(type) || "node".equals(type);
    }

    private String entityTargetRef(ObserveEntity entity) {
        return valueOrUnknown(entity.getType()) + ":"
                + valueOrUnknown(entity.getNamespace()) + "/"
                + displayName(entity);
    }

    private String valueOrUnknown(String value) {
        return StringUtils.hasText(value) ? value : UNKNOWN_STATUS;
    }

    private String relationKey(EntityRelation relation) {
        if (relation.getId() != null) {
            return String.valueOf(relation.getId());
        }
        return relation.getSourceEntityId()
                + ":" + relation.getTargetEntityId()
                + ":" + valueOrUnknown(relation.getTargetRef())
                + ":" + valueOrUnknown(relation.getRelationType());
    }
}
