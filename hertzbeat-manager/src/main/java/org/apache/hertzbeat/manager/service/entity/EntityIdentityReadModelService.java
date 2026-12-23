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

import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.springframework.stereotype.Service;

/**
 * Owns persisted entity identity read evidence.
 */
@Service
public class EntityIdentityReadModelService {

    private final EntityIdentityQueryService entityIdentityQueryService;
    private final ObservedServiceRegistry observedServiceRegistry;

    public EntityIdentityReadModelService(EntityIdentityQueryService entityIdentityQueryService,
                                          ObservedServiceRegistry observedServiceRegistry) {
        this.entityIdentityQueryService = entityIdentityQueryService;
        this.observedServiceRegistry = observedServiceRegistry;
    }

    Map<ObservedService, ObserveEntity> resolveObservedServices(Collection<ObservedService> services) {
        Map<ObservedService, ObserveEntity> owners = new HashMap<>();
        services.stream().collect(Collectors.groupingBy(ObservedService::workspace, Collectors.toSet()))
                .forEach((workspace, group) -> owners.putAll(observedServiceRegistry.resolve(workspace, group)));
        return owners;
    }

    public List<EntityIdentity> findIdentities(long entityId) {
        return entityIdentityQueryService.findIdentities(entityId);
    }

    public List<EntityIdentity> findMatchingIdentities(Set<String> identityKeys, Set<String> normalizedValues) {
        return entityIdentityQueryService.findMatchingIdentities(identityKeys, normalizedValues);
    }

    public long countIdentities(long entityId) {
        return entityIdentityQueryService.countIdentities(entityId);
    }

    public Map<Long, Long> countIdentitiesByEntityIds(List<Long> entityIds) {
        return entityIdentityQueryService.countIdentitiesByEntityIds(entityIds);
    }
}
