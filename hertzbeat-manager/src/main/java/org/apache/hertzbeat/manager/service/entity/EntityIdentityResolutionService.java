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
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.EntityMonitorBind;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.model.EntityCanonicalIdentityRegistry;
import org.apache.hertzbeat.manager.pojo.dto.EntityMonitorBindingCandidate;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

/**
 * Resolves entity identity matches and monitor binding candidates.
 */
@Service
public class EntityIdentityResolutionService {

    private static final String RECOMMEND_DIRECT = "direct";
    private static final String RECOMMEND_SUGGESTED = "suggested";
    private static final String RECOMMEND_ALREADY_BOUND = "already_bound";

    private static final Set<String> HOST_LIKE_APPS = Set.of(
            "linux", "windows", "macos", "darwin", "centos", "debian", "ubuntu", "almalinux",
            "redhat", "rockylinux", "opensuse", "euleros", "coreos", "freebsd"
    );
    private static final Set<String> SERVICE_LIKE_APPS = Set.of(
            "springboot2", "springboot3", "jvm", "jetty", "tomcat", "nginx", "hertzbeat", "api",
            "api_code", "fullsite", "website", "prometheus", "registry"
    );
    private static final Set<String> DATABASE_LIKE_APPS = Set.of(
            "mysql", "postgresql", "postgres", "oracle", "sqlserver", "mongodb", "opengauss",
            "tidb", "db2", "dm", "clickhouse", "elasticsearch"
    );
    private static final Set<String> MIDDLEWARE_LIKE_APPS = Set.of(
            "redis", "kafka", "rabbitmq", "rocketmq", "zookeeper", "consul", "nacos",
            "etcd", "memcached", "emq", "activemq"
    );
    private static final Set<String> QUEUE_LIKE_APPS = Set.of(
            "kafka", "rabbitmq", "rocketmq", "emq", "activemq"
    );
    private static final Set<String> ENDPOINT_LIKE_APPS = Set.of(
            "api", "api_code", "dns", "website", "fullsite", "port", "udp_port", "ping", "ssl_cert",
            "websocket"
    );
    private static final Set<String> SYNTHETIC_IDENTITY_KEYS = Set.of(
            "monitor.instance", "monitor.name", "monitor.app", "endpoint.url", "k8s.workload.name",
            "messaging.destination.name"
    );
    private static final Map<String, Integer> IDENTITY_SCORES = Map.ofEntries(
            Map.entry("endpoint.url", 120),
            Map.entry("messaging.destination.name", 120),
            Map.entry("monitor.instance", 80),
            Map.entry("monitor.name", 50),
            Map.entry("monitor.app", 20),
            Map.entry("k8s.workload.name", 90)
    );

    private final EntityIdentityReadModelService entityIdentityReadModelService;
    private final EntityMonitorBindService entityMonitorBindService;
    private final EntityWorkspaceAccessService entityWorkspaceAccessService;

    public EntityIdentityResolutionService(EntityIdentityReadModelService entityIdentityReadModelService,
                                           EntityMonitorBindService entityMonitorBindService,
                                           EntityWorkspaceAccessService entityWorkspaceAccessService) {
        this.entityIdentityReadModelService = entityIdentityReadModelService;
        this.entityMonitorBindService = entityMonitorBindService;
        this.entityWorkspaceAccessService = entityWorkspaceAccessService;
    }

    public List<EntityMonitorBindingCandidate> resolveMonitorBindingCandidates(Monitor monitor) {
        return resolveSingleMonitor(monitor, ids -> entityWorkspaceAccessService.findAccessibleEntitiesByIdsForRequestWorkspace(ids));
    }

    public List<EntityMonitorBindingCandidate> resolveMonitorBindingCandidates(Monitor monitor,
                                                                               String requestWorkspaceId) {
        return resolveSingleMonitor(monitor, ids -> entityWorkspaceAccessService.findAccessibleEntitiesByIds(ids, requestWorkspaceId));
    }

    public Map<Long, List<EntityMonitorBindingCandidate>> resolveMonitorBindingCandidates(List<Monitor> monitors) {
        if (monitors == null || monitors.isEmpty()) {
            return Collections.emptyMap();
        }
        Map<Long, Monitor> acceptedMonitors = new LinkedHashMap<>();
        monitors.stream()
                .filter(Objects::nonNull)
                .filter(monitor -> monitor.getId() != null)
                .limit(100)
                .forEach(monitor -> acceptedMonitors.putIfAbsent(monitor.getId(), monitor));
        if (acceptedMonitors.isEmpty()) {
            return Collections.emptyMap();
        }
        return resolveBatch(acceptedMonitors, entityWorkspaceAccessService::findAccessibleEntitiesByIdsForRequestWorkspace);
    }

    private Map<Long, List<EntityMonitorBindingCandidate>> resolveBatch(
            Map<Long, Monitor> acceptedMonitors, Function<Collection<Long>, List<ObserveEntity>> accessibleEntitiesById) {
        Map<Long, ObservedService> observedServices = new LinkedHashMap<>();
        Map<Long, Map<String, String>> identitiesByMonitorId = new LinkedHashMap<>();
        Set<String> identityKeys = new LinkedHashSet<>();
        Set<String> identityValues = new LinkedHashSet<>();
        acceptedMonitors.forEach((monitorId, monitor) -> {
            if (ObservedMonitorRegistration.hasExplicitServiceName(monitor)) {
                var service = ObservedMonitorRegistration.identity(monitor);
                if (service != null && StringUtils.hasText(service.workspace())) {
                    observedServices.put(monitorId, service);
                }
                return;
            }
            Map<String, String> identities = extractMonitorIdentityCandidates(monitor);
            identitiesByMonitorId.put(monitorId, identities);
            identityKeys.addAll(identities.keySet());
            identityValues.addAll(identities.values());
        });
        List<EntityIdentity> matchedIdentities = identityKeys.isEmpty() || identityValues.isEmpty()
                ? Collections.emptyList()
                : entityIdentityReadModelService.findMatchingIdentities(identityKeys, identityValues);
        Map<IdentityMatchKey, List<EntityIdentity>> identitiesByMatch = new LinkedHashMap<>();
        if (matchedIdentities != null) {
            matchedIdentities.stream()
                    .filter(Objects::nonNull)
                    .filter(identity -> identity.getIdentityKey() != null && identity.getNormalizedValue() != null)
                    .forEach(identity -> identitiesByMatch.computeIfAbsent(
                            new IdentityMatchKey(identity.getIdentityKey(), identity.getNormalizedValue()),
                            ignored -> new ArrayList<>()).add(identity));
        }

        List<Long> monitorIds = List.copyOf(acceptedMonitors.keySet());
        Map<Long, List<EntityMonitorBind>> bindsByMonitorId = Objects.requireNonNullElse(
                entityMonitorBindService.findMonitorBindsByMonitorIds(monitorIds), Map.of());
        var observedOwners = entityIdentityReadModelService.resolveObservedServices(observedServices.values());
        Map<Long, Set<Long>> boundEntityIdsByMonitorId = new LinkedHashMap<>();
        Set<Long> accessibleEntityIds = new LinkedHashSet<>();
        observedOwners.values().forEach(owner -> accessibleEntityIds.add(owner.getId()));
        monitorIds.forEach(monitorId -> {
            Set<Long> boundEntityIds = bindsByMonitorId.getOrDefault(monitorId, List.of()).stream()
                    .filter(Objects::nonNull)
                    .map(EntityMonitorBind::getEntityId)
                    .filter(Objects::nonNull)
                    .collect(Collectors.toCollection(LinkedHashSet::new));
            boundEntityIdsByMonitorId.put(monitorId, boundEntityIds);
            accessibleEntityIds.addAll(boundEntityIds);
        });

        Map<Long, Map<Long, BindingCandidateAccumulator>> candidatesByMonitorId = new LinkedHashMap<>();
        identitiesByMonitorId.forEach((monitorId, monitorIdentities) -> {
            Map<Long, BindingCandidateAccumulator> candidates = new LinkedHashMap<>();
            monitorIdentities.forEach((identityKey, normalizedValue) -> identitiesByMatch
                    .getOrDefault(new IdentityMatchKey(identityKey, normalizedValue), Collections.emptyList())
                    .forEach(identity -> {
                        BindingCandidateAccumulator accumulator = candidates.computeIfAbsent(identity.getEntityId(),
                                ignored -> new BindingCandidateAccumulator());
                        accumulator.score += matchScore(identity);
                        accumulator.matchedIdentities
                                .computeIfAbsent(identity.getIdentityKey(), ignored -> new ArrayList<>())
                                .add(identity.getIdentityValue());
                    }));
            candidatesByMonitorId.put(monitorId, candidates);
            accessibleEntityIds.addAll(candidates.keySet());
        });

        List<ObserveEntity> accessibleEntities = accessibleEntityIds.isEmpty()
                ? Collections.emptyList()
                : accessibleEntitiesById.apply(accessibleEntityIds);
        Map<Long, ObserveEntity> entityMap = accessibleEntities.stream()
                .collect(Collectors.toMap(ObserveEntity::getId, item -> item, (left, right) -> left));
        Map<Long, List<EntityMonitorBindingCandidate>> result = new LinkedHashMap<>();
        for (Long monitorId : monitorIds) {
            var bound = boundEntityIdsByMonitorId.get(monitorId);
            var service = observedServices.get(monitorId);
            var owner = service == null ? null : observedOwners.get(service);
            var observed = owner == null ? null : observedCandidate(service, entityMap.get(owner.getId()),
                    bindsByMonitorId.getOrDefault(monitorId, List.of()), bound.contains(owner.getId()));
            result.put(monitorId, buildBatchCandidates(candidatesByMonitorId.getOrDefault(monitorId, Map.of()),
                    bound, entityMap, observed));
        }
        return result;
    }

    public void refreshAutoMonitorBinds(Monitor monitor) {
        if (monitor == null || monitor.getId() == null) {
            return;
        }
        if (!StringUtils.hasText(monitor.getWorkspaceId())) {
            throw new IllegalArgumentException("Monitor workspace required");
        }
        List<EntityMonitorBindingCandidate> directCandidates = resolveMonitorBindingCandidates(monitor, monitor.getWorkspaceId()).stream()
                .filter(candidate -> RECOMMEND_DIRECT.equals(candidate.getRecommendation()))
                .toList();
        entityMonitorBindService.replaceAutoMonitorBinds(monitor.getId(),
                directCandidates.size() == 1 ? directCandidates : List.of(), ObservedMonitorRegistration.hasExplicitServiceName(monitor));
    }

    private List<EntityMonitorBindingCandidate> resolveSingleMonitor(
            Monitor monitor, Function<Collection<Long>, List<ObserveEntity>> accessibleEntitiesById) {
        if (monitor == null || monitor.getId() == null) {
            return Collections.emptyList();
        }
        if (ObservedMonitorRegistration.hasExplicitServiceName(monitor)) {
            return resolveBatch(Map.of(monitor.getId(), monitor), accessibleEntitiesById).get(monitor.getId());
        }
        Map<String, String> monitorIdentities = extractMonitorIdentityCandidates(monitor);
        if (monitorIdentities.isEmpty()) {
            return Collections.emptyList();
        }
        List<EntityIdentity> matchedIdentities = entityIdentityReadModelService.findMatchingIdentities(
                monitorIdentities.keySet(), new HashSet<>(monitorIdentities.values())
        );
        Set<Long> boundEntityIds = entityMonitorBindService.findMonitorBindsByMonitorId(monitor.getId()).stream()
                .map(EntityMonitorBind::getEntityId)
                .collect(Collectors.toSet());
        Map<Long, BindingCandidateAccumulator> candidates = new LinkedHashMap<>();
        for (EntityIdentity identity : matchedIdentities) {
            String candidateValue = monitorIdentities.get(identity.getIdentityKey());
            if (!Objects.equals(candidateValue, identity.getNormalizedValue())) {
                continue;
            }
            BindingCandidateAccumulator accumulator = candidates.computeIfAbsent(identity.getEntityId(),
                    key -> new BindingCandidateAccumulator());
            accumulator.score += matchScore(identity);
            accumulator.matchedIdentities.computeIfAbsent(identity.getIdentityKey(), key -> new ArrayList<>())
                    .add(identity.getIdentityValue());
        }
        if (candidates.isEmpty()) {
            return Collections.emptyList();
        }
        List<ObserveEntity> accessibleEntities = accessibleEntitiesById.apply(candidates.keySet());
        Map<Long, ObserveEntity> entityMap = accessibleEntities
                .stream()
                .collect(Collectors.toMap(ObserveEntity::getId, item -> item));
        return candidates.entrySet().stream()
                .map(entry -> toBindingCandidate(entry.getKey(), entry.getValue(), entityMap, boundEntityIds))
                .filter(Objects::nonNull)
                .sorted(Comparator.comparing(EntityMonitorBindingCandidate::getScore).reversed())
                .toList();
    }

    public int defaultIdentityPriority(String identityKey) {
        if (EntityCanonicalIdentityRegistry.isRuntimeSignalDimensionKey(identityKey)) {
            return 0;
        }
        if (EntityCanonicalIdentityRegistry.isCanonicalOtelResourceKey(identityKey)) {
            return EntityCanonicalIdentityRegistry.defaultPriority(identityKey);
        }
        if (identityKey != null && identityKey.startsWith("k8s.")) {
            return 70;
        }
        return IDENTITY_SCORES.getOrDefault(identityKey, 40);
    }

    public String normalizeIdentityValue(String identityKey, String identityValue) {
        if (!StringUtils.hasText(identityValue)) {
            return identityValue;
        }
        if ("monitor.app".equals(identityKey)) {
            return identityValue.trim().toLowerCase(Locale.ROOT);
        }
        return identityValue.trim().toLowerCase(Locale.ROOT);
    }

    private EntityMonitorBindingCandidate toBindingCandidate(Long entityId,
                                                             BindingCandidateAccumulator accumulator,
                                                             Map<Long, ObserveEntity> entityMap,
                                                             Set<Long> boundEntityIds) {
        ObserveEntity entity = entityMap.get(entityId);
        if (entity == null) {
            return null;
        }
        int score = accumulator.finalScore();
        return new EntityMonitorBindingCandidate(
                entity.getId(),
                entity.getDisplayName() == null ? entity.getName() : entity.getDisplayName(),
                entity.getType(),
                score,
                score >= 100 ? RECOMMEND_DIRECT : RECOMMEND_SUGGESTED,
                boundEntityIds.contains(entity.getId()),
                accumulator.matchedIdentities
        );
    }

    private EntityMonitorBindingCandidate observedCandidate(ObservedService service, ObserveEntity owner,
                                                            List<EntityMonitorBind> binds, boolean alreadyBound) {
        if (owner == null || !service.workspace().equals(owner.getWorkspaceId()) || binds.stream()
                .filter(EntityMonitorBindService::isManualBind).anyMatch(bind -> !owner.getId().equals(bind.getEntityId()))) {
            return null;
        }
        Map<String, List<String>> matched = new LinkedHashMap<>();
        matched.put("service.name", List.of(service.name()));
        if (service.namespace() != null) {
            matched.put("service.namespace", List.of(service.namespace()));
        }
        return new EntityMonitorBindingCandidate(owner.getId(),
                owner.getDisplayName() == null ? owner.getName() : owner.getDisplayName(), owner.getType(),
                100, RECOMMEND_DIRECT, alreadyBound, matched);
    }

    private List<EntityMonitorBindingCandidate> buildBatchCandidates(
            Map<Long, BindingCandidateAccumulator> candidateAccumulators,
            Set<Long> boundEntityIds,
            Map<Long, ObserveEntity> entityMap,
            EntityMonitorBindingCandidate observed) {
        List<EntityMonitorBindingCandidate> candidates = candidateAccumulators.entrySet().stream()
                .map(entry -> toBindingCandidate(entry.getKey(), entry.getValue(), entityMap, boundEntityIds))
                .filter(Objects::nonNull)
                .sorted(Comparator.comparing(EntityMonitorBindingCandidate::getScore).reversed())
                .collect(Collectors.toCollection(ArrayList::new));
        if (observed != null) {
            candidates.add(observed);
        }
        Set<Long> candidateEntityIds = candidates.stream()
                .map(EntityMonitorBindingCandidate::getEntityId)
                .collect(Collectors.toSet());
        boundEntityIds.stream()
                .filter(entityId -> !candidateEntityIds.contains(entityId))
                .map(entityMap::get)
                .filter(Objects::nonNull)
                .map(entity -> new EntityMonitorBindingCandidate(
                        entity.getId(),
                        entity.getDisplayName() == null ? entity.getName() : entity.getDisplayName(),
                        entity.getType(),
                        0,
                        RECOMMEND_ALREADY_BOUND,
                        true,
                        Collections.emptyMap()))
                .forEach(candidates::add);
        return candidates;
    }

    private Map<String, String> extractMonitorIdentityCandidates(Monitor monitor) {
        Map<String, String> identities = new LinkedHashMap<>();
        putSupportedCandidates(identities, monitor.getLabels());
        putSupportedCandidates(identities, monitor.getAnnotations());
        String app = monitor.getApp() == null ? null : monitor.getApp().toLowerCase(Locale.ROOT);
        if (StringUtils.hasText(app) && HOST_LIKE_APPS.contains(app)) {
            putIdentityCandidate(identities, "host.name", monitor.getName());
            putIdentityCandidate(identities, "host.id", monitor.getInstance());
        }
        if (StringUtils.hasText(app) && QUEUE_LIKE_APPS.contains(app)) {
            putIdentityCandidate(identities, "messaging.destination.name", defaultText(monitor.getName(), monitor.getInstance()));
        }
        if (StringUtils.hasText(app) && (SERVICE_LIKE_APPS.contains(app) || DATABASE_LIKE_APPS.contains(app)
                || (MIDDLEWARE_LIKE_APPS.contains(app) && !QUEUE_LIKE_APPS.contains(app)))) {
            putIdentityCandidate(identities, "service.name", monitor.getName());
        }
        if (StringUtils.hasText(app) && ENDPOINT_LIKE_APPS.contains(app)) {
            putIdentityCandidate(identities, "endpoint.url", monitor.getInstance());
        }
        if (containsK8sSignal(monitor.getLabels()) || containsK8sSignal(monitor.getAnnotations())) {
            putIdentityCandidate(identities, "k8s.workload.name", monitor.getName());
        }
        putIdentityCandidate(identities, "monitor.instance", monitor.getInstance());
        putIdentityCandidate(identities, "monitor.name", monitor.getName());
        putIdentityCandidate(identities, "monitor.app", monitor.getApp());
        return identities;
    }

    private void putSupportedCandidates(Map<String, String> target, Map<String, String> source) {
        if (source == null || source.isEmpty()) {
            return;
        }
        for (Map.Entry<String, String> entry : source.entrySet()) {
            if (!StringUtils.hasText(entry.getKey()) || !StringUtils.hasText(entry.getValue())) {
                continue;
            }
            if (isOtelResourceIdentity(entry.getKey()) || SYNTHETIC_IDENTITY_KEYS.contains(entry.getKey())) {
                putIdentityCandidate(target, entry.getKey(), entry.getValue());
            }
        }
    }

    private void putIdentityCandidate(Map<String, String> target, String key, String value) {
        if (!StringUtils.hasText(key) || !StringUtils.hasText(value) || target.containsKey(key)) {
            return;
        }
        target.put(key, normalizeIdentityValue(key, value));
    }

    private int matchScore(EntityIdentity identity) {
        int base = identity.getPriority() == null ? defaultIdentityPriority(identity.getIdentityKey()) : identity.getPriority();
        if (identity.isPrimaryIdentity()) {
            base += 10;
        }
        return base;
    }

    private boolean containsK8sSignal(Map<String, String> values) {
        if (values == null || values.isEmpty()) {
            return false;
        }
        return values.keySet().stream().anyMatch(key -> key != null && key.startsWith("k8s."));
    }

    private boolean isOtelResourceIdentity(String identityKey) {
        if (!StringUtils.hasText(identityKey)) {
            return false;
        }
        return EntityCanonicalIdentityRegistry.isCanonicalOtelResourceKey(identityKey);
    }

    private String defaultText(String... values) {
        for (String value : values) {
            if (StringUtils.hasText(value)) {
                return value;
            }
        }
        return null;
    }

    private static final class BindingCandidateAccumulator {
        private int score;
        private final Map<String, List<String>> matchedIdentities = new LinkedHashMap<>();

        private int finalScore() {
            int finalScore = score;
            if (matchedIdentities.containsKey("service.name") && matchedIdentities.containsKey("service.namespace")) {
                finalScore += 30;
            }
            if (matchedIdentities.containsKey("host.id") && matchedIdentities.containsKey("host.name")) {
                finalScore += 20;
            }
            if (matchedIdentities.keySet().stream().anyMatch(key -> key.startsWith("k8s."))) {
                finalScore += 20;
            }
            return finalScore;
        }
    }

    private record IdentityMatchKey(String identityKey, String normalizedValue) {
    }
}
