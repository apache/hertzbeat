/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.traces.service.impl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.dto.trace.TraceAnalytics;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.ObservabilityWorkspaceQueryGateway;
import org.apache.hertzbeat.observability.traces.dto.TraceOperationQuery;
import org.apache.hertzbeat.observability.traces.dto.TraceOperationQueryDecoder;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import tools.jackson.databind.json.JsonMapper;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

class TraceOperationSetExecutionTest {
    private List<Map<String, Object>> rows;
    private final List<Object[]> calls = new ArrayList<>();
    private ObservabilityWorkspaceQueryGateway gateway;
    private EntityTraceQueryServiceImpl service;

    @BeforeEach
    void setup() {
        AuthTokenRequestContext.bindWorkspaceId("team-a");
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("team-a");
        gateway = mock(ObservabilityWorkspaceQueryGateway.class);
        var repository =
                mock(
                        TraceQueryRepository.class,
                        invocation -> {
                            if (invocation.getMethod().getName().startsWith("queryRecentTraceRows")
                                    || invocation.getMethod().getName().equals("queryTraceRows")) {
                                calls.add(invocation.getArguments());
                                return rows;
                            }
                            throw new AssertionError(
                                    "Unexpected native query: " + invocation.getMethod());
                        });
        service = new EntityTraceQueryServiceImpl(repository, gateway);
        rows =
                List.of(
                        row(
                                "trace-a",
                                "root-a",
                                "A",
                                "checkout",
                                Map.of(),
                                Map.of("span.name", "B")));
    }

    @AfterEach
    void clear() {
        AuthTokenRequestContext.clear();
    }

    private Map<String, Object> row(
            String trace,
            String span,
            String operation,
            String serviceName,
            Map<String, String> resources,
            Map<String, String> attributes) {
        var row = new HashMap<String, Object>();
        row.put("trace_id", trace);
        row.put("span_id", span);
        row.put("span_name", operation);
        row.put("service_name", serviceName);
        row.put("span_status_code", "OK");
        row.put("duration_nano", 100L);
        row.put("timestamp", Timestamp.from(Instant.ofEpochMilli(1500)));
        row.put("resource_attributes.hertzbeat.workspace_id", "team-a");
        resources.forEach((key, value) -> row.put("resource_attributes." + key, value));
        attributes.forEach((key, value) -> row.put("span_attributes." + key, value));
        return row;
    }

    private TraceOperationQuery query(
            String shape,
            String population,
            String match,
            List<String> names,
            Map<String, Object> scope,
            Map<String, Object> options) {
        var wire = new HashMap<String, Object>();
        wire.put("contract", TraceOperationQuery.CONTRACT);
        wire.put("requestId", "execution-1");
        wire.put("shape", shape);
        wire.put("population", population);
        wire.put("window", Map.of("start", 1000, "end", 2000, "endExclusive", true));
        wire.put("scope", scope);
        wire.put("options", options);
        if (match != null) {
            wire.put("operationSet", Map.of("match", match, "values", names));
        }
        return TraceOperationQueryDecoder.decode(
                JsonMapper.builder().build().writeValueAsBytes(wire));
    }

    private TraceOperationQuery.Result run(
            String shape, String match, List<String> names, Map<String, Object> scope) {
        return service.queryOperationSet(
                query(
                        shape,
                        "spans".equals(shape) ? "matched_spans" : "matched_traces",
                        match,
                        names,
                        scope,
                        List.of("facets", "groups").contains(shape)
                                ? Map.of("field", "operationName")
                                : Map.of()));
    }

    private long total(TraceOperationQuery.Result result) {
        assertEquals("ready", result.evidence().state());
        assertNotNull(result.applied());
        assertEquals("bounded", result.evidence().coverage().mode());
        assertEquals(result.evidence().coverage(), result.applied().coverage());
        assertEquals(result.evidence().window(), result.applied().window());
        assertEquals(result.evidence().population(), result.applied().population());
        return switch (result.evidence().data()) {
            case TraceOperationQuery.ListData d -> d.totalElements();
            case TraceAnalytics.SpanPage d -> d.totalElements();
            case TraceAnalytics.Histogram d -> d.totalCount();
            case TraceAnalytics.Facets d -> d.totalCount();
            case TraceAnalytics.Groups d -> d.totalCount();
            default -> throw new AssertionError("Unknown output");
        };
    }

    @Test
    void selectsThePhysicalSpanBeforeTheRowLimitAndKeepsCollidingTraceIdsDistinct() {
        String selected = "11aa22bb33cc44dd";
        rows = List.of(row("trace-a", selected, "A", "checkout", Map.of(), Map.of()),
                row("trace-b", selected, "B", "inventory", Map.of(), Map.of()),
                row("trace-c", "abcdef1234567890", "C", "unrelated", Map.of(), Map.of()));
        var result = run("list", null, List.of(), Map.of("spanId", selected));
        assertEquals(2, total(result));
        assertEquals(selected, result.applied().effectiveScope().get("spanId"));
        var scope = (TraceQueryRepository.TraceRowQuery) calls.getFirst()[0];
        assertEquals(selected, scope.spanId());
        assertEquals("team-a", scope.workspaceId());
        assertEquals(1000L, scope.start());
        assertEquals(2000L, scope.end());
    }

    @Test
    void physicalIdentityOverridesOnlyTypedSelectionAndAllFiveOutputs() {
        for (String shape : List.of("list", "spans", "histogram", "facets", "groups")) {
            var selected =
                    run(
                            shape,
                            "include",
                            List.of("A"),
                            Map.of("attributeFilter", "span.name IN (\"B\")"));
            assertEquals(1, total(selected));
            assertEquals(
                    "physical.span_name", selected.applied().operationIdentity().get("source"));
            assertEquals(List.of("A"), selected.applied().operationSet().get("values"));
            assertEquals(0, total(run(shape, "include", List.of("B"), Map.of())));
            assertEquals(
                    0,
                    total(
                            run(
                                    shape,
                                    "include",
                                    List.of("A"),
                                    Map.of("attributeFilter", "span.name IN (\"A\")"))));
            assertEquals(1, total(run(shape, "exclude", List.of("B"), Map.of())));
            assertEquals(0, total(run(shape, "exclude", List.of("A"), Map.of())));
        }
        assertEquals(
                "A",
                ((TraceAnalytics.Facets) run("facets", null, null, Map.of()).evidence().data())
                        .values()
                        .getFirst()
                        .value());
        assertEquals(
                "A",
                ((TraceAnalytics.Groups) run("groups", null, null, Map.of()).evidence().data())
                        .groups()
                        .getFirst()
                        .value());
        assertEquals(
                "A",
                ((TraceAnalytics.SpanPage) run("spans", null, null, Map.of()).evidence().data())
                        .content()
                        .getFirst()
                        .operationName());
    }

    @Test
    void literalWhitespaceUnicodePunctuationAndAliasesAreIndependent() {
        var literals =
                List.of(
                        " A ",
                        " ",
                        "a",
                        "A,B",
                        "O'Reilly",
                        "a\\b",
                        "__hz_exists__",
                        "\u00e9",
                        "e\u0301",
                        "\uD83D\uDE80",
                        "A\"B");
        rows = new ArrayList<>();
        int i = 0;
        for (String literal : literals) {
            rows.add(
                    row(
                            "trace-" + i,
                            "span-" + i++,
                            literal,
                            "checkout",
                            Map.of(),
                            Map.of("span_name", "wrong")));
        }
        for (String literal : literals) {
            assertEquals(1, total(run("spans", "include", List.of(literal), Map.of())));
            var page =
                    (TraceAnalytics.SpanPage)
                            run("spans", "include", List.of(literal), Map.of()).evidence().data();
            assertEquals(literal, page.content().getFirst().operationName());
        }
        assertEquals(0, total(run("spans", "include", List.of("A"), Map.of())));
    }

    @Test
    void missingPhysicalIdentityNeverUsesLegacyNameFallbackAndClearKeepsReceipt() {
        var missing =
                row(
                        "trace-missing",
                        "span-missing",
                        null,
                        "checkout",
                        Map.of(),
                        Map.of("span.name", "A"));
        missing.put("name", "A");
        rows =
                List.of(
                        missing,
                        row("trace-empty", "span-empty", "", "checkout", Map.of(), Map.of()));
        assertEquals(0, total(run("spans", "include", List.of("A"), Map.of())));
        assertEquals(2, total(run("spans", "exclude", List.of("A"), Map.of())));
        var clear = run("facets", null, null, Map.of());
        assertEquals(2, total(clear));
        assertNull(clear.applied().operationSet());
        assertEquals(2, ((TraceAnalytics.Facets) clear.evidence().data()).missingCount());
        assertTrue(((TraceAnalytics.Facets) clear.evidence().data()).values().isEmpty());
    }

    @Test
    void allFixedPredicatesAndOperationMustMatchTheSameSpan() {
        rows =
                List.of(
                        row(
                                "cross",
                                "scope-only",
                                "B",
                                "checkout",
                                Map.of(
                                        "service.instance.id",
                                        "i-a",
                                        "hertzbeat.collector.id",
                                        "c-a",
                                        "hertzbeat.entity_type",
                                        "service"),
                                Map.of("http.route", "/cart")),
                        row(
                                "cross",
                                "op-only",
                                "A",
                                "checkout",
                                Map.of(
                                        "service.instance.id",
                                        "i-b",
                                        "hertzbeat.collector.id",
                                        "c-b",
                                        "hertzbeat.entity_type",
                                        "host"),
                                Map.of("http.route", "/other")),
                        row(
                                "valid",
                                "matching",
                                "A",
                                "checkout",
                                Map.of(
                                        "service.instance.id",
                                        "i-a",
                                        "hertzbeat.collector.id",
                                        "c-a",
                                        "hertzbeat.entity_type",
                                        "service"),
                                Map.of("http.route", "/cart")),
                        row(
                                "foreign",
                                "workspace-conflict",
                                "A",
                                "checkout",
                                Map.of(
                                        "hertzbeat.workspace_id",
                                        "team-b",
                                        "service.instance.id",
                                        "i-a",
                                        "hertzbeat.collector.id",
                                        "c-a",
                                        "hertzbeat.entity_type",
                                        "service"),
                                Map.of("http.route", "/cart")));
        var scope =
                Map.<String, Object>of(
                        "entityType",
                        "service",
                        "instance",
                        "i-a",
                        "collectorId",
                        "c-a",
                        "endpoint",
                        "/cart");
        for (String shape : List.of("list", "spans", "facets", "groups", "histogram")) {
            var result = run(shape, "include", List.of("A"), scope);
            assertEquals(1, total(result));
            assertEquals("team-a", result.applied().effectiveScope().get("workspaceId"));
            assertTrue(
                    result.applied()
                            .effectiveScope()
                            .get("attributeIncludes")
                            .toString()
                            .contains("/cart"));
        }
        var call = calls.getFirst();
        var pushed = (TraceQueryRepository.TraceRowQuery) call[0];
        assertEquals("team-a", pushed.workspaceId());
        assertNull(pushed.operationName());
        assertEquals(1501, call[1]);
        for (String name : List.of("instance", "collectorId", "endpoint", "entityType")) {
            var conflict = new HashMap<String, Object>(scope);
            conflict.put(name, name.equals("endpoint") ? "/impossible" : "impossible");
            assertEquals(0, total(run("list", "include", List.of("A"), conflict)));
        }
    }

    @Test
    void missingEntityReturnsAuthorizedEmptyAndCanonicalEntityOverridesRequestedService() {
        when(gateway.findEntityById("team-a", 9L)).thenReturn(Optional.empty());
        assertEquals(0, total(run("list", "include", List.of("A"), Map.of("entityId", 9L))));
        assertTrue(calls.isEmpty());
        var entity = ObserveEntity.builder().id(9L).type("service").name("checkout").build();
        when(gateway.findEntityById("team-a", 9L)).thenReturn(Optional.of(entity));
        when(gateway.findIdentitiesByEntityId("team-a", 9L))
                .thenReturn(
                        List.of(
                                EntityIdentity.builder()
                                        .identityKey("service.name")
                                        .identityValue("checkout")
                                        .build()));
        rows =
                List.of(
                        row("valid", "match", "A", "checkout", Map.of(), Map.of()),
                        row("foreign", "wrong-service", "A", "other", Map.of(), Map.of()));
        var result =
                run(
                        "list",
                        "include",
                        List.of("A"),
                        Map.of("entityId", 9L, "serviceName", "other"));
        assertEquals(1, total(result));
        assertEquals("checkout", result.applied().effectiveScope().get("serviceName"));
    }

    @Test
    void paginationFollowsFilteringAndRootMetadataRemainsTruthful() {
        var root = row("trace-root", "root", "B", "checkout", Map.of(), Map.of());
        var child = row("trace-root", "child", "A", "checkout", Map.of(), Map.of());
        child.put("parent_span_id", "root");
        rows =
                List.of(
                        root,
                        child,
                        row("trace-other", "root-other", "B", "checkout", Map.of(), Map.of()));
        var result =
                service.queryOperationSet(
                        query(
                                "list",
                                "matched_traces",
                                "include",
                                List.of("A"),
                                Map.of(),
                                Map.of("pageSize", 1)));
        assertEquals(1, total(result));
        var data = (TraceOperationQuery.ListData) result.evidence().data();
        assertEquals("B", data.content().getFirst().getRootSpanName());
        assertEquals(
                Map.of("pageSize", 1, "pageIndex", 0, "sort", "newest"),
                result.applied().options());
        var emptyPage =
                service.queryOperationSet(
                        query(
                                "list",
                                "matched_traces",
                                "include",
                                List.of("A"),
                                Map.of(),
                                Map.of("pageIndex", 1)));
        assertEquals(1, total(emptyPage));
        assertTrue(
                ((TraceOperationQuery.ListData) emptyPage.evidence().data()).content().isEmpty());
    }

    @Test
    void countsBothPopulationsAndErrorsOnlyWithinMatchingMembers() {
        var a = row("multi", "a", "A", "checkout", Map.of(), Map.of());
        var b = row("multi", "b", "A", "checkout", Map.of(), Map.of());
        b.put("parent_span_id", "a");
        var unrelated = row("multi", "error", "B", "checkout", Map.of(), Map.of());
        unrelated.put("span_status_code", "ERROR");
        rows = List.of(a, b, unrelated);
        for (String shape : List.of("histogram", "facets", "groups"))
            for (String population : List.of("matched_spans", "matched_traces")) {
                var options =
                        shape.equals("histogram")
                                ? Map.<String, Object>of()
                                : Map.<String, Object>of("field", "operationName");
                assertEquals(
                        population.equals("matched_spans") ? 2 : 1,
                        total(
                                service.queryOperationSet(
                                        query(
                                                shape,
                                                population,
                                                "include",
                                                List.of("A"),
                                                Map.of(),
                                                options))));
                assertEquals(
                        0,
                        total(
                                service.queryOperationSet(
                                        query(
                                                shape,
                                                population,
                                                "include",
                                                List.of("A"),
                                                Map.of("errorOnly", true),
                                                options))));
            }
    }

    @Test
    void limitPlusOneDoesNotLeakLastRowAndSuccessfulEmptyIsBounded() {
        rows = new ArrayList<>();
        for (int i = 0; i < 1501; i++) {
            rows.add(
                    row("t-" + i, "s-" + i, i == 1500 ? "A" : "B", "checkout", Map.of(), Map.of()));
        }
        var result = run("facets", "include", List.of("A"), Map.of());
        assertEquals(0, total(result));
        assertEquals(1500, result.evidence().coverage().scannedRows());
        assertTrue(result.evidence().coverage().truncated());
        rows = List.of();
        result = run("facets", "include", List.of("A"), Map.of());
        assertEquals(0, total(result));
        assertEquals(0, result.evidence().coverage().scannedRows());
        assertFalse(result.evidence().coverage().truncated());
    }

    @Test
    void malformedRowsAndUnavailableStorageCarryNoSuccessfulAcknowledgement() {
        rows.getFirst().put("span_name", 123);
        var result = run("list", "include", List.of("A"), Map.of());
        assertEquals("unavailable", result.evidence().state());
        assertNull(result.applied());
        assertNull(result.evidence().data());
        assertNull(result.evidence().coverage());
        rows = null;
        assertNull(run("spans", null, null, Map.of()).applied());
    }

    @Test
    void requestContextIsMandatoryAndCannotBeReplacedByAuthorizedWorkspaceOnly() {
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId(null);
        assertThrows(
                IllegalArgumentException.class,
                () -> run("list", "include", List.of("A"), Map.of()));
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("team-b");
        assertThrows(
                IllegalArgumentException.class,
                () -> run("list", "include", List.of("A"), Map.of()));
        assertTrue(calls.isEmpty());
    }

    @Test
    void validCustomEntityTypesAndExistingDuplicateScopeGuardsAreRetained() {
        rows =
                List.of(
                        row(
                                "custom",
                                "custom-span",
                                "A",
                                "checkout",
                                Map.of("hertzbeat.entity_type", "custom.service"),
                                Map.of()));
        assertEquals(
                1,
                total(
                        run(
                                "list",
                                "include",
                                List.of("A"),
                                Map.of("entityType", " custom.service "))));
        assertEquals(
                0, total(run("list", "include", List.of("A"), Map.of("entityType", "service"))));
        for (var conflict :
                List.of(
                        Map.<String, Object>of(
                                "instance", "i-a", "resourceFilter", "service.instance.id=\"i-b\""),
                        Map.<String, Object>of(
                                "collectorId",
                                "c-a",
                                "resourceFilter",
                                "hertzbeat.collector.id=\"c-b\""),
                        Map.<String, Object>of(
                                "endpoint", "/cart", "attributeFilter", "http.route=\"/other\""))) {
            assertThrows(
                    IllegalArgumentException.class,
                    () -> run("list", "include", List.of("A"), conflict));
        }
    }

    @Test
    void fixedEntityTypeCannotBeBypassedByAnUnrelatedRawString() {
        rows =
                List.of(
                        row(
                                "host",
                                "host-a",
                                "A",
                                "checkout",
                                Map.of(
                                        "hertzbeat.entity_type",
                                        "host",
                                        "host.note",
                                        "hertzbeat.entity_type"),
                                Map.of()));
        for (String shape : List.of("list", "spans", "facets", "groups", "histogram")) {
            var result =
                    run(
                            shape,
                            "include",
                            List.of("A"),
                            Map.of(
                                    "entityType",
                                    "service",
                                    "resourceFilter",
                                    "host.note=\"hertzbeat.entity_type\""));
            assertEquals(0, total(result));
            assertEquals("service", result.applied().effectiveScope().get("entityType"));
        }
    }

    @Test
    void fixedEntityTypeConjoinsWithConflictingRawTypeOnTheSameSpanWithoutEntityId() {
        rows =
                List.of(
                        row(
                                "cross",
                                "host-a",
                                "A",
                                "checkout",
                                Map.of("hertzbeat.entity_type", "host"),
                                Map.of()),
                        row(
                                "cross",
                                "service-b",
                                "B",
                                "checkout",
                                Map.of("hertzbeat.entity_type", "service"),
                                Map.of()));
        for (String shape : List.of("list", "spans", "facets", "groups", "histogram")) {
            var result =
                    run(
                            shape,
                            "include",
                            List.of("A"),
                            Map.of(
                                    "entityType",
                                    "service",
                                    "resourceFilter",
                                    "hertzbeat.entity_type=\"host\""));
            assertEquals(0, total(result));
            assertEquals("service", result.applied().effectiveScope().get("entityType"));
            assertEquals(
                    0, total(run(shape, "include", List.of("A"), Map.of("entityType", "service"))));
        }
        rows =
                List.of(
                        row(
                                "valid",
                                "service-a",
                                "A",
                                "checkout",
                                Map.of(
                                        "hertzbeat.entity_type",
                                        "service",
                                        "host.note",
                                        "hertzbeat.entity_type"),
                                Map.of()));
        for (String shape : List.of("list", "spans", "facets", "groups", "histogram")) {
            assertEquals(
                    1,
                    total(
                            run(
                                    shape,
                                    "include",
                                    List.of("A"),
                                    Map.of(
                                            "entityType",
                                            "service",
                                            "resourceFilter",
                                            "host.note=\"hertzbeat.entity_type\""))));
        }
    }

    @Test
    void fixedInstanceCannotBeWidenedByEscapedQuoteParsingDifferences() {
        String rawValue = "a" + (char) 92 + (char) 34 + "b";
        String rawFilter =
                "host.note="
                        + (char) 34
                        + rawValue
                        + (char) 34
                        + " AND service.instance.id="
                        + (char) 34
                        + "i-b"
                        + (char) 34;
        rows =
                List.of(
                        row(
                                "wrong-instance",
                                "span-a",
                                "A",
                                "checkout",
                                Map.of("service.instance.id", "i-b", "host.note", rawValue),
                                Map.of()));
        for (String shape : List.of("list", "spans", "facets", "groups", "histogram")) {
            var result =
                    run(
                            shape,
                            "include",
                            List.of("A"),
                            Map.of("instance", "i-a", "resourceFilter", rawFilter));
            assertEquals(0, total(result));
            assertEquals("i-a", result.applied().effectiveScope().get("instance"));
        }
    }

    @Test
    void fixedEndpointCannotBeWidenedByEscapedQuoteParsingDifferences() {
        String rawValue = "a" + (char) 92 + (char) 34 + "b";
        String rawFilter =
                "dummy="
                        + (char) 34
                        + rawValue
                        + (char) 34
                        + " AND http.route="
                        + (char) 34
                        + "/other"
                        + (char) 34;
        rows =
                List.of(
                        row(
                                "wrong-endpoint",
                                "span-a",
                                "A",
                                "checkout",
                                Map.of(),
                                Map.of("http.route", "/other", "dummy", rawValue)));
        for (String shape : List.of("list", "spans", "facets", "groups", "histogram")) {
            var result =
                    run(
                            shape,
                            "include",
                            List.of("A"),
                            Map.of("endpoint", "/cart", "attributeFilter", rawFilter));
            assertEquals(0, total(result));
            assertEquals("/cart", result.applied().effectiveScope().get("endpoint"));
        }
    }

    @Test
    void independentFixedSelectorsPreserveCaseAndRejectMissingFields() {
        rows =
                List.of(
                        row(
                                "case",
                                "span-a",
                                "A",
                                "checkout",
                                Map.of(
                                        "hertzbeat.entity_type",
                                        "Custom.Service",
                                        "hertzbeat.collector.id",
                                        "Collector-A",
                                        "service.instance.id",
                                        "Instance-A"),
                                Map.of("http.route", "/Cart")));
        var scope =
                Map.<String, Object>of(
                        "entityType",
                        "Custom.Service",
                        "collectorId",
                        "Collector-A",
                        "instance",
                        "Instance-A",
                        "endpoint",
                        "/Cart");
        for (String shape : List.of("list", "spans", "facets", "groups", "histogram")) {
            var result = run(shape, "include", List.of("A"), scope);
            assertEquals(1, total(result));
            assertEquals("Custom.Service", result.applied().effectiveScope().get("entityType"));
            assertEquals("Collector-A", result.applied().effectiveScope().get("collectorId"));
        }
        rows = List.of(row("missing", "span-a", "A", "checkout", Map.of(), Map.of()));
        assertEquals(0, total(run("spans", "include", List.of("A"), scope)));
    }
}
