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
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.manager.dao.ObserveEntityDao;
import org.apache.hertzbeat.manager.dao.ServiceAssignmentDao;
import org.apache.hertzbeat.manager.service.entity.ServiceAssignment.Key;
import org.springframework.stereotype.Service;

/** Resolves catalog identities in batches. A manual decision overrides automatic matching. */
@Service
@RequiredArgsConstructor
public class ObservedServiceRegistry {
    private final ObserveEntityDao entities;
    private final EntityIdentityQueryService identities;
    private final ServiceAssignmentDao assignments;

    Map<ObservedService, ObserveEntity> resolve(String workspace, Collection<ObservedService> endpoints) {
        var groups = matches(workspace, endpoints.stream().map(ObservedService::name).distinct().toList());
        Map<ObservedService, ObserveEntity> resolved = new HashMap<>();
        for (var endpoint : endpoints) {
            var group = endpoint.peerTechnology() == null ? groups.get(endpoint.assignmentKey()) : null;
            if (group != null && group.size() == 1) {
                resolved.put(endpoint, group.getFirst());
            }
        }
        return resolved;
    }

    Map<Key, List<ObserveEntity>> matches(String workspace, List<String> names) {
        if (names.isEmpty()) {
            return Map.of();
        }
        var candidates = assignments.registrationCandidates(workspace, names).stream()
                .filter(entity -> workspace.equals(entity.getWorkspaceId()) && "service".equals(entity.getType())).toList();
        var ids = candidates.stream().map(ObserveEntity::getId).collect(Collectors.toSet());
        var byId = (ids.isEmpty() ? List.<EntityIdentity>of() : identities.findIdentities(workspace, ids))
                .stream().collect(Collectors.groupingBy(EntityIdentity::getEntityId));
        Map<Key, List<ObserveEntity>> matches = new HashMap<>();
        for (var entity : candidates) {
            var identity = EntityApmRedReadModelService.resolveIdentity(entity, byId.getOrDefault(entity.getId(), List.of()));
            var key = new Key(workspace, identity.serviceNamespace(), identity.serviceName());
            matches.computeIfAbsent(key, unused -> new ArrayList<>()).add(entity);
        }
        matches.putAll(operatorDecisions(workspace, names));
        return matches;
    }

    /** A present empty list is authoritative. Detached or deleted targets must not be inferred again. */
    Map<Key, List<ObserveEntity>> operatorDecisions(String workspace, Collection<String> names) {
        Map<Key, List<ObserveEntity>> overrides = new HashMap<>();
        var decisions = assignments.findByWorkspaceIdAndServiceNameIn(workspace, names);
        var targetIds = decisions.stream().map(ServiceAssignment::getEntityId).filter(java.util.Objects::nonNull).collect(Collectors.toSet());
        var targets = targetIds.isEmpty() ? Map.<Long, ObserveEntity>of() : entities.findAllByWorkspaceIdAndIdIn(workspace, targetIds)
                .stream().filter(target -> workspace.equals(target.getWorkspaceId()) && "service".equals(target.getType()))
                .collect(Collectors.toMap(ObserveEntity::getId, target -> target));
        for (var decision : decisions) {
            if (decision.isAutomaticMatching() || !workspace.equals(decision.getWorkspaceId())) {
                continue;
            }
            var target = decision.getEntityId() == null ? null : targets.get(decision.getEntityId());
            overrides.put(decision.service(), target == null ? List.of() : List.of(target));
        }
        return overrides;
    }
}
