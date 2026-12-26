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

package org.apache.hertzbeat.manager.identityfixture;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.controller.ServiceAssignmentController;
import org.apache.hertzbeat.manager.dao.EntityIdentityDao;
import org.apache.hertzbeat.manager.dao.ObserveEntityDao;
import org.apache.hertzbeat.manager.dao.ServiceAssignmentDao;
import org.apache.hertzbeat.manager.gateway.observability.ManagerObservabilityInventoryQueryService;
import org.apache.hertzbeat.manager.gateway.observability.ManagerObservabilityWorkspaceQueryGateway;
import org.apache.hertzbeat.manager.service.entity.EntityGovernanceStateService;
import org.apache.hertzbeat.manager.service.entity.EntityIdentityQueryService;
import org.apache.hertzbeat.manager.service.entity.EntityMonitorBindQueryService;
import org.apache.hertzbeat.manager.service.entity.EntityMutationWorkflowService;
import org.apache.hertzbeat.manager.service.entity.EntityWorkspaceAccessService;
import org.apache.hertzbeat.manager.service.entity.EntityWorkspaceQueryService;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceCatalog;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceRegistry;
import org.apache.hertzbeat.manager.service.entity.ServiceAssignmentService.Change;
import org.apache.hertzbeat.manager.service.entity.ServiceAssignmentService.State;
import org.apache.hertzbeat.manager.service.entity.ServiceAssignmentService;
import org.apache.hertzbeat.manager.setup.installation.InstallationRecordRepository;
import org.apache.hertzbeat.observability.ingestion.enricher.OtlpEntityIdentityResolver;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Row;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.http.HttpStatus;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit.jupiter.SpringExtension;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@ExtendWith(SpringExtension.class)
@ContextConfiguration(classes = EntityIdentityWorkspaceRepositoryIntegrationTest.TestConfiguration.class)
@Transactional
class ServiceAssignmentIntegrationTest {
    @PersistenceContext
    private EntityManager em;

    private ServiceAssignmentController api;

    private OtlpEntityIdentityResolver resolver;

    @BeforeEach
    void setup(@Autowired ObserveEntityDao entities, @Autowired EntityIdentityDao identities,
               @Autowired ServiceAssignmentDao assignments, @Autowired InstallationRecordRepository installation) {
        em.createNativeQuery("insert into hzb_installation (id, installation_fingerprint, complete) values (1, 'fixture', true)").executeUpdate();
        AuthTokenRequestContext.bindWorkspaceId("shop");
        register(1, "shop", "service", "store", "cart");
        register(2, "shop", "service", "ops", "cart");
        register(3, "shop", "service", null, "inventory");
        register(4, "other", "service", "store", "cart");
        register(5, "shop", "host", "store", "cart");
        var observations = mock(GreptimeServiceObservationRepository.class);
        var store = new Row("cart", "store", "prod", List.of("logs"), 0, 0, null, null);
        var ops = new Row("cart", "ops", "prod", List.of("traces"), 0, 0, null, null);
        var dev = new Row("cart", "store", "dev", List.of("metrics"), 0, 0, null, null);
        when(observations.find(any(), anyInt(), anyInt())).thenReturn(List.of());
        when(observations.find(new Scope("shop", 10, 20, null, null, null, null), 4, 0)).thenReturn(List.of(ops, dev, store));
        when(observations.find(new Scope("shop", 10, 20, null, "prod", "cart", "store"), 1, 0)).thenReturn(List.of(store));
        var beans = new DefaultListableBeanFactory();
        beans.registerSingleton("observations", observations);
        var registry = new ObservedServiceRegistry(entities, new EntityIdentityQueryService(identities), assignments);
        var query = new EntityWorkspaceQueryService(entities, registry);
        var gateway = new ManagerObservabilityWorkspaceQueryGateway(new EntityIdentityQueryService(identities),
                query, mock(EntityMonitorBindQueryService.class),
                mock(ManagerObservabilityInventoryQueryService.class), mock(EntityGovernanceStateService.class));
        resolver = new OtlpEntityIdentityResolver(List.of(gateway));
        var catalog = new ObservedServiceCatalog(new EntityWorkspaceAccessService(query),
                beans.getBeanProvider(GreptimeServiceObservationRepository.class), null, registry, null,
                mock(EntityMutationWorkflowService.class), installation, null, null);
        api = new ServiceAssignmentController(new ServiceAssignmentService(catalog, assignments, entities), catalog);
    }

    @AfterEach
    void clear() {
        AuthTokenRequestContext.clear();
    }

    @Test
    void ingestionHonorsOperatorDecisionsAcrossDeploymentsWithoutOverridingOtherScopes() {
        var prod = Map.of("service.name", "cart", "service.namespace", "store", "deployment.environment.name", "prod");
        var dev = Map.of("service.name", "cart", "service.namespace", "store", "deployment.environment.name", "dev");
        var other = Map.of("service.name", "cart", "service.namespace", "ops");
        assertEquals(Optional.of("1"), resolver.resolveEntityId(prod, "shop"));
        var assigned = api.change(change("assigned", 3L, null)).getData();
        em.flush();
        em.clear();
        assertEquals(Optional.of("3"), resolver.resolveEntityId(prod, "shop"));
        assertEquals(Optional.of("3"), resolver.resolveEntityId(dev, "shop"));
        assertEquals(Optional.of("2"), resolver.resolveEntityId(other, "shop"));
        assertEquals(Optional.of("4"), resolver.resolveEntityId(prod, "other"));

        var detached = api.change(change("detached", null, assigned.revision())).getData();
        em.flush();
        em.clear();
        assertTrue(resolver.resolveEntityId(prod, "shop").isEmpty());
        assertTrue(resolver.resolveEntityId(dev, "shop").isEmpty());
        assertTrue(resolver.resolveEntityId(Map.of("service.name", "cart", "service.namespace", "store",
                "hertzbeat.entity_id", "1"), "shop").isEmpty());
        api.change(change("automatic", null, detached.revision()));
        assertEquals(Optional.of("1"), resolver.resolveEntityId(prod, "shop"));
    }

    @Test
    void appliesCorrectionsAcrossDeploymentsAndRestoresExactNamespaceMatching() {
        assertEquals(List.of(2L, 1L, 1L), targets());
        var assigned = api.change(change("assigned", 3L, null)).getData();
        em.flush();
        em.clear();
        assertEquals(new State("assigned", 3L, 0L), assigned);
        assertEquals(assigned, api.read(10, 20, "cart", "store", "prod").getData());
        assertEquals(List.of(2L, 3L, 3L), targets());
        assertEquals(assigned, api.change(change("assigned", 3L, assigned.revision())).getData());
        assertEquals(HttpStatus.CONFLICT, assertThrows(ResponseStatusException.class,
                () -> api.change(change("assigned", 3L, null))).getStatusCode());
        var detached = api.change(change("detached", null, assigned.revision())).getData();
        assertEquals(1L, detached.revision());
        assertNull(targets().getLast());
        assertEquals(HttpStatus.CONFLICT, assertThrows(ResponseStatusException.class,
                () -> api.change(change("automatic", null, 0L))).getStatusCode());
        var automatic = api.change(change("automatic", null, detached.revision())).getData();
        assertEquals(new State("automatic", null, 2L), automatic);
        assertEquals(List.of(2L, 1L, 1L), targets());
    }

    @Test
    void rejectsDecisionsFromBeforeAutomaticMatchingWasRestored() {
        var first = api.change(change("assigned", 3L, null)).getData();
        var automatic = api.change(change("automatic", null, first.revision())).getData();
        em.clear();
        assertEquals(automatic, api.read(10, 20, "cart", "store", "prod").getData());
        assertEquals(HttpStatus.CONFLICT, assertThrows(ResponseStatusException.class,
                () -> api.change(change("assigned", 3L, null))).getStatusCode());
        var rebound = api.change(change("assigned", 1L, automatic.revision())).getData();
        assertEquals(new State("assigned", 1L, 2L), rebound);
        assertEquals(HttpStatus.CONFLICT, assertThrows(ResponseStatusException.class,
                () -> api.change(change("assigned", 1L, first.revision()))).getStatusCode());
        assertEquals(HttpStatus.CONFLICT, assertThrows(ResponseStatusException.class,
                () -> api.change(change("detached", null, first.revision()))).getStatusCode());
        assertEquals(rebound, api.read(10, 20, "cart", "store", "prod").getData());
    }

    @Test
    void refusesMissingEvidenceInvalidTargetsAndUnboundWorkspaces() {
        for (long id : List.of(4L, 5L, 6L)) {
            assertEquals(HttpStatus.BAD_REQUEST, assertThrows(ResponseStatusException.class,
                    () -> api.change(change("assigned", id, null))).getStatusCode());
        }
        assertEquals(HttpStatus.NOT_FOUND, assertThrows(ResponseStatusException.class,
                () -> api.read(10, 20, "cart", null, "prod")).getStatusCode());
        AuthTokenRequestContext.bindWorkspaceId("other");
        assertEquals(HttpStatus.NOT_FOUND, assertThrows(ResponseStatusException.class,
                () -> api.change(change("assigned", 4L, null))).getStatusCode());
        AuthTokenRequestContext.clear();
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(ResponseStatusException.class, this::targets).getStatusCode());
    }

    @Test
    void reportsAmbiguousAliasesUntilAssigned() {
        register(6, "shop", "service", "store", "basket");
        em.persist(EntityIdentity.builder().entityId(6L).identityType("otel_resource")
                .identityKey("service.name").identityValue("cart").normalizedValue("cart").priority(100).primaryIdentity(true).build());
        var entry = api.list(10, 20, null, 0, 3).getData().services().getLast();
        assertTrue(entry.ambiguous());
        assertNull(entry.entityId());
        api.change(change("assigned", 6L, null));
        assertEquals(List.of(2L, 6L, 6L), targets());
    }

    private void register(long id, String workspace, String type, String namespace, String name) {
        em.persist(ObserveEntity.builder().id(id).workspaceId(workspace).type(type).namespace(namespace)
                .name(name).source("test").status("active").build());
    }

    private Change change(String mode, Long target, Long revision) {
        return new Change(10, 20, "cart", "store", "prod", mode, target, revision);
    }

    private List<Long> targets() {
        return api.list(10, 20, null, 0, 3).getData().services().stream().map(ObservedServiceCatalog.Entry::entityId).toList();
    }
}
