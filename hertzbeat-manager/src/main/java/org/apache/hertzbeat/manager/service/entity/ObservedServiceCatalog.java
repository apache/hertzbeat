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
import java.util.HashMap;
import java.util.List;
import lombok.RequiredArgsConstructor;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.manager.dao.ServiceMapBindingDao;
import org.apache.hertzbeat.manager.dao.StatusPageIncidentDao;
import org.apache.hertzbeat.manager.pojo.dto.EntityApmRedView;
import org.apache.hertzbeat.manager.pojo.dto.EntityDto;
import org.apache.hertzbeat.manager.pojo.dto.EntityServicePerformancePage;
import org.apache.hertzbeat.manager.pojo.dto.EntitySummaryInfo;
import org.apache.hertzbeat.manager.setup.installation.InstallationRecordRepository;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.observability.traces.service.RequestTimeBreakdown;
import org.apache.hertzbeat.warehouse.repository.GreptimeDependencyResources;
import org.apache.hertzbeat.warehouse.repository.GreptimeEndpointDependencies;
import org.apache.hertzbeat.warehouse.repository.GreptimeEndpointFlow;
import org.apache.hertzbeat.warehouse.repository.GreptimeDependencyTrends;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceDirectory;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Row;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Resolves telemetry observations to catalog records only on an exact resource match. */
@Service
@RequiredArgsConstructor
public class ObservedServiceCatalog {
    private static final int LIMIT = 500;
    private final EntityWorkspaceAccessService access;
    private final ObjectProvider<GreptimeServiceObservationRepository> observations;
    private final ObjectProvider<TraceQueryRepository> traces;
    private final ObservedServiceRegistry registry;
    private final EntityListReadModelService summaries;
    private final EntityMutationWorkflowService mutations;
    private final InstallationRecordRepository installation;
    private final ServiceMapBindingDao bindings;
    private final StatusPageIncidentDao incidents;

    /** Ambiguous automatic identities deliberately have no selected entity. */
    public record Entry(Row observation, Long entityId, boolean ambiguous) {
    }

    /** Stable ordering for an unchanged observation window. */
    public record Page(List<Entry> services, boolean hasMore) {
    }

    public Page list(long start, long end, String environment, int page, int size) {
        if (page < 0 || size < 1 || size > 100 || page > Integer.MAX_VALUE / size) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid service observation page");
        }
        var scope = scope(start, end, null, null, environment);
        var rows = read(scope, size + 1, page * size);
        var visible = rows.stream().limit(size).toList();
        var matches = registry.matches(scope.workspace(), visible.stream().map(Row::name).distinct().toList());
        var entries = visible.stream().map(row -> {
            var key = new ServiceAssignment.Key(scope.workspace(), row.namespace(), row.name());
            var candidates = matches.getOrDefault(key, List.of());
            return new Entry(row, candidates.size() == 1 ? candidates.getFirst().getId() : null, candidates.size() > 1);
        }).toList();
        return new Page(entries, rows.size() > size);
    }

    Scope serviceScope(long start, long end, String name, String namespace, String environment) {
        if (name == null || name.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Missing observed service");
        }
        return scope(start, end, name, namespace, environment);
    }

    private Scope scope(long start, long end, String name, String namespace, String environment) {
        return scope(start, end, null, environment, name, namespace, null);
    }

    Scope scope(long start, long end, String search, String environment, String name, String namespace,
                String serviceSelection) {
        try {
            return new Scope(access.currentRequestWorkspaceId(), start, end, text(search), text(environment),
                    text(name), text(namespace), selection(serviceSelection));
        } catch (IllegalArgumentException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid service observation scope", ex);
        }
    }

    private String text(String value) {
        if (value != null && (value.length() > 128 || value.chars().anyMatch(Character::isISOControl))) {
            throw new IllegalArgumentException("Invalid service identity");
        }
        return value == null || value.isEmpty() ? null : value;
    }

    List<Row> read(Scope scope, int limit, int offset) {
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            return repository.find(scope, limit, offset);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service observations unavailable", ex);
        }
    }

    void lockRegistration() {
        if (installation.lockInstallation() == null) {
            throw new IllegalStateException("Installation not ready");
        }
    }

    long register(ObservedService key) {
        var matches = registry.matches(key.workspace(), List.of(key.name()));
        var existing = matches.getOrDefault(key.assignmentKey(), List.of());
        if (existing.isEmpty() && matches.containsKey(key.assignmentKey())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Service was detached from the catalog");
        }
        if (existing.size() > 1) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Ambiguous registered service identity");
        }
        return existing.isEmpty() ? create(key) : existing.getFirst().getId();
    }

    private long create(ObservedService key) {
        String suffix = key.assignmentKey().id().substring(0, 24);
        EntityDto dto = new EntityDto();
        dto.setEntity(ObserveEntity.builder().name("otel-" + suffix).displayName(key.name()).type("service")
                .namespace(key.namespace()).source("otel_resource").workspaceId(key.workspace()).build());
        List<EntityIdentity> aliases = new ArrayList<>();
        alias(aliases, "service.name", key.name());
        alias(aliases, "service.namespace", key.namespace());
        dto.setIdentities(aliases);
        return mutations.addEntity(dto);
    }

    private void alias(List<EntityIdentity> aliases, String key, String value) {
        if (value != null) {
            aliases.add(EntityIdentity.builder().identityType("manual").identityKey(key).identityValue(value).build());
        }
    }

    private Scope.Selection selection(String value) {
        String normalized = text(value);
        if (normalized == null) {
            return Scope.Selection.DEPLOYMENT;
        }
        return switch (normalized) {
            case "logical" -> Scope.Selection.LOGICAL;
            case "deployment" -> Scope.Selection.DEPLOYMENT;
            default -> throw new IllegalArgumentException("Invalid service selection");
        };
    }

    List<Row> read(Scope scope, int limit) {
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            return repository.find(scope, limit);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service observations unavailable", ex);
        }
    }

    public EntityServicePerformancePage list(long start, long end, String search, String environment, String name,
                                             String namespace, String sort, String order, int page, int size, String signal) {
        return list(start, end, search, environment, name, namespace, sort, order, page, size, signal, null);
    }

    public EntityServicePerformancePage list(long start, long end, String search, String environment, String name,
            String namespace, String sort, String order, int page, int size, String signal, String groupBy) {
        return list(start, end, search, environment, name, namespace, sort, order, page, size, signal, groupBy, null);
    }

    public EntityServicePerformancePage list(long start, long end, String search, String environment, String name,
            String namespace, String sort, String order, int page, int size, String signal, String groupBy,
            String serviceSelection) {
        Scope scope = scope(start, end, search, environment, name, namespace, serviceSelection);
        GreptimeServiceDirectory.Query query;
        try {
            query = new GreptimeServiceDirectory.Query(sort, order, groupBy, signal, page, size);
        } catch (IllegalArgumentException ex) {
            throw new ObservabilityQueryRequestException();
        }
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        GreptimeServiceDirectory.Page ranked;
        try {
            ranked = repository.directory(scope, query);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service observations unavailable", ex);
        }
        // Preserve the existing response for older clients when the selection fits their candidate limit.
        Integer legacyLimit = ranked.counts().get("all") <= LIMIT ? LIMIT : null;
        return new EntityServicePerformancePage("ready", legacyLimit, ranked.total(), page, size,
                sort, order, new EntityApmRedView.Window(start, end), "observed_server_spans", "greptime_native_otlp", 0,
                present(scope, ranked.rows()), ranked.counts());
    }

    /** Trace-observed identities and coverage for the selected workspace and time range. */
    public record MapProfiles(List<EntityServicePerformancePage.Row> services, boolean partial) {
    }

    public MapProfiles mapProfiles(long start, long end, String environment, boolean hideInternal) {
        return readMapProfiles(scope(start, end, null, environment, null, null), hideInternal, List.of());
    }

    public MapProfiles exactMapProfiles(long start, long end, List<GreptimeDependencyTrends.Endpoint> services, boolean hideInternal) {
        if (services == null || services.isEmpty() || services.size() > 100
                || services.stream().anyMatch(s -> s == null || !s.valid())) {
            throw new ObservabilityQueryRequestException();
        }
        return readMapProfiles(scope(start, end, null, null, null, null), hideInternal, services);
    }

    private MapProfiles readMapProfiles(Scope scope, boolean hideInternal, List<GreptimeDependencyTrends.Endpoint> services) {
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        List<Row> traced;
        try {
            traced = services.isEmpty() ? repository.findTraced(scope, LIMIT + 1, hideInternal)
                    : repository.findExactTraced(scope, services, hideInternal);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service observations unavailable", ex);
        }
        return new MapProfiles(present(scope, traced.stream().limit(LIMIT).toList()), traced.size() > LIMIT);
    }

    public List<GreptimeServiceObservationRepository.Bucket> trend(long start, long end, String name, String namespace,
            String environment, String targetName, String targetNamespace, String targetEnvironment,
            String peerTechnology, String peerBasis, boolean hideInternal) {
        var scope = scope(start, end, null, environment, name, namespace);
        if (scope.exactName() == null || (peerTechnology == null) != (peerBasis == null)) {
            throw new ObservabilityQueryRequestException();
        }
        var peer = text(targetName);
        var ns = text(targetNamespace);
        var env = text(targetEnvironment);
        if (peer == null && (ns != null || env != null)) {
            throw new ObservabilityQueryRequestException();
        }
        if (peerTechnology != null && env != null && !env.equals(scope.environment())) {
            throw new ObservabilityQueryRequestException();
        }
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            return peerTechnology == null ? repository.trend(scope, peer, ns, env)
                    : repository.peerTrend(scope, peer, ns, peerTechnology, peerBasis, hideInternal);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service trends unavailable", ex);
        }
    }

    public List<GreptimeDependencyTrends.Bucket> dependencyTrends(long start, long end, boolean hideInternal,
                                                                  List<GreptimeDependencyTrends.Call> calls) {
        var scope = scope(start, end, null, null, null, null);
        if (!GreptimeDependencyTrends.valid(calls)) {
            throw new ObservabilityQueryRequestException();
        }
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            return repository.dependencyTrends(scope, hideInternal, calls);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Dependency trends unavailable", ex);
        }
    }

    public GreptimeDependencyResources.Page dependencyResources(long start, long end, GreptimeDependencyTrends.Call call,
            boolean hideInternal, GreptimeDependencyResources.Sort sort, int page, String groupBy, String search) {
        var scope = scope(start, end, null, null, null, null);
        if (call == null || !GreptimeDependencyTrends.valid(List.of(call)) || sort == null || page < 0
                || groupBy != null && !Set.of("operation", "resource").contains(groupBy)) {
            throw new ObservabilityQueryRequestException();
        }
        var options = new GreptimeDependencyResources.Options(sort, page, "operation".equals(groupBy), text(search));
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            return repository.resources(scope, call, hideInternal, options);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Dependency resources unavailable", ex);
        }
    }

    public GreptimeDependencyResources.Page operations(long start, long end, String name, String namespace,
                                                        String environment, int page, GreptimeDependencyResources.Population population) {
        var scope = serviceScope(start, end, name, namespace, environment);
        if (page < 0) {
            throw new ObservabilityQueryRequestException();
        }
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            return repository.operations(scope, page, population);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service operations unavailable", ex);
        }
    }

    public GreptimeDependencyResources.LatencyDistribution endpointLatency(long start, long end, String name, String namespace,
            String environment, String traceId, String spanId, String endpointResource) {
        var scope = serviceScope(start, end, name, namespace, environment);
        validateChartEndpoint(traceId, spanId, endpointResource);
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            return repository.endpointLatency(scope, traceId, spanId, endpointResource);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Endpoint latency unavailable", ex);
        }
    }

    public GreptimeDependencyResources.RequestPage endpointRequests(long start, long end, String name, String namespace,
                                                                   String environment, String traceId, String spanId,
                                                                   int page, boolean errorsOnly) {
        var scope = serviceScope(start, end, name, namespace, environment);
        validateEndpointSample(traceId, spanId);
        if (page < 0) {
            throw new ObservabilityQueryRequestException();
        }
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            return repository.endpointRequests(scope, traceId, spanId, page, errorsOnly);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Endpoint requests unavailable", ex);
        }
    }

    public GreptimeEndpointFlow endpointFlow(long start, long end, String name, String namespace,
                                             String environment, String traceId, String spanId) {
        var scope = serviceScope(start, end, name, namespace, environment);
        validateEndpointSample(traceId, spanId);
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            return repository.endpointFlow(scope, traceId, spanId);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Endpoint flow unavailable", ex);
        }
    }

    public GreptimeEndpointDependencies.Page endpointDependencies(long start, long end, String name, String namespace,
            String environment, String traceId, String spanId, String direction, int page) {
        var scope = serviceScope(start, end, name, namespace, environment);
        validateEndpointSample(traceId, spanId);
        if (page < 0) {
            throw new ObservabilityQueryRequestException();
        }
        GreptimeEndpointDependencies.Direction parsedDirection;
        try {
            parsedDirection = GreptimeEndpointDependencies.Direction.valueOf(direction);
        } catch (IllegalArgumentException ex) {
            throw new ObservabilityQueryRequestException();
        }
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            return repository.endpointDependencies(scope, traceId, spanId, parsedDirection, page);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Endpoint dependencies unavailable", ex);
        }
    }

    public RequestTimeBreakdown requestTime(long start, long end, String name, String namespace, String environment,
                                            String traceId, String spanId, String endpointResource) {
        var scope = serviceScope(start, end, name, namespace, environment);
        if (traceId != null || spanId != null || endpointResource != null) {
            validateChartEndpoint(traceId, spanId, endpointResource);
        }
        var services = observations.getIfAvailable();
        var traceRepository = traces.getIfAvailable();
        if (services == null || traceRepository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            var samples = services.requestSamples(scope, traceId, spanId, endpointResource);
            return RequestTimeBreakdown.read(samples, traceRepository, scope.workspace(), start);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Request time breakdown unavailable", ex);
        }
    }

    private static void validateChartEndpoint(String traceId, String spanId, String resource) {
        if (resource == null) {
            validateEndpointSample(traceId, spanId);
        } else if (traceId != null || spanId != null || resource.length() > 4096 || resource.chars().anyMatch(Character::isISOControl)) {
            throw new ObservabilityQueryRequestException();
        }
    }

    private static void validateEndpointSample(String traceId, String spanId) {
        if (traceId == null || !traceId.matches("[0-9a-f]{32}") || spanId == null || !spanId.matches("[0-9a-f]{16}")) {
            throw new ObservabilityQueryRequestException();
        }
    }

    private EntityServicePerformancePage.Profile profile(EntitySummaryInfo entity, Row row, Integer incidentSeverity, long end) {
        var status = entity == null ? null : entity.getStatus();
        boolean proven = status != null && (status.getActiveAlertCount() > 0 || status.getMonitorTotal() > 0);
        String source = !proven ? null : status.getActiveAlertCount() > 0 ? "alert" : "monitor";
        Long at = proven && status.getEvaluatedAt() != null
                ? status.getEvaluatedAt().atZone(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli() : null;
        String monitored = proven ? status.getStatus() : null;
        String health = proven ? monitored : "unknown";
        String incident = incidentSeverity == null ? null : incidentSeverity > 0 ? "ongoing" : "resolved";
        if (incidentSeverity != null && incidentSeverity >= 2 && (incidentSeverity == 3 || !"critical".equals(health))) {
            health = incidentSeverity == 3 ? "critical" : "degraded";
            source = "incident";
            at = end;
        }
        return new EntityServicePerformancePage.Profile(row.technology(), row.team(), row.application(),
                health, source, at, row.lastDeploymentAt(), incident, row.lastTraceAt(), monitored, entity == null ? null : entity.getEntity().getOwner());
    }

    private List<EntityServicePerformancePage.Row> present(Scope scope, List<Row> selected) {
        var matches = registry.matches(scope.workspace(), selected.stream().map(Row::name).distinct().toList());
        var registered = matches.values().stream().filter(group -> group.size() == 1).map(List::getFirst).distinct().toList();
        var metadata = registered.isEmpty() ? Map.<Long, EntitySummaryInfo>of() : summaries.summarizeEntities(registered, scope.workspace())
                .stream().collect(Collectors.toMap(item -> item.getEntity().getId(), Function.identity()));
        var states = incidentStates(scope, selected);
        return selected.stream().map(row -> {
            var key = key(scope.workspace(), row);
            var group = matches.getOrDefault(key.assignmentKey(), List.of());
            var entity = group.size() == 1 ? metadata.get(group.getFirst().getId()) : null;
            var identity = new EntityApmRedView.Identity(scope.workspace(), entity == null ? null : entity.getEntity().getId().toString(),
                    "service", row.name(), row.namespace(), row.environment());
            var red = row.requests() == 0 ? null : new EntityApmRedView.RedSummary(row.requests(), row.errors(),
                    row.requests() * 1000.0 / (scope.end() - scope.start()), (double) row.errors() / row.requests(), row.averageMs(), row.p95Ms());
            return new EntityServicePerformancePage.Row(entity, identity, red == null ? "empty" : "ready", red, row.signals(),
                    key.nodeId(), profile(entity, row, states.get(key.nodeId()), scope.end()),
                    group.size() > 1, group.isEmpty() && matches.containsKey(key.assignmentKey()));
        }).toList();
    }

    private Map<String, Integer> incidentStates(Scope scope, List<Row> selected) {
        if (selected.isEmpty()) {
            return Map.of();
        }
        var keys = selected.stream().map(row -> key(scope.workspace(), row).nodeId()).toList();
        var linked = bindings.findAllById(keys).stream().filter(binding -> binding.getComponentId() != null).toList();
        if (linked.isEmpty()) {
            return Map.of();
        }
        var components = linked.stream().map(ServiceMapBinding::getComponentId).collect(Collectors.toSet());
        var byComponent = incidents.overlappingComponents(components, scope.start(), scope.end(), StatusPageIncidentDao.asOf(scope.end())).stream()
                .collect(Collectors.toMap(StatusPageIncidentDao.ComponentOverlap::getComponent, StatusPageIncidentDao.ComponentOverlap::getSeverity));
        Map<String, Integer> states = new HashMap<>();
        linked.forEach(binding -> states.put(binding.getServiceKey(), byComponent.get(binding.getComponentId())));
        return states;
    }

    ObserveEntity registered(Scope scope) {
        var key = new ObservedService(scope.workspace(), scope.environment(), scope.exactNamespace(), scope.exactName());
        var matches = registry.matches(scope.workspace(), List.of(key.name())).getOrDefault(key.assignmentKey(), List.of());
        return matches.size() == 1 ? matches.getFirst() : null;
    }

    private ObservedService key(String workspace, Row row) {
        return new ObservedService(workspace, row.environment(), row.namespace(), row.name());
    }

    Scope scope(long start, long end, String search, String environment, String name, String namespace) {
        return scope(start, end, search, environment, name, namespace, null);
    }
}
