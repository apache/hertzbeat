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

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Function;
import java.util.function.Supplier;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.common.support.exception.CommonException;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.warehouse.repository.ServiceCallMeasurements;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.CollectionUtils;
import org.springframework.util.StringUtils;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Discovers service-call topology evidence from Greptime trace rows.
 */
@Service
public class TraceCallTopologyQueryService {

    private static final ObjectMapper JSON_MAPPER = JsonMapper.builder().build();
    private static final int TRACE_ROW_LIMIT = 1500;
    // Aggregation discovers cross-window parents, reads calls and peers, then rechecks
    // the discovered scope. The single raw-span fallback cannot see those parents.
    private static final Duration SERVICE_GRAPH_QUERY_TIMEOUT = Duration.ofSeconds(10);
    private static final Duration RECENT_TRACE_QUERY_TIMEOUT = Duration.ofSeconds(3);
    private static final String SERVICE_NAME_KEY = "service.name";
    private static final String TRACE_TOPOLOGY_UNAVAILABLE = "trace_topology_unavailable";
    private static final Set<String> SERVICE_IDENTITY_KEYS = Set.of(SERVICE_NAME_KEY);

    private final TraceQueryRepository traceQueryRepository;
    private final EntityIdentityQueryService entityIdentityQueryService;
    private final EntityWorkspaceAccessService entityWorkspaceAccessService;
    private final Duration serviceGraphQueryTimeout;
    private final ObservedServiceRegistry registry;
    private ServiceDependencyDecisionProjectionService decisionProjection;

    @Autowired
    public TraceCallTopologyQueryService(TraceQueryRepository traceQueryRepository,
                                         EntityIdentityQueryService entityIdentityQueryService,
                                         EntityWorkspaceAccessService entityWorkspaceAccessService,
                                         ObservedServiceRegistry registry) {
        this(traceQueryRepository, entityIdentityQueryService, entityWorkspaceAccessService,
                registry, SERVICE_GRAPH_QUERY_TIMEOUT);
    }

    TraceCallTopologyQueryService(TraceQueryRepository traceQueryRepository,
                                  EntityIdentityQueryService entityIdentityQueryService,
                                  EntityWorkspaceAccessService entityWorkspaceAccessService,
                                  ObservedServiceRegistry registry, Duration serviceGraphQueryTimeout) {
        this.registry = registry;
        this.traceQueryRepository = traceQueryRepository;
        this.entityIdentityQueryService = entityIdentityQueryService;
        this.entityWorkspaceAccessService = entityWorkspaceAccessService;
        this.serviceGraphQueryTimeout = serviceGraphQueryTimeout == null || serviceGraphQueryTimeout.isZero()
                || serviceGraphQueryTimeout.isNegative()
                ? SERVICE_GRAPH_QUERY_TIMEOUT
                : serviceGraphQueryTimeout;
    }

    @Autowired(required = false)
    void setDecisionProjection(ServiceDependencyDecisionProjectionService decisionProjection) {
        this.decisionProjection = decisionProjection;
    }

    public TraceCallTopologyReadModel findTraceCallEdges(Collection<ObserveEntity> seedEntities,
                                                         String environment) {
        return findTraceCallEdges(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, seedEntities, environment, null, null, true);
    }

    public TraceCallTopologyReadModel findTraceCallEdges(Collection<ObserveEntity> seedEntities,
                                                         String environment,
                                                         Long start,
                                                         Long end) {
        return findTraceCallEdges(AuthTokenScopes.DEFAULT_WORKSPACE_ID, seedEntities, environment, start, end, true);
    }

    public TraceCallTopologyReadModel findTraceCallEdges(Collection<ObserveEntity> seedEntities,
                                                         String environment,
                                                         Long start,
                                                         Long end,
                                                         Boolean hideInternal) {
        return findTraceCallEdges(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, seedEntities, environment, start, end, hideInternal);
    }

    public TraceCallTopologyReadModel findTraceCallEdgesForOverview(String environment,
                                                                    Long start,
                                                                    Long end,
                                                                    Boolean hideInternal) {
        return findTraceCallEdgesForOverview(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, environment, start, end, hideInternal);
    }

    public TraceCallTopologyReadModel findTraceCallEdges(String workspaceId,
                                                         Collection<ObserveEntity> seedEntities,
                                                         String environment,
                                                         Long start,
                                                         Long end,
                                                         Boolean hideInternal) {
        if (!StringUtils.hasText(workspaceId)) {
            throw new CommonException(TRACE_TOPOLOGY_UNAVAILABLE);
        }
        if (CollectionUtils.isEmpty(seedEntities)) {
            return TraceCallTopologyReadModel.empty();
        }
        return findTraceCallEdges(
                workspaceId.trim(), seedEntities, environment, start, end, hideInternal, true);
    }

    public TraceCallTopologyReadModel findTraceCallEdgesForOverview(String workspaceId,
                                                                    String environment,
                                                                    Long start,
                                                                    Long end,
                                                                    Boolean hideInternal) {
        if (!StringUtils.hasText(workspaceId)) {
            throw new CommonException(TRACE_TOPOLOGY_UNAVAILABLE);
        }
        return findTraceCallEdges(
                workspaceId.trim(), Collections.emptyList(), environment, start, end, hideInternal, false);
    }

    private TraceCallTopologyReadModel findTraceCallEdges(String workspaceId,
                                                         Collection<ObserveEntity> seedEntities,
                                                         String environment,
                                                         Long start,
                                                         Long end,
                                                         Boolean hideInternal,
                                                         boolean scopeToSeedEntities) {
        boolean shouldHideInternal = hideInternal == null || hideInternal;
        QueryResult<TraceCallTopologyReadModel> serviceGraphQuery =
                findServiceGraphReadModel(workspaceId, seedEntities, environment, start, end, shouldHideInternal,
                        scopeToSeedEntities);
        // A declared dependency alone must not turn a failed query into a complete graph.
        if (serviceGraphQuery.succeeded()) {
            TraceCallTopologyReadModel serviceGraphReadModel = applyDecisions(
                    workspaceId, environment, start, end, serviceGraphQuery.value(), seedEntities);
            if (serviceGraphReadModel.partial() || !serviceGraphReadModel.edges().isEmpty()) {
                return serviceGraphReadModel;
            }
        }
        QueryResult<List<Map<String, Object>>> rawTraceQuery =
                queryRecentTraceRows(workspaceId, start, end, environment, shouldHideInternal);
        if (!serviceGraphQuery.succeeded() && !rawTraceQuery.succeeded()) {
            throw new CommonException(TRACE_TOPOLOGY_UNAVAILABLE);
        }
        boolean partial = !serviceGraphQuery.succeeded() || rawTraceQuery.value().size() > TRACE_ROW_LIMIT;
        List<TraceSpanRow> spans = rawTraceQuery.value()
                .stream().limit(TRACE_ROW_LIMIT)
                .map(row -> toTraceSpanRow(workspaceId, row))
                .filter(Objects::nonNull)
                .toList();
        if (spans.isEmpty()) {
            return applyDecisions(workspaceId, environment, start, end,
                    new TraceCallTopologyReadModel(Map.of(), List.of(), partial), seedEntities);
        }

        Set<ObservedService> observedServices = spans.stream()
                .map(TraceSpanRow::service)
                .collect(java.util.stream.Collectors.toCollection(LinkedHashSet::new));
        Map<ObservedService, ObserveEntity> entityByService = resolveEntityByService(workspaceId, seedEntities, observedServices,
                environment);
        Map<Long, ObserveEntity> entityById = new LinkedHashMap<>();
        entityByService.values().stream().filter(Objects::nonNull).forEach(entity -> entityById.putIfAbsent(entity.getId(), entity));
        List<TraceCallTopologyEdgeInfo> edges = buildTraceCallEdgesFromSpans(
                spans, entityByService, seedEntities, start, end, scopeToSeedEntities);
        return applyDecisions(workspaceId, environment, start, end,
                new TraceCallTopologyReadModel(entityById, edges, partial), seedEntities);
    }

    private QueryResult<TraceCallTopologyReadModel> findServiceGraphReadModel(
            String workspaceId,
            Collection<ObserveEntity> seedEntities,
            String environment,
            Long start,
            Long end,
            Boolean hideInternal,
            boolean scopeToSeedEntities) {
        Set<String> seedServiceNames = scopeToSeedEntities
                ? seedServiceNames(workspaceId, seedEntities) : Collections.emptySet();
        var query = queryWithTimeout(() -> safeList(traceQueryRepository.queryTraceServiceGraphRows(
                TRACE_ROW_LIMIT + 1, start, end, environment, workspaceId, seedServiceNames, hideInternal)),
                serviceGraphQueryTimeout, !scopeToSeedEntities);
        var model = mapServiceGraph(workspaceId, start, end, seedEntities, scopeToSeedEntities, query.value(),
                services -> resolveEntityByService(workspaceId, seedEntities, services, null));
        return new QueryResult<>(model, query.succeeded());
    }

    TraceCallTopologyReadModel dependencies(String workspaceId, String environment, long start, long end,
                                             TraceQueryRepository.ServiceGraphFocus focus, boolean hideInternal) {
        return applyDecisions(workspaceId, environment, start, end,
                dependenciesEvidence(workspaceId, environment, start, end, focus, hideInternal), focus, true);
    }

    TraceCallTopologyReadModel dependenciesEvidence(String workspaceId, String environment, long start, long end,
                                                     TraceQueryRepository.ServiceGraphFocus focus,
                                                     boolean hideInternal) {
        var rows = readServiceMap(() -> traceQueryRepository.queryServiceDependencies(
                TRACE_ROW_LIMIT + 1, start, end, environment, workspaceId, focus, hideInternal));
        return mapServiceGraph(workspaceId, start, end, List.of(), false, rows, services -> registry.resolve(workspaceId, services));
    }

    /** One bounded relation batch with its continuation in the warehouse scan. */
    record Batch(TraceCallTopologyReadModel model, String next) {
    }

    Batch batch(String workspace, String environment, long start, long end, TraceQueryRepository.ServiceGraphFocus focus,
                boolean hideInternal, String after) {
        var page = readServiceMap(() -> traceQueryRepository.serviceGraphPage(start, end, environment, workspace,
                focus, hideInternal, after));
        var model = applyDecisions(workspace, environment, start, end,
                mapServiceGraph(workspace, start, end, List.of(), false, page.rows(),
                        services -> registry.resolve(workspace, services)),
                focus, after == null || after.isEmpty());
        return new Batch(model, page.nextKey());
    }

    private TraceCallTopologyReadModel applyDecisions(String workspace,
                                                      String environment,
                                                      Long start,
                                                      Long end,
                                                      TraceCallTopologyReadModel model,
                                                      Collection<ObserveEntity> seedEntities) {
        if (decisionProjection == null) {
            return model;
        }
        Set<Long> visibleEntityIds = new LinkedHashSet<>();
        safeList(seedEntities).stream()
                .filter(Objects::nonNull)
                .map(ObserveEntity::getId)
                .filter(Objects::nonNull)
                .forEach(visibleEntityIds::add);
        visibleEntityIds.addAll(model.entityById().keySet());
        model.edges().stream().map(TraceCallTopologyEdgeInfo::sourceEntityId)
                .filter(Objects::nonNull).forEach(visibleEntityIds::add);
        model.edges().stream().map(TraceCallTopologyEdgeInfo::targetEntityId)
                .filter(Objects::nonNull).forEach(visibleEntityIds::add);
        Set<ObservedService> visibleServices = visibleServices(workspace, environment, seedEntities, model, null);
        return decisionProjection.apply(workspace, environment, start, end, model,
                visibleEntityIds, visibleServices, null, true);
    }

    private TraceCallTopologyReadModel applyDecisions(String workspace,
                                                      String environment,
                                                      long start,
                                                      long end,
                                                      TraceCallTopologyReadModel model,
                                                      TraceQueryRepository.ServiceGraphFocus focus,
                                                      boolean includeDeclarations) {
        if (decisionProjection == null) {
            return model;
        }
        Set<Long> visibleEntityIds = new LinkedHashSet<>(model.entityById().keySet());
        model.edges().stream().map(TraceCallTopologyEdgeInfo::sourceEntityId)
                .filter(Objects::nonNull).forEach(visibleEntityIds::add);
        model.edges().stream().map(TraceCallTopologyEdgeInfo::targetEntityId)
                .filter(Objects::nonNull).forEach(visibleEntityIds::add);
        Set<ObservedService> visibleServices = visibleServices(workspace, environment, List.of(), model, focus);
        return decisionProjection.apply(workspace, environment, start, end, model,
                visibleEntityIds, visibleServices, focus, includeDeclarations);
    }

    private Set<ObservedService> visibleServices(String workspace,
                                                 String environment,
                                                 Collection<ObserveEntity> seedEntities,
                                                 TraceCallTopologyReadModel model,
                                                 TraceQueryRepository.ServiceGraphFocus focus) {
        Set<ObservedService> services = new LinkedHashSet<>();
        safeList(seedEntities).stream()
                .filter(Objects::nonNull)
                .map(entity -> new ObservedService(workspace,
                        entity.getEnvironment(), entity.getNamespace(), entity.getName()))
                .forEach(services::add);
        model.edges().stream().map(TraceCallTopologyEdgeInfo::sourceService)
                .filter(Objects::nonNull).forEach(services::add);
        model.edges().stream().map(TraceCallTopologyEdgeInfo::targetService)
                .filter(Objects::nonNull).forEach(services::add);
        if (focus != null) {
            services.add(new ObservedService(workspace, environment, focus.namespace(), focus.service()));
        }
        return services;
    }

    // These endpoints require a complete warehouse page. Never replace a rejected page with raw samples.
    private <T> T readServiceMap(Supplier<T> query) {
        try {
            return Objects.requireNonNull(query.get());
        } catch (RuntimeException ex) {
            throw new CommonException(TRACE_TOPOLOGY_UNAVAILABLE);
        }
    }

    private TraceCallTopologyReadModel mapServiceGraph(String workspaceId, Long start, Long end,
            Collection<ObserveEntity> seedEntities, boolean scopeToSeedEntities, List<Map<String, Object>> rawRows,
            Function<Set<ObservedService>, Map<ObservedService, ObserveEntity>> resolve) {
        if (rawRows.isEmpty()) {
            return TraceCallTopologyReadModel.empty();
        }
        var serviceGraphRows = rawRows.stream().limit(TRACE_ROW_LIMIT)
                .map(row -> toTraceServiceGraphRow(workspaceId, row)).filter(Objects::nonNull).toList();
        Set<ObservedService> observedServices = serviceGraphRows.stream()
                .flatMap(row -> java.util.stream.Stream.of(row.source(), row.target()))
                .filter(service -> service.peerTechnology() == null)
                .collect(java.util.stream.Collectors.toCollection(LinkedHashSet::new));
        Map<ObservedService, ObserveEntity> entityByService = resolve.apply(observedServices);
        List<TraceCallTopologyEdgeInfo> edges = buildTraceCallEdgesFromServiceGraphRows(
                serviceGraphRows, entityByService, seedEntities, start, end, scopeToSeedEntities);
        Map<Long, ObserveEntity> entityById = new LinkedHashMap<>();
        for (TraceCallTopologyEdgeInfo edge : edges) {
            ObserveEntity source = entityByService.get(edge.sourceService());
            ObserveEntity target = entityByService.get(edge.targetService());
            if (source != null) {
                entityById.putIfAbsent(source.getId(), source);
            }
            if (target != null) {
                entityById.putIfAbsent(target.getId(), target);
            }
        }
        return new TraceCallTopologyReadModel(entityById, edges, rawRows.size() > TRACE_ROW_LIMIT);
    }

    private QueryResult<List<Map<String, Object>>> queryRecentTraceRows(String workspaceId,
                                                                        Long start,
                                                                        Long end,
                                                                        String environment,
                                                                        Boolean hideInternal) {
        Duration timeout = serviceGraphQueryTimeout.compareTo(RECENT_TRACE_QUERY_TIMEOUT) < 0
                ? serviceGraphQueryTimeout : RECENT_TRACE_QUERY_TIMEOUT;
        return queryWithTimeout(() -> safeList(traceQueryRepository.queryRecentTraceRows(
                TRACE_ROW_LIMIT + 1, start, end, null, null, environment,
                workspaceId, Map.of(), hideInternal)), timeout, false);
    }

    private <T> QueryResult<List<T>> queryWithTimeout(Callable<List<T>> query, Duration timeout, boolean overview) {
        var route = TelemetrySourceContext.capture();
        FutureTask<List<T>> future = new FutureTask<>(() -> TelemetrySourceContext.call(route, query));
        try {
            Thread.ofVirtual().name("trace-topology-query").start(future);
            return new QueryResult<>(
                    future.get(timeout.toNanos(), TimeUnit.NANOSECONDS), true);
        } catch (InterruptedException ex) {
            future.cancel(true);
            Thread.currentThread().interrupt();
            return new QueryResult<>(List.of(), false);
        } catch (TimeoutException ex) {
            future.cancel(true);
            return new QueryResult<>(List.of(), false);
        } catch (ExecutionException ex) {
            if (overview && ex.getCause() instanceof TelemetryStorageUnavailableException) {
                throw new CommonException(TRACE_TOPOLOGY_UNAVAILABLE);
            }
            return new QueryResult<>(List.of(), false);
        } catch (RuntimeException ex) {
            return new QueryResult<>(List.of(), false);
        }
    }

    private Set<String> seedServiceNames(String workspaceId, Collection<ObserveEntity> seedEntities) {
        Set<String> serviceNames = new LinkedHashSet<>();
        for (ObserveEntity entity : safeList(seedEntities)) {
            if (entity == null) {
                continue;
            }
            addServiceName(serviceNames, entity.getName());
            for (EntityIdentity identity : safeList(findIdentities(workspaceId, entity.getId()))) {
                if (SERVICE_NAME_KEY.equals(identity.getIdentityKey())) {
                    addServiceName(serviceNames, identity.getIdentityValue());
                    addServiceName(serviceNames, identity.getNormalizedValue());
                }
            }
        }
        return serviceNames;
    }

    private void addServiceName(Set<String> serviceNames, String serviceName) {
        if (StringUtils.hasText(serviceName)) {
            serviceNames.add(serviceName.trim());
        }
    }

    private Map<ObservedService, ObserveEntity> resolveEntityByService(String workspaceId,
                                                              Collection<ObserveEntity> seedEntities,
                                                              Set<ObservedService> observations,
                                                              String environment) {
        if (seedEntities.isEmpty()) {
            return registry.resolve(workspaceId, observations);
        }
        Set<String> observedServices = observations.stream().map(service -> normalize(service.name()))
                .collect(java.util.stream.Collectors.toSet());
        Map<ObservedService, ObserveEntity> entityByService = new LinkedHashMap<>();
        for (ObserveEntity entity : seedEntities) {
            if (entity == null || entity.getId() == null || !matchesEnvironment(entity, environment)) {
                continue;
            }
            addEntityServiceAliases(entityByService, entity, findIdentities(workspaceId, entity.getId()));
            addServiceAlias(entityByService, entity, entity.getName());
        }
        if (observedServices.isEmpty()) {
            return entityByService;
        }
        // Identity records preserve punctuation; older human-label aliases use the folded spelling.
        Set<String> identityValues = new LinkedHashSet<>(observedServices);
        observations.forEach(service -> identityValues.add(service.name().trim().toLowerCase(Locale.ROOT)));
        List<EntityIdentity> matchingIdentities = safeList(entityIdentityQueryService.findMatchingIdentities(
                workspaceId, SERVICE_IDENTITY_KEYS, identityValues));
        Set<Long> matchingEntityIds = matchingIdentities.stream()
                .map(EntityIdentity::getEntityId)
                .filter(Objects::nonNull)
                .collect(java.util.stream.Collectors.toCollection(LinkedHashSet::new));
        Map<Long, ObserveEntity> accessibleEntityById = new LinkedHashMap<>();
        List<ObserveEntity> rawAccessibleEntities =
                entityWorkspaceAccessService.findAccessibleEntitiesByIds(matchingEntityIds, workspaceId);
        List<ObserveEntity> accessibleEntities = safeList(rawAccessibleEntities);
        accessibleEntities.stream()
                .filter(entity -> entity.getId() != null)
                .filter(entity -> matchesEnvironment(entity, environment))
                .forEach(entity -> accessibleEntityById.put(entity.getId(), entity));
        for (EntityIdentity identity : matchingIdentities) {
            ObserveEntity entity = accessibleEntityById.get(identity.getEntityId());
            if (entity == null) {
                continue;
            }
            addServiceAlias(entityByService, entity, identity.getIdentityValue());
        }
        addAccessibleEntityNameFallbacks(
                workspaceId, entityByService, observedServices, environment);
        var resolved = resolveObservedAliases(observations, entityByService);
        var catalog = registry.matches(workspaceId, observations.stream().map(ObservedService::name).distinct().toList());
        for (var observation : observations) {
            var candidates = catalog.get(observation.assignmentKey());
            if (candidates != null) {
                if (candidates.size() == 1) {
                    resolved.put(observation, candidates.getFirst());
                } else {
                    resolved.remove(observation);
                }
            }
        }
        return resolved;
    }

    private void addAccessibleEntityNameFallbacks(String workspaceId,
                                                  Map<ObservedService, ObserveEntity> entityByService,
                                                  Set<String> observedServices,
                                                  String environment) {
        safeList(entityWorkspaceAccessService.findServiceNameCandidates(workspaceId, observedServices)).stream()
                .filter(entity -> entity != null && entity.getId() != null && matchesEnvironment(entity, environment))
                .filter(entity -> observedServices.contains(normalize(entity.getName())))
                .forEach(entity -> addServiceAlias(entityByService, entity, entity.getName()));
    }

    private void addEntityServiceAliases(Map<ObservedService, ObserveEntity> entityByService,
                                         ObserveEntity entity,
                                         Collection<EntityIdentity> identities) {
        for (EntityIdentity identity : safeList(identities)) {
            if (SERVICE_NAME_KEY.equals(identity.getIdentityKey())) {
                addServiceAlias(entityByService, entity, identity.getIdentityValue());
            }
        }
    }

    private List<EntityIdentity> findIdentities(String workspaceId, Long entityId) {
        if (entityId == null) {
            return Collections.emptyList();
        }
        return safeList(entityIdentityQueryService.findIdentities(workspaceId, entityId));
    }

    private List<TraceCallTopologyEdgeInfo> buildTraceCallEdgesFromSpans(List<TraceSpanRow> spans,
                                                                         Map<ObservedService, ObserveEntity> entityByService,
                                                                         Collection<ObserveEntity> seedEntities,
                                                                         Long start,
                                                                         Long end,
                                                                         boolean scopeToSeedEntities) {
        Map<String, TraceSpanRow> spanByTraceAndSpan = new LinkedHashMap<>();
        for (TraceSpanRow span : spans) {
            spanByTraceAndSpan.put(spanKey(span.traceId(), span.spanId()), span);
        }
        Set<Long> seedEntityIds = seedEntities.stream()
                .filter(Objects::nonNull)
                .map(ObserveEntity::getId)
                .filter(Objects::nonNull)
                .collect(java.util.stream.Collectors.toCollection(LinkedHashSet::new));
        Map<String, TraceCallEdgeAccumulator> edgeByKey = new LinkedHashMap<>();
        for (TraceSpanRow span : spanByTraceAndSpan.values()) {
            if (!span.receiver() || !StringUtils.hasText(span.parentSpanId())) {
                continue;
            }
            TraceSpanRow parent = spanByTraceAndSpan.get(spanKey(span.traceId(), span.parentSpanId()));
            if (parent == null || parent.service().equals(span.service())) {
                continue;
            }
            Long source = resolvedId(entityByService, parent.service());
            Long target = resolvedId(entityByService, span.service());
            if ((source != null && source.equals(target))
                    || (scopeToSeedEntities && !seedEntityIds.contains(source) && !seedEntityIds.contains(target))) {
                continue;
            }
            String edgeKey = parent.service().edgeIdTo(span.service());
            edgeByKey.computeIfAbsent(edgeKey, key -> new TraceCallEdgeAccumulator(
                    source, target, parent.service(), span.service()))
                    .add(span, parent);
        }
        return edgeByKey.values().stream()
                .map(accumulator -> accumulator.toEdge(start, end))
                .toList();
    }

    private List<TraceCallTopologyEdgeInfo> buildTraceCallEdgesFromServiceGraphRows(
            List<TraceServiceGraphRow> rows,
            Map<ObservedService, ObserveEntity> entityByService,
            Collection<ObserveEntity> seedEntities,
            Long start,
            Long end,
            boolean scopeToSeedEntities) {
        Set<Long> seedEntityIds = seedEntities.stream()
                .filter(Objects::nonNull)
                .map(ObserveEntity::getId)
                .filter(Objects::nonNull)
                .collect(java.util.stream.Collectors.toCollection(LinkedHashSet::new));
        List<TraceCallTopologyEdgeInfo> edges = new ArrayList<>();
        for (TraceServiceGraphRow row : rows) {
            Long source = resolvedId(entityByService, row.source());
            Long target = resolvedId(entityByService, row.target());
            if ((source != null && source.equals(target))
                    || (scopeToSeedEntities && !seedEntityIds.contains(source) && !seedEntityIds.contains(target))) {
                continue;
            }
            edges.add(toServiceGraphEdge(row, source, target, start, end));
        }
        return edges;
    }

    private TraceCallTopologyEdgeInfo toServiceGraphEdge(TraceServiceGraphRow row,
                                                         Long sourceEntityId,
                                                         Long targetEntityId,
                                                         Long start,
                                                         Long end) {
        long requestCount = Math.max(0L, defaultLong(row.requestCount(), 0L));
        long errorCount = Math.max(0L, defaultLong(row.errorCount(), 0L));
        Double errorRate = requestCount == 0L ? null : (double) errorCount / requestCount;
        String status = errorCount > 0L ? "error" : normalizeTraceStatus(row.status());
        TraceCallTopologyEdgeInfo.RedMetrics redMetrics = new TraceCallTopologyEdgeInfo.RedMetrics(
                requestRatePerSecond(requestCount, start, end),
                requestCount,
                errorRate,
                errorCount,
                row.latencyP95Ms(),
                row.latencyAvgMs(), row.measurements());
        String traceId = row.traceId();
        return new TraceCallTopologyEdgeInfo(
                row.source().edgeIdTo(row.target()),
                sourceEntityId,
                targetEntityId,
                traceId,
                row.sampleSpanId(),
                row.spanName(),
                row.firstSeen(),
                row.lastSeen(),
                status,
                scoreForStatus(status),
                redMetrics, row.source(), row.target(), row.sampleNanos() == null ? null : row.sampleNanos() / 1_000_000L);
    }

    private TraceSpanRow toTraceSpanRow(String workspaceId, Map<String, Object> row) {
        if (CollectionUtils.isEmpty(row)) {
            return null;
        }
        Map<String, Object> resourceAttributes = parseObjectMap(row.get("resource_attributes"));
        String traceId = readText(row, "trace_id");
        String spanId = readText(row, "span_id");
        String serviceName = defaultText(readText(row, "service_name"),
                readObjectText(resourceAttributes, SERVICE_NAME_KEY));
        if (!StringUtils.hasText(traceId) || !StringUtils.hasText(spanId) || !StringUtils.hasText(serviceName)) {
            return null;
        }
        return new TraceSpanRow(
                traceId,
                spanId,
                readText(row, "parent_span_id"),
                readText(row, "span_kind"),
                defaultText(readText(row, "span_name"), readText(row, "name")),
                new ObservedService(workspaceId, readObjectText(resourceAttributes, "deployment.environment.name"),
                        readObjectText(resourceAttributes, "service.namespace"), serviceName),
                normalizeTraceStatus(readText(row, "span_status_code")),
                readDurationMs(row),
                readText(row, "timestamp")
        );
    }

    private TraceServiceGraphRow toTraceServiceGraphRow(String workspaceId, Map<String, Object> row) {
        if (CollectionUtils.isEmpty(row)) {
            return null;
        }
        String sourceService = readText(row, "source_service_name");
        String targetService = readText(row, "target_service_name");
        ObservedService source = new ObservedService(workspaceId, readText(row, "source_environment"),
                readText(row, "source_namespace"), sourceService);
        ObservedService target = new ObservedService(workspaceId, readText(row, "target_environment"),
                readText(row, "target_namespace"), targetService, readText(row, "peer_technology"), readText(row, "peer_basis"));
        if (!StringUtils.hasText(sourceService) || !StringUtils.hasText(targetService) || source.equals(target)) {
            return null;
        }
        Long requestCount = readLong(row, "request_count");
        Long errorCount = readLong(row, "error_count");
        if (requestCount == null || requestCount <= 0L) {
            return null;
        }
        return new TraceServiceGraphRow(
                source,
                target,
                requestCount,
                defaultLong(errorCount, 0L),
                readNumber(row, "latency_p95_ms"),
                readNumber(row, "latency_avg_ms"),
                ServiceCallMeasurements.fromRow(row),
                readLong(row, "sample_time_ns"),
                defaultText(readText(row, "sample_trace_id"), readText(row, "trace_id")),
                defaultText(readText(row, "sample_span_id"), readText(row, "span_id")),
                defaultText(readText(row, "sample_span_name"), readText(row, "span_name")),
                observationTime(row, "first_seen"),
                observationTime(row, "last_seen"),
                defaultText(readText(row, "sample_status_code"), readText(row, "span_status_code")));
    }

    private String observationTime(Map<String, Object> row, String field) {
        Long nanos = readLong(row, field + "_ns");
        return nanos == null ? readText(row, field) : Instant.ofEpochSecond(0L, nanos).toString();
    }

    private Double readDurationMs(Map<String, Object> row) {
        Double durationMs = firstNumber(row, List.of("duration_ms", "duration_millis", "latency_ms"));
        if (durationMs != null) {
            return durationMs;
        }
        Double durationNanos = firstNumber(row, List.of("duration_nano", "duration_nanos", "duration_ns"));
        return durationNanos == null ? null : durationNanos / 1_000_000D;
    }

    private Double firstNumber(Map<String, Object> row, List<String> keys) {
        for (String key : keys) {
            Double value = readNumber(row, key);
            if (value != null) {
                return value;
            }
        }
        return null;
    }

    private Double readNumber(Map<String, Object> row, String key) {
        if (row == null || !row.containsKey(key)) {
            return null;
        }
        Object value = row.get(key);
        if (value instanceof Number number) {
            return number.doubleValue();
        }
        try {
            String text = Objects.toString(value, "").trim();
            return StringUtils.hasText(text) ? Double.parseDouble(text) : null;
        } catch (NumberFormatException ex) {
            return null;
        }
    }

    private Long readLong(Map<String, Object> row, String key) {
        Object value = row.get(key);
        if (value instanceof Number number) {
            return number.longValue();
        }
        try {
            return new java.math.BigDecimal(Objects.toString(value, "").trim()).longValueExact();
        } catch (NumberFormatException | ArithmeticException ex) {
            return null;
        }
    }

    private Map<String, Object> parseObjectMap(Object rawValue) {
        if (rawValue == null) {
            return Collections.emptyMap();
        }
        if (rawValue instanceof Map<?, ?> rawMap) {
            Map<String, Object> result = new LinkedHashMap<>();
            rawMap.forEach((key, value) -> result.put(Objects.toString(key, ""), value));
            return result;
        }
        try {
            String rawText = Objects.toString(rawValue, "").trim();
            if (!StringUtils.hasText(rawText)) {
                return Collections.emptyMap();
            }
            return JSON_MAPPER.readValue(rawText, new TypeReference<>() {
            });
        } catch (Exception ex) {
            return Collections.emptyMap();
        }
    }

    private void addServiceAlias(Map<ObservedService, ObserveEntity> entityByService,
                                 ObserveEntity entity,
                                 String serviceName) {
        String normalized = serviceName == null ? null : serviceName.trim();
        if (!StringUtils.hasText(normalized) || !"service".equalsIgnoreCase(entity.getType())) {
            return;
        }
        ObservedService key = new ObservedService(null, entity.getEnvironment(), entity.getNamespace(), normalized);
        if (!entityByService.containsKey(key)) {
            entityByService.put(key, entity);
        } else if (!Objects.equals(entityByService.get(key), entity)) {
            entityByService.put(key, null);
        }
    }

    private Map<ObservedService, ObserveEntity> resolveObservedAliases(Set<ObservedService> observations,
                                                                       Map<ObservedService, ObserveEntity> exact) {
        Map<ObservedService, ObserveEntity> normalized = new LinkedHashMap<>();
        exact.forEach((key, entity) -> {
            var group = normalizedKey(key);
            if (!normalized.containsKey(group) || Objects.equals(normalized.get(group), entity)) {
                normalized.put(group, entity);
            } else {
                normalized.put(group, null);
            }
        });
        var counts = observations.stream().collect(java.util.stream.Collectors.groupingBy(
                this::normalizedKey, java.util.stream.Collectors.counting()));
        Map<ObservedService, ObserveEntity> resolved = new LinkedHashMap<>();
        for (var service : observations) {
            var key = new ObservedService(null, service.environment(), service.namespace(), service.name());
            var group = normalizedKey(service);
            if (exact.containsKey(key)) {
                resolved.put(service, exact.get(key));
            } else if (counts.get(group) == 1L) {
                resolved.put(service, normalized.get(group));
            }
        }
        return resolved;
    }

    private ObservedService normalizedKey(ObservedService service) {
        return new ObservedService(null, service.environment(), service.namespace(), normalize(service.name()));
    }

    private Long resolvedId(Map<ObservedService, ObserveEntity> entities, ObservedService service) {
        ObserveEntity match = entities.get(service);
        return match == null ? null : match.getId();
    }

    private boolean matchesEnvironment(ObserveEntity entity, String environment) {
        if (!StringUtils.hasText(environment) || "all".equalsIgnoreCase(environment.trim())) {
            return true;
        }
        return entity != null && environment.trim().equalsIgnoreCase(entity.getEnvironment());
    }

    private String spanKey(String traceId, String spanId) {
        return traceId + ":" + spanId;
    }

    private String normalize(String value) {
        if (!StringUtils.hasText(value)) {
            return null;
        }
        String normalized = value.trim()
                .toLowerCase(Locale.ROOT)
                .replaceAll("[\\s._-]+", " ")
                .trim();
        return StringUtils.hasText(normalized) ? normalized : null;
    }

    private String readText(Map<String, Object> row, String key) {
        if (row == null || !row.containsKey(key)) {
            return null;
        }
        String value = Objects.toString(row.get(key), "").trim();
        return StringUtils.hasText(value) ? value : null;
    }

    private String readObjectText(Map<String, Object> row, String key) {
        if (row == null || !row.containsKey(key)) {
            return null;
        }
        String value = Objects.toString(row.get(key), "").trim();
        return StringUtils.hasText(value) ? value : null;
    }

    private String defaultText(String primary, String fallback) {
        return StringUtils.hasText(primary) ? primary : fallback;
    }

    private String normalizeTraceStatus(String status) {
        String normalized = normalize(status);
        return normalized != null && normalized.contains("error") ? "error" : "active";
    }

    private Integer scoreForStatus(String status) {
        return "error".equals(status) ? 60 : 95;
    }

    private Double requestRatePerSecond(long requestCount, Long start, Long end) {
        if (requestCount <= 0L || start == null || end == null || end <= start) {
            return null;
        }
        double windowSeconds = Math.max(1D, (end - start) / 1000D);
        return requestCount / windowSeconds;
    }

    private Double percentile95(List<Double> values) {
        if (values.isEmpty()) {
            return null;
        }
        List<Double> sortedValues = values.stream().sorted().toList();
        int index = Math.max(0, (int) Math.ceil(sortedValues.size() * 0.95D) - 1);
        return sortedValues.get(Math.min(index, sortedValues.size() - 1));
    }

    private Double average(List<Double> values) {
        if (values.isEmpty()) {
            return null;
        }
        return values.stream().mapToDouble(Double::doubleValue).average().orElse(0D);
    }

    private Long defaultLong(Long value, Long fallback) {
        return value == null ? fallback : value;
    }

    private class TraceCallEdgeAccumulator {

        private final Long sourceEntityId;
        private final Long targetEntityId;
        private final List<Double> durationMs = new ArrayList<>();
        private long requestCount;
        private long errorCount;
        private String traceId;
        private String sampleSpanId;
        private String spanName;
        private String firstSeen;
        private String lastSeen;
        private String status;
        private Integer score;

        private final ObservedService sourceService;
        private final ObservedService targetService;

        private TraceCallEdgeAccumulator(Long sourceEntityId, Long targetEntityId,
                                         ObservedService sourceService, ObservedService targetService) {
            this.sourceService = sourceService;
            this.targetService = targetService;
            this.sourceEntityId = sourceEntityId;
            this.targetEntityId = targetEntityId;
        }

        private void add(TraceSpanRow span, TraceSpanRow parent) {
            TraceSpanRow sample = parent.sender() && "error".equals(parent.status()) && !"error".equals(span.status()) ? parent : span;
            requestCount++;
            if ("error".equals(sample.status())) {
                errorCount++;
            }
            if (span.durationMs() != null) {
                durationMs.add(span.durationMs());
            }
            if (span.timestamp() != null && (firstSeen == null || span.timestamp().compareTo(firstSeen) < 0)) {
                firstSeen = span.timestamp();
            }
            if (span.timestamp() != null && (lastSeen == null || span.timestamp().compareTo(lastSeen) > 0)) {
                lastSeen = span.timestamp();
            }
            if (traceId == null || ("error".equals(sample.status()) && !"error".equals(status))) {
                traceId = sample.traceId();
                sampleSpanId = sample.spanId();
                spanName = sample.spanName();
                status = sample.status();
                score = scoreForStatus(sample.status());
            }
        }

        private TraceCallTopologyEdgeInfo toEdge(Long start, Long end) {
            Long metricErrorCount = errorCount;
            Long metricRequestCount = requestCount;
            Double errorRate = metricRequestCount == 0L ? null : (double) metricErrorCount / metricRequestCount;
            TraceCallTopologyEdgeInfo.RedMetrics redMetrics = new TraceCallTopologyEdgeInfo.RedMetrics(
                    requestRatePerSecond(metricRequestCount, start, end),
                    metricRequestCount,
                    errorRate,
                    metricErrorCount,
                    percentile95(durationMs),
                    average(durationMs));
            return new TraceCallTopologyEdgeInfo(
                    sourceService.edgeIdTo(targetService),
                    sourceEntityId,
                    targetEntityId,
                    traceId,
                    sampleSpanId,
                    spanName,
                    firstSeen,
                    lastSeen,
                    status,
                    score,
                    redMetrics, sourceService, targetService);
        }
    }

    private <T> List<T> safeList(Collection<T> values) {
        if (values == null) {
            return Collections.emptyList();
        }
        if (values instanceof List<T> list) {
            return list;
        }
        return new ArrayList<>(values);
    }

    private record QueryResult<T>(T value, boolean succeeded) {
    }

    private record TraceSpanRow(String traceId,
                                String spanId,
                                String parentSpanId,
                                String kind,
                                String spanName,
                                ObservedService service,
                                String status,
                                Double durationMs,
                                String timestamp) {
        boolean sender() {
            return "CLIENT".equals(kind) || "SPAN_KIND_CLIENT".equals(kind) || "PRODUCER".equals(kind) || "SPAN_KIND_PRODUCER".equals(kind);
        }

        boolean receiver() {
            return "SERVER".equals(kind) || "SPAN_KIND_SERVER".equals(kind) || "CONSUMER".equals(kind) || "SPAN_KIND_CONSUMER".equals(kind);
        }
    }

    private record TraceServiceGraphRow(ObservedService source,
                                        ObservedService target,
                                        Long requestCount,
                                        Long errorCount,
                                        Double latencyP95Ms,
                                        Double latencyAvgMs,
                                        ServiceCallMeasurements measurements,
                                        Long sampleNanos,
                                        String traceId,
                                        String sampleSpanId,
                                        String spanName,
                                        String firstSeen,
                                        String lastSeen,
                                        String status) {
    }
}
