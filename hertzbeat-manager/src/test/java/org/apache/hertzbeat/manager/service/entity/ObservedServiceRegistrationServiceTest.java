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
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anySet;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceRegistrationService.ApplyRequest;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceRegistrationService.Entry;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceRegistrationService.PreviewRequest;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceRegistrationService.Selection;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Row;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

class ObservedServiceRegistrationServiceTest {
    private static final long START = 1_000L;
    private static final long END = 61_000L;
    private static final String WORKSPACE = "dashboard-team-a";
    private static final String NAMESPACE = "opentelemetry-demo";
    private static final String ENVIRONMENT = "astronomy-shop";

    private ObservedServiceCatalog catalog;
    private ObservedServiceRegistry registry;
    private ObservedMonitorRegistration monitors;
    private TransactionTemplate transactions;
    private ObservedServiceRegistrationService registration;

    @BeforeEach
    void setUp() {
        catalog = mock(ObservedServiceCatalog.class);
        registry = mock(ObservedServiceRegistry.class);
        monitors = mock(ObservedMonitorRegistration.class);
        transactions = mock(TransactionTemplate.class);
        when(transactions.execute(any())).thenAnswer(invocation ->
                ((TransactionCallback<?>) invocation.getArgument(0)).doInTransaction(mock(TransactionStatus.class)));
        registration = new ObservedServiceRegistrationService(catalog, registry, monitors, transactions);
    }

    @Test
    void previewPreservesAllFourteenServicesAndSeparatesRegisteredConflictAndIgnoredRows() {
        var names = List.of(
                "flagd", "checkout", "payment", "cart", "currency", "email", "frontend",
                "frontend-proxy", "image-provider", "product-catalog", "quote", "recommendation",
                "shipping", "load-generator");
        var rows = names.stream().map(this::row).toList();
        var scope = new Scope(WORKSPACE, START, END, null, ENVIRONMENT, null, null);
        when(catalog.scope(START, END, null, ENVIRONMENT, null, null, "logical")).thenReturn(scope);
        when(catalog.read(scope, 501)).thenReturn(rows);

        Map<ServiceAssignment.Key, List<ObserveEntity>> matching = new HashMap<>();
        matching.put(logical("flagd"), List.of(entity(10L, "flagd")));
        matching.put(logical("checkout"), List.of(entity(20L, "checkout"), entity(21L, "checkout")));
        matching.put(logical("payment"), List.of());
        when(registry.matches(WORKSPACE, names)).thenReturn(matching);
        when(monitors.candidates(eq(WORKSPACE), anySet())).thenReturn(Map.of());

        var entries = registration.preview(new PreviewRequest(START, END, null, null, null, ENVIRONMENT, "logical"));

        assertEquals(14, entries.size());
        assertEquals("registered", entries.get(0).status());
        assertEquals(10L, entries.get(0).entityId());
        assertEquals("conflict", entries.get(1).status());
        assertEquals("ignored", entries.get(2).status());
        assertEquals(11, entries.stream().filter(entry -> "new".equals(entry.status())).count());
        verify(catalog).read(scope, 501);
    }

    @Test
    void logicalPreviewKeepsStageAndProductionRowsForOneLogicalService() {
        var scope = new Scope(WORKSPACE, START, END, null, null, null, null);
        when(catalog.scope(START, END, null, null, "checkout", NAMESPACE, "logical")).thenReturn(scope);
        when(catalog.read(scope, 501)).thenReturn(List.of(
                row("checkout", "stage", List.of("traces")),
                row("checkout", "production", List.of("logs", "traces"))));
        when(registry.matches(WORKSPACE, List.of("checkout"))).thenReturn(Map.of());
        when(monitors.candidates(eq(WORKSPACE), anySet())).thenReturn(Map.of());

        var entries = registration.preview(
                new PreviewRequest(START, END, null, "checkout", NAMESPACE, null, "logical"));

        assertEquals(List.of("stage", "production"),
                entries.stream().map(entry -> entry.service().environment()).toList());
        assertEquals(List.of("new", "new"), entries.stream().map(Entry::status).toList());
        verify(catalog).scope(START, END, null, null, "checkout", NAMESPACE, "logical");
    }

    @Test
    void ignoredRegistrationGroupNeverCreatesOrBindsDuringApply() {
        var service = key("payment");
        var scope = exactScope("payment");
        when(catalog.serviceScope(START, END, "payment", NAMESPACE, ENVIRONMENT)).thenReturn(scope);
        when(catalog.read(scope, 1)).thenReturn(List.of(row("payment")));
        Map<ServiceAssignment.Key, List<ObserveEntity>> matching = new HashMap<>();
        matching.put(logical("payment"), List.of());
        when(registry.matches(WORKSPACE, List.of("payment"))).thenReturn(matching);

        var results = registration.apply(new ApplyRequest(START, END,
                List.of(new Selection(service, null, List.of()))));

        assertEquals("conflict", results.getFirst().status());
        verify(catalog, never()).register(any(ObservedService.class));
        verify(monitors, never()).bindConfirmed(any(), anyLong(), anyList());
    }

    @Test
    void duplicateServiceSelectionsRejectTheWholeRequestBeforeTransactions() {
        var service = key("payment");
        var selections = List.of(
                new Selection(service, null, List.of()),
                new Selection(service, null, List.of()));

        var failure = assertThrows(ResponseStatusException.class,
                () -> registration.apply(new ApplyRequest(START, END, selections)));

        assertEquals(HttpStatus.BAD_REQUEST, failure.getStatusCode());
        verifyNoInteractions(catalog, registry, monitors, transactions);
    }

    @Test
    void paddedServiceKeyUsesTheCanonicalDeploymentIdentity() {
        var service = new ObservedServiceRegistrationService.ServiceKey(
                " payment ", " " + NAMESPACE + " ", " " + ENVIRONMENT + " ");
        var normalized = key("payment");
        var scope = exactScope("payment");
        when(catalog.serviceScope(START, END, " payment ", " " + NAMESPACE + " ", " " + ENVIRONMENT + " "))
                .thenReturn(scope);
        when(catalog.read(scope, 1)).thenReturn(List.of(row("payment")));
        when(registry.matches(WORKSPACE, List.of("payment"))).thenReturn(Map.of());
        when(catalog.register(service("payment"))).thenReturn(44L);

        var results = registration.apply(new ApplyRequest(START, END,
                List.of(new Selection(service, null, List.of()))));

        assertEquals("created", results.getFirst().status());
        assertEquals(normalized, results.getFirst().service());
        assertEquals(44L, results.getFirst().entityId());
        verify(catalog).register(service("payment"));
    }

    @Test
    void canonicalDuplicateServiceSelectionsRejectBeforeTransactions() {
        var selections = List.of(
                new Selection(key("payment"), null, List.of()),
                new Selection(new ObservedServiceRegistrationService.ServiceKey(
                        " payment ", " " + NAMESPACE + " ", " " + ENVIRONMENT + " "), null, List.of()));

        var failure = assertThrows(ResponseStatusException.class,
                () -> registration.apply(new ApplyRequest(START, END, selections)));

        assertEquals(HttpStatus.BAD_REQUEST, failure.getStatusCode());
        verifyNoInteractions(catalog, registry, monitors, transactions);
    }

    @Test
    void rowFailuresReturnPerServiceOutcomesAndDoNotAbortLaterSelections() {
        var created = key("cart");
        var ambiguous = key("checkout");
        var missing = key("currency");
        var failed = key("email");
        var createdScope = exactScope("cart");
        var ambiguousScope = exactScope("checkout");
        var missingScope = exactScope("currency");
        var failedScope = exactScope("email");
        when(catalog.serviceScope(START, END, "cart", NAMESPACE, ENVIRONMENT)).thenReturn(createdScope);
        when(catalog.serviceScope(START, END, "checkout", NAMESPACE, ENVIRONMENT)).thenReturn(ambiguousScope);
        when(catalog.serviceScope(START, END, "currency", NAMESPACE, ENVIRONMENT)).thenReturn(missingScope);
        when(catalog.serviceScope(START, END, "email", NAMESPACE, ENVIRONMENT)).thenReturn(failedScope);
        when(catalog.read(createdScope, 1)).thenReturn(List.of(row("cart")));
        when(catalog.read(ambiguousScope, 1)).thenReturn(List.of(row("checkout")));
        when(catalog.read(missingScope, 1)).thenReturn(List.of());
        when(catalog.read(failedScope, 1)).thenReturn(List.of(row("email")));

        Map<ServiceAssignment.Key, List<ObserveEntity>> matching = new HashMap<>();
        matching.put(logical("checkout"), List.of(entity(1L, "checkout"), entity(2L, "checkout")));
        when(registry.matches(WORKSPACE, List.of("cart"))).thenReturn(Map.of());
        when(registry.matches(WORKSPACE, List.of("checkout"))).thenReturn(matching);
        when(registry.matches(WORKSPACE, List.of("email"))).thenReturn(Map.of());
        when(catalog.register(service("cart"))).thenReturn(100L);
        when(catalog.register(service("email"))).thenReturn(101L);
        doThrow(new IllegalStateException("monitor store failed"))
                .when(monitors).bindConfirmed(eq(service("email")), eq(101L), anyList());

        var results = registration.apply(new ApplyRequest(START, END, List.of(
                new Selection(created, null, List.of()),
                new Selection(ambiguous, null, List.of()),
                new Selection(missing, null, List.of()),
                new Selection(failed, null, List.of()))));

        assertEquals(List.of("created", "conflict", "missing", "unavailable"),
                results.stream().map(ObservedServiceRegistrationService.Result::status).toList());
        verify(transactions, times(3)).execute(any());
        verify(catalog, never()).register(service("checkout"));
    }

    @Test
    void retryReusesTheCreatedServiceAndDoesNotCreateItAgain() {
        var service = key("payment");
        var scope = exactScope("payment");
        when(catalog.serviceScope(START, END, "payment", NAMESPACE, ENVIRONMENT)).thenReturn(scope);
        when(catalog.read(scope, 1)).thenReturn(List.of(row("payment")));
        when(registry.matches(WORKSPACE, List.of("payment")))
                .thenReturn(Map.of())
                .thenReturn(Map.of(logical("payment"), List.of(entity(44L, "payment"))));
        when(catalog.register(service("payment"))).thenReturn(44L);

        var first = registration.apply(new ApplyRequest(START, END,
                List.of(new Selection(service, null, List.of()))));
        var retry = registration.apply(new ApplyRequest(START, END,
                List.of(new Selection(service, 44L, List.of()))));

        assertEquals("created", first.getFirst().status());
        assertEquals("registered", retry.getFirst().status());
        assertEquals(44L, retry.getFirst().entityId());
        verify(catalog, times(1)).register(service("payment"));
        verify(monitors, times(2)).bindConfirmed(eq(service("payment")), anyLong(), anyList());
    }

    @Test
    void applyUsesTheReviewedDeploymentEvenWhenNamespaceAndEnvironmentAreUnset() {
        var service = new ObservedServiceRegistrationService.ServiceKey("payment", null, null);
        var scope = new Scope(WORKSPACE, START, END, null, null, "payment", null);
        when(catalog.serviceScope(START, END, "payment", null, null)).thenReturn(scope);
        when(catalog.read(scope, 1)).thenReturn(List.of());

        var results = registration.apply(new ApplyRequest(START, END,
                List.of(new Selection(service, null, List.of()))));

        assertEquals("missing", results.getFirst().status());
        assertEquals(Scope.Selection.DEPLOYMENT, scope.selection());
        verify(catalog).serviceScope(START, END, "payment", null, null);
    }

    private Row row(String name) {
        return new Row(name, NAMESPACE, ENVIRONMENT, List.of("traces"), 1L, 0L, 1.0, 1.0);
    }

    private Row row(String name, String environment, List<String> signals) {
        return new Row(name, NAMESPACE, environment, signals, 1L, 0L, 1.0, 1.0);
    }

    private ObservedServiceRegistrationService.ServiceKey key(String name) {
        return new ObservedServiceRegistrationService.ServiceKey(name, NAMESPACE, ENVIRONMENT);
    }

    private ServiceAssignment.Key logical(String name) {
        return new ServiceAssignment.Key(WORKSPACE, NAMESPACE, name);
    }

    private ObservedService service(String name) {
        return new ObservedService(WORKSPACE, ENVIRONMENT, NAMESPACE, name);
    }

    private Scope exactScope(String name) {
        return new Scope(WORKSPACE, START, END, null, ENVIRONMENT, name, NAMESPACE);
    }

    private ObserveEntity entity(long id, String name) {
        return ObserveEntity.builder().id(id).type("service").name(name).namespace(NAMESPACE)
                .workspaceId(WORKSPACE).build();
    }
}
