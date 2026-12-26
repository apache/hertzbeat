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
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anySet;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.EntityMonitorBind;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.dao.ObserveEntityDao;
import org.apache.hertzbeat.manager.dao.ServiceAssignmentDao;
import org.apache.hertzbeat.manager.pojo.dto.EntityMonitorBindingCandidate;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;

class ObservedMonitorBindingResolutionTest {
    private static final String WORKSPACE = "store";
    private final List<ObserveEntity> catalog = new ArrayList<>();
    private final List<EntityIdentity> aliases = new ArrayList<>();
    private final ObserveEntityDao entities = mock(ObserveEntityDao.class);
    private final EntityIdentityQueryService identities = mock(EntityIdentityQueryService.class);
    private final ServiceAssignmentDao assignments = mock(ServiceAssignmentDao.class);
    private final EntityMonitorBindQueryService binds = mock(EntityMonitorBindQueryService.class);
    private final EntityMonitorBindWriteModelService writes = mock(EntityMonitorBindWriteModelService.class);
    private EntityIdentityResolutionService resolution;

    @BeforeEach
    void setUp() {
        AuthTokenRequestContext.bindWorkspaceId(WORKSPACE);
        var workspaceQuery = mock(EntityWorkspaceQueryService.class);
        var access = new EntityWorkspaceAccessService(workspaceQuery);
        var binding = new EntityMonitorBindService(binds, mock(EntityMonitorQueryService.class), writes);
        var registry = new ObservedServiceRegistry(entities, identities, assignments);
        resolution = new EntityIdentityResolutionService(new EntityIdentityReadModelService(identities, registry), binding, access);
        when(workspaceQuery.findEntitiesByIds(anyCollection())).thenAnswer(call -> records(call.getArgument(0)));
        when(identities.findMatchingIdentities(anySet(), anySet())).thenAnswer(call -> {
            Set<String> keys = call.getArgument(0);
            Set<String> values = call.getArgument(1);
            return aliases.stream().filter(row -> keys.contains(row.getIdentityKey())
                    && values.contains(row.getNormalizedValue())).toList();
        });
        when(assignments.registrationCandidates(eq(WORKSPACE), anyCollection())).thenReturn(catalog);
        when(identities.findIdentities(eq(WORKSPACE), anySet())).thenAnswer(call -> {
            Set<Long> ids = call.getArgument(1);
            return aliases.stream().filter(row -> ids.contains(row.getEntityId())).toList();
        });
        when(entities.findAllByWorkspaceIdAndIdIn(eq(WORKSPACE), anyCollection()))
                .thenAnswer(call -> records(call.getArgument(1)));
    }

    @AfterEach
    void clearWorkspace() {
        AuthTokenRequestContext.clear();
    }

    @Test
    void oneLogicalServiceOwnsMonitorsCreatedFromEitherObservedDeployment() {
        register(7, "Checkout", "Shop");
        assertEquals(List.of(7L), refreshedOwners(monitor(21, "Checkout", "Shop", "prod")));
        assertEquals(List.of(7L), refreshedOwners(monitor(22, "Checkout", "Shop", "stage")));
    }

    @Test
    void bothDeploymentsUseTheSingleRegisteredAliasWithTheirExactLogicalIdentity() {
        register(7, "Checkout", "Shop");
        register(8, "checkout", "Shop");
        register(9, "Checkout", "shop");
        var prod = monitor(21, "Checkout", "Shop", "prod");
        var stage = monitor(22, "Checkout", "Shop", "stage");

        var page = resolution.resolveMonitorBindingCandidates(List.of(prod, stage));
        assertEquals(List.of(7L), ids(page.get(21L)));
        assertEquals(List.of(7L), ids(page.get(22L)));
        verify(assignments).registrationCandidates(WORKSPACE, List.of("Checkout"));
        verify(identities).findIdentities(eq(WORKSPACE), anySet());
        verify(assignments).findByWorkspaceIdAndServiceNameIn(WORKSPACE, List.of("Checkout"));
        for (var monitor : List.of(prod, stage)) {
            assertEquals(page.get(monitor.getId()), resolution.resolveMonitorBindingCandidates(monitor, WORKSPACE));
            assertEquals(List.of(7L), refreshedOwners(monitor));
        }
    }

    @ParameterizedTest
    @CsvSource({"Checkout,Shop,checkout,Shop", "Checkout,Shop,Checkout,shop",
            "Checkout,,Checkout,Shop", "Checkout,Shop,Checkout,", "Checkout,Shop,Cart,Shop"})
    void otherLogicalIdentitiesCannotClaimAnExplicitMonitor(String registeredName, String registeredNamespace,
                                                            String selectedName, String selectedNamespace) {
        register(7, registeredName, registeredNamespace);
        var monitor = monitor(21, selectedName, selectedNamespace, "prod");
        assertEquals(List.of(), refreshedOwners(monitor));
        assertEquals(List.of(), resolution.resolveMonitorBindingCandidates(monitor));
        assertEquals(List.of(), resolution.resolveMonitorBindingCandidates(List.of(monitor)).get(21L));
    }

    @Test
    void anExactNamespaceLessAliasCanOwnBothDeploymentsFromAnnotations() {
        register(7, "Checkout", null);
        var monitor = monitor(21, "Checkout", null, "stage");
        monitor.setAnnotations(monitor.getLabels());
        monitor.setLabels(Map.of());
        assertEquals(List.of(7L), refreshedOwners(monitor));
    }

    @Test
    void conflictingAnnotationsDoNotFallBackToScoresOrTheMonitorName() {
        register(7, "Checkout", "Shop");
        var monitor = monitor(21, "Checkout", "Shop", "prod");
        monitor.setAnnotations(Map.of("deployment.environment.name", "stage"));
        assertEquals(List.of(), refreshedOwners(monitor));
    }

    @Test
    void detachedOrMissingAssignedTargetsStayUnbound() {
        register(7, "Checkout", "Shop");
        var monitor = monitor(21, "Checkout", "Shop", "stage");
        var decision = decisionFixture(ObservedMonitorRegistration.identity(monitor), "detached", null);
        when(assignments.findByWorkspaceIdAndServiceNameIn(eq(WORKSPACE), anyList())).thenReturn(List.of(decision));
        assertEquals(List.of(), refreshedOwners(monitor));
        decision.apply("assigned", 99L);
        assertTrue(resolution.resolveMonitorBindingCandidates(monitor).isEmpty());
    }

    @Test
    void manualServiceAssignmentSelectsItsTargetAcrossEnvironments() {
        register(7, "Checkout", "Shop");
        register(8, "Billing", "Finance");
        var prod = monitor(21, "Checkout", "Shop", "prod");
        var stage = monitor(22, "Checkout", "Shop", "stage");
        when(assignments.findByWorkspaceIdAndServiceNameIn(eq(WORKSPACE), anyList()))
                .thenReturn(List.of(decisionFixture(ObservedMonitorRegistration.identity(prod), "assigned", 8L)));
        assertEquals(List.of(8L), refreshedOwners(stage));
        assertEquals(List.of(8L), ids(resolution.resolveMonitorBindingCandidates(List.of(prod, stage)).get(21L)));
    }

    @Test
    void ambiguousRegistrationsAreNotDirectRecommendations() {
        register(7, "Checkout", "Shop");
        register(8, "Checkout", "Shop");
        var monitor = monitor(21, "Checkout", "Shop", "prod");
        assertEquals(List.of(), refreshedOwners(monitor));
        var single = resolution.resolveMonitorBindingCandidates(monitor);
        assertTrue(single.stream().noneMatch(candidate -> "direct".equals(candidate.getRecommendation())));
        assertEquals(single, resolution.resolveMonitorBindingCandidates(List.of(monitor)).get(21L));
    }

    @Test
    void manualMonitorOwnershipPreventsAnotherAutomaticOwner() {
        register(7, "Checkout", "Shop");
        register(8, "Billing", "Finance");
        var monitor = monitor(21, "Checkout", "Shop", "prod");
        var manual = EntityMonitorBind.builder().monitorId(21L).entityId(8L).bindType("manual").build();
        when(binds.findMonitorBindsByMonitorId(21L)).thenReturn(List.of(manual));
        when(binds.findMonitorBindsByMonitorIds(List.of(21L))).thenReturn(Map.of(21L, List.of(manual)));
        assertEquals(List.of(), refreshedOwners(monitor));
        var single = resolution.resolveMonitorBindingCandidates(monitor);
        assertEquals(List.of(8L), ids(single));
        assertEquals("already_bound", single.getFirst().getRecommendation());
        assertEquals(single, resolution.resolveMonitorBindingCandidates(List.of(monitor)).get(21L));
    }

    @Test
    void manualOwnerFoundAtWriteTimeTakesPrecedenceOverTheEarlierSuggestion() {
        register(7, "Checkout", "Shop");
        var monitor = monitor(21, "Checkout", "Shop", "prod");
        when(binds.findMonitorBindsByMonitorId(21L)).thenReturn(List.of(
                EntityMonitorBind.builder().monitorId(21L).entityId(8L).bindType("manual").build()));
        assertEquals(List.of(7L), ids(resolution.resolveMonitorBindingCandidates(monitor)));
        assertEquals(List.of(), refreshedOwners(monitor));
    }

    @Test
    void changingExplicitIdentityReplacesStaleAutomaticOwnership() {
        register(7, "Checkout", "Shop");
        register(8, "Billing", "Finance");
        var monitor = monitor(21, "Billing", "Finance", "stage");
        var old = EntityMonitorBind.builder().monitorId(21L).entityId(7L).bindType("auto").build();
        when(binds.findMonitorBindsByMonitorIds(List.of(21L))).thenReturn(Map.of(21L, List.of(old)));
        when(binds.findMonitorBindsByMonitorId(21L)).thenReturn(List.of(old));
        assertEquals(List.of(8L), refreshedOwners(monitor));
    }

    @Test
    void explicitCandidatesRequireBothMonitorOwnershipAndRequestAccess() {
        register(7, "Checkout", "Shop");
        var owned = monitor(21, "Checkout", "Shop", "prod");
        var unowned = monitor(22, "Checkout", "Shop", "prod");
        unowned.setWorkspaceId(null);
        var foreign = monitor(23, "Checkout", "Shop", "prod");
        foreign.setWorkspaceId("other-store");
        var page = resolution.resolveMonitorBindingCandidates(List.of(owned, unowned, foreign));
        assertEquals(List.of(7L), ids(page.get(21L)));
        assertTrue(page.get(22L).isEmpty());
        assertTrue(page.get(23L).isEmpty());
        assertTrue(resolution.resolveMonitorBindingCandidates(owned, "other-store").isEmpty());
        assertThrows(IllegalArgumentException.class, () -> resolution.refreshAutoMonitorBinds(unowned));
        verifyNoInteractions(writes);
    }

    @Test
    void mixedPageWithNullBindingResultKeepsExactAndInferredCandidates() {
        register(7, "Checkout", "Shop");
        var explicit = monitor(21, "Checkout", "Shop", "prod");
        var inferred = Monitor.builder().id(22L).app("springboot3").name("checkout").build();
        when(binds.findMonitorBindsByMonitorIds(anyList())).thenReturn(null);
        var page = resolution.resolveMonitorBindingCandidates(List.of(explicit, inferred));
        assertEquals(List.of(7L), ids(page.get(21L)));
        assertEquals("direct", page.get(21L).getFirst().getRecommendation());
        assertEquals("suggested", page.get(22L).getFirst().getRecommendation());
        assertEquals(page.get(21L), resolution.resolveMonitorBindingCandidates(explicit));
        assertEquals(page.get(22L), resolution.resolveMonitorBindingCandidates(inferred));
    }

    private void register(long id, String name, String namespace) {
        catalog.add(ObserveEntity.builder().id(id).workspaceId(WORKSPACE).type("service").source("otel_resource")
                .name("otel-" + id).displayName(name).namespace(namespace).build());
        alias(id, "service.name", name, 90);
        if (namespace != null) {
            alias(id, "service.namespace", namespace, 30);
        }
    }

    private void alias(long id, String key, String value, int priority) {
        aliases.add(EntityIdentity.builder().entityId(id).identityKey(key).identityValue(value)
                .normalizedValue(value.toLowerCase(Locale.ROOT)).priority(priority).identityType("manual").build());
    }

    private List<ObserveEntity> records(Collection<Long> ids) {
        return catalog.stream().filter(entity -> ids.contains(entity.getId())).toList();
    }

    private Monitor monitor(long id, String name, String namespace, String environment) {
        Map<String, String> labels = new LinkedHashMap<>();
        labels.put("service.name", name);
        if (namespace != null) {
            labels.put("service.namespace", namespace);
        }
        labels.put("deployment.environment.name", environment);
        return Monitor.builder().id(id).workspaceId(WORKSPACE).name(name).app("springboot3").labels(labels).build();
    }

    private List<Long> refreshedOwners(Monitor monitor) {
        resolution.refreshAutoMonitorBinds(monitor);
        ArgumentCaptor<List<EntityMonitorBind>> rows = ArgumentCaptor.captor();
        verify(writes).replaceAutoMonitorBinds(eq(monitor.getId()), rows.capture());
        return rows.getValue().stream().map(EntityMonitorBind::getEntityId).toList();
    }

    private List<Long> ids(List<EntityMonitorBindingCandidate> candidates) {
        return candidates.stream().map(EntityMonitorBindingCandidate::getEntityId).toList();
    }

    private static ServiceAssignment decisionFixture(ObservedService service, String mode, Long id) {
        var assignment = new ServiceAssignment(service.assignmentKey());
        assignment.apply(mode, id);
        return assignment;
    }
}
