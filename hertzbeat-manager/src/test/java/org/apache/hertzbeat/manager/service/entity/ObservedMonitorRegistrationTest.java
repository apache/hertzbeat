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
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.common.entity.manager.EntityMonitorBind;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.manager.dao.EntityMonitorBindDao;
import org.apache.hertzbeat.manager.dao.MonitorDao;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class ObservedMonitorRegistrationTest {
    private static final String WORKSPACE = "dashboard-team-a";
    private static final String NAMESPACE = "opentelemetry-demo";
    private static final String ENVIRONMENT = "astronomy-shop";
    private static final PageRequest PAGE = PageRequest.of(0, 200);

    private MonitorDao monitors;
    private EntityMonitorBindDao binds;
    private ObservedMonitorRegistration registration;

    @BeforeEach
    void setUp() {
        monitors = mock(MonitorDao.class);
        binds = mock(EntityMonitorBindDao.class);
        registration = new ObservedMonitorRegistration(monitors, binds);
    }

    @Test
    void candidatesIgnoreNullIdentityAndOnlyKeepTheExactWorkspaceDeploymentIdentity() {
        var selected = Set.of(service("payment"));
        var exact = monitor(1L, WORKSPACE, identityMap("payment"));
        var annotationAlias = monitor(2L, WORKSPACE, Map.of());
        annotationAlias.setAnnotations(identityMap("payment"));
        var labelConflict = monitor(3L, WORKSPACE, identityMap("payment"));
        labelConflict.setAnnotations(Map.of(
                "service.name", "cart",
                "service.namespace", NAMESPACE,
                "deployment.environment.name", ENVIRONMENT));
        var otherWorkspace = monitor(4L, "dashboard-team-b", identityMap("payment"));
        var absent = monitor(5L, WORKSPACE, null);
        var page = List.of(exact, annotationAlias, labelConflict, otherWorkspace, absent);
        when(monitors.findByWorkspaceIdAndIdGreaterThanOrderByIdAsc(WORKSPACE, 0L, PAGE)).thenReturn(page);

        var candidates = registration.candidates(WORKSPACE, selected);

        assertEquals(List.of(1L, 2L), candidates.get(service("payment")).stream()
                .map(ObservedMonitorRegistration.Candidate::id).toList());
        verify(monitors).findByWorkspaceIdAndIdGreaterThanOrderByIdAsc(WORKSPACE, 0L, PAGE);
    }

    @Test
    void candidatesDistinguishUnboundCompatibleAndConflictingOwners() {
        var selected = Set.of(service("payment"));
        var unbound = monitor(10L, WORKSPACE, identityMap("payment"));
        var compatible = monitor(11L, WORKSPACE, identityMap("payment"));
        var conflicting = monitor(12L, WORKSPACE, identityMap("payment"));
        when(monitors.findByWorkspaceIdAndIdGreaterThanOrderByIdAsc(WORKSPACE, 0L, PAGE))
                .thenReturn(List.of(unbound, compatible, conflicting));
        when(binds.findAllByMonitorIdInOrderByMonitorIdAscIdAsc(List.of(10L, 11L, 12L)))
                .thenReturn(List.of(bind(11L, 42L), bind(12L, 99L)));

        var candidates = registration.candidates(WORKSPACE, selected).get(service("payment"));
        var byId = candidates.stream().collect(java.util.stream.Collectors.toMap(
                ObservedMonitorRegistration.Candidate::id, candidate -> candidate));

        assertTrue(byId.get(10L).owners().isEmpty());
        assertEquals(List.of(42L), byId.get(11L).owners());
        assertTrue(byId.get(11L).compatible(42L));
        assertFalse(byId.get(11L).compatible(99L));
        assertEquals(List.of(99L), byId.get(12L).owners());
        assertFalse(byId.get(12L).compatible(42L));
    }

    @Test
    void emptyMonitorSelectionDoesNotCreateDuplicatesOrBindAnything() {
        registration.bindConfirmed(service("payment"), 42L, List.of());

        verifyNoInteractions(monitors, binds);
    }

    @Test
    void duplicateOrCrossTargetMonitorSelectionsAreRejectedBeforeWriting() {
        var monitor = monitor(7L, WORKSPACE, identityMap("payment"));
        when(monitors.findMonitorsByIdIn(Set.of(7L))).thenReturn(List.of(monitor));
        when(binds.findAllByMonitorIdInOrderByMonitorIdAscIdAsc(anyList())).thenReturn(List.of());

        var duplicate = assertThrows(ResponseStatusException.class,
                () -> registration.bindConfirmed(service("payment"), 42L, List.of(7L, 7L)));
        assertEquals(HttpStatus.CONFLICT, duplicate.getStatusCode());

        when(binds.findAllByMonitorIdInOrderByMonitorIdAscIdAsc(anyList())).thenReturn(List.of(bind(7L, 99L)));
        var owned = assertThrows(ResponseStatusException.class,
                () -> registration.bindConfirmed(service("payment"), 42L, List.of(7L)));
        assertEquals(HttpStatus.CONFLICT, owned.getStatusCode());
        verify(binds, never()).save(org.mockito.ArgumentMatchers.any(EntityMonitorBind.class));
    }

    @Test
    void alreadyCompatibleBoundMonitorIsNotBoundAgain() {
        var monitor = monitor(8L, WORKSPACE, identityMap("payment"));
        when(monitors.findMonitorsByIdIn(Set.of(8L))).thenReturn(List.of(monitor));
        when(binds.findAllByMonitorIdInOrderByMonitorIdAscIdAsc(anyList())).thenReturn(List.of(bind(8L, 42L)));

        registration.bindConfirmed(service("payment"), 42L, List.of(8L));

        verify(binds, never()).save(org.mockito.ArgumentMatchers.any(EntityMonitorBind.class));
    }

    private ObservedService service(String name) {
        return new ObservedService(WORKSPACE, ENVIRONMENT, NAMESPACE, name);
    }

    private Map<String, String> identityMap(String name) {
        return Map.of(
                "service.name", name,
                "service.namespace", NAMESPACE,
                "deployment.environment.name", ENVIRONMENT);
    }

    private Monitor monitor(long id, String workspace, Map<String, String> labels) {
        return Monitor.builder().id(id).workspaceId(workspace).name("monitor-" + id)
                .labels(labels).annotations(Map.of()).build();
    }

    private EntityMonitorBind bind(long monitorId, long entityId) {
        return EntityMonitorBind.builder().monitorId(monitorId).entityId(entityId).build();
    }
}
