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
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.manager.dao.EntityIdentityDao;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.projection.SpelAwareProxyProjectionFactory;

/**
 * Contract for raw persisted identity rows, counts, and match lookup.
 */
@ExtendWith(MockitoExtension.class)
class EntityIdentityQueryServiceTest {

    @InjectMocks
    private EntityIdentityQueryService entityIdentityQueryService;

    @Mock
    private EntityIdentityDao entityIdentityDao;

    @Test
    void catalogTargetRequiresOneByteExactWorkspaceTypeKeyAndNormalizedValue() {
        var types = Set.of("host");
        var exact = candidate(10L, "Team", "host", "host.id", "café");
        when(entityIdentityDao.streamRelatedEntities("Team", types, "host.id", "café"))
                .thenReturn(Stream.of(candidate(7L, "team", "host", "host.id", "café"),
                        candidate(8L, "Team", "host", "host.id", "cafe"),
                        candidate(9L, "Team", "HOST", "host.id", "café"),
                        candidate(9L, "Team", "host", "HOST.ID", "café"), exact, exact));
        assertEquals(new EntityIdentityQueryService.CatalogTarget("10", "target-10"),
                entityIdentityQueryService.findUniqueCatalogTarget("Team", types, "host.id", "café"));
    }

    @Test
    void twoExactCatalogEntitiesAreAmbiguous() {
        var types = Set.of("host");
        when(entityIdentityDao.streamRelatedEntities("Team", types, "host.name", "node"))
                .thenReturn(Stream.of(candidate(10L, "Team", "host", "host.name", "node"),
                        candidate(11L, "Team", "host", "host.name", "node")));
        assertNull(entityIdentityQueryService.findUniqueCatalogTarget("Team", types, "host.name", "node"));
    }

    private static EntityIdentityDao.RelatedEntity candidate(long id, String workspace, String type, String key, String value) {
        return new SpelAwareProxyProjectionFactory().createProjection(EntityIdentityDao.RelatedEntity.class, Map.of(
                "id", id, "label", "target-" + id, "workspaceId", workspace, "entityType", type,
                "identityKey", key, "normalizedValue", value));
    }

    @Test
    void findIdentitiesKeepsPersistedPriorityOrder() {
        EntityIdentity serviceIdentity = EntityIdentity.builder()
                .id(901L)
                .entityId(801L)
                .identityKey("service.name")
                .identityValue("checkout-api")
                .priority(100)
                .build();
        when(entityIdentityDao.findAllByEntityIdOrderByPriorityDescIdAsc(801L))
                .thenReturn(List.of(serviceIdentity));

        List<EntityIdentity> identities = entityIdentityQueryService.findIdentities(801L);

        assertEquals(List.of(serviceIdentity), identities);
        verify(entityIdentityDao).findAllByEntityIdOrderByPriorityDescIdAsc(801L);
    }

    @Test
    void findIdentitiesUsesWorkspaceOwnedJoin() {
        EntityIdentity serviceIdentity = EntityIdentity.builder()
                .id(901L)
                .entityId(801L)
                .identityKey("service.name")
                .identityValue("checkout-api")
                .priority(100)
                .build();
        when(entityIdentityDao.findAllOwnedByWorkspaceIdAndEntityId("team-a", 801L))
                .thenReturn(List.of(serviceIdentity));

        assertEquals(List.of(serviceIdentity), entityIdentityQueryService.findIdentities("team-a", 801L));
        verify(entityIdentityDao).findAllOwnedByWorkspaceIdAndEntityId("team-a", 801L);
    }

    @Test
    void findIdentitiesBatchesWorkspaceOwnedEntities() {
        EntityIdentity serviceIdentity = EntityIdentity.builder()
                .id(901L)
                .entityId(801L)
                .identityKey("service.name")
                .identityValue("checkout-api")
                .priority(100)
                .build();
        Set<Long> entityIds = Set.of(801L, 802L);
        when(entityIdentityDao.findAllOwnedByWorkspaceIdAndEntityIdIn("team-a", entityIds))
                .thenReturn(List.of(serviceIdentity));

        assertEquals(List.of(serviceIdentity), entityIdentityQueryService.findIdentities("team-a", entityIds));
        verify(entityIdentityDao).findAllOwnedByWorkspaceIdAndEntityIdIn("team-a", entityIds);
    }

    @Test
    void countIdentitiesUsesPersistedRowsOnly() {
        when(entityIdentityDao.countByEntityId(801L)).thenReturn(2L);

        long count = entityIdentityQueryService.countIdentities(801L);

        assertEquals(2L, count);
        verify(entityIdentityDao).countByEntityId(801L);
    }

    @Test
    void countIdentitiesByEntityIdsBatchesCurrentPageRows() {
        List<Long> entityIds = List.of(801L, 802L);
        when(entityIdentityDao.countByEntityIdInGroupByEntityId(entityIds))
                .thenReturn(List.<Object[]>of(new Object[] {801L, 2L}, new Object[] {802L, 1L}));

        assertEquals(Map.of(801L, 2L, 802L, 1L), entityIdentityQueryService.countIdentitiesByEntityIds(entityIds));
        verify(entityIdentityDao).countByEntityIdInGroupByEntityId(entityIds);
    }

    @Test
    void findMatchingIdentitiesUsesPersistedKeysAndNormalizedValues() {
        EntityIdentity serviceIdentity = EntityIdentity.builder()
                .id(902L)
                .entityId(802L)
                .identityKey("service.name")
                .identityValue("checkout-api")
                .normalizedValue("checkout-api")
                .priority(90)
                .build();
        Set<String> keys = Set.of("service.name");
        Set<String> values = Set.of("checkout-api");
        when(entityIdentityDao.findAllByIdentityKeyInAndNormalizedValueIn(keys, values))
                .thenReturn(List.of(serviceIdentity));

        List<EntityIdentity> identities = entityIdentityQueryService.findMatchingIdentities(keys, values);

        assertEquals(List.of(serviceIdentity), identities);
        verify(entityIdentityDao).findAllByIdentityKeyInAndNormalizedValueIn(keys, values);
    }
}
