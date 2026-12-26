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

package org.apache.hertzbeat.warehouse.repository;

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.TRACE_TABLE_NAME;
import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.literal;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.db.GreptimeQueryGuard;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeFrontendImpact.Filters;
import org.apache.hertzbeat.warehouse.repository.GreptimeFrontendImpact.IdentityCoverage;
import org.apache.hertzbeat.warehouse.repository.GreptimeFrontendImpact.Status;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.web.client.RestTemplate;
import tools.jackson.databind.json.JsonMapper;

/** Exercises the production query on native Greptime with a read-only VALUES source. */
@EnabledIfEnvironmentVariable(named = "HERTZBEAT_TEST_GREPTIME_HTTP", matches = ".+")
class GreptimeFrontendImpactNativeTest {
    private static final String JOURNEY = "L'achat \u5546\u54c1";
    private static final String OPERATION = "Confirmaci\u00f3n \u8ba2\u5355";
    private static final String PAGE = "/\u5546\u54c1/:product";
    private static final String TENANT = "trusted";
    private static final Scope SCOPE = new Scope(TENANT, 1000, 1010, null, "prod", "orders", "api");
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Test
    void unrelatedSiblingConflictPreservesUniqueAncestryAndWithholdsOnlyTheMalformedTraceSample() {
        var rows = new ArrayList<String>();
        rows.add(span(1, 1, 0, "INTERNAL", 985, 15, activity("Browse", "A", "failure")));
        rows.add(span(1, 2, 1, "CLIENT", 990, 10, Map.of("http.method", "GET", "usr.id", "private-one")));
        rows.add(span(1, 3, 2, "SERVER", 1000, 5, Map.of("http.response.status_code", 503)));
        rows.add(rows.getLast());
        rows.add(span(1, 4, 1, "CLIENT", 998, 2, Map.of("http.method", "GET", "user.id", "unrelated")));
        rows.add(span(1, 4, 1, "CLIENT", 998, 2, Map.of("http.method", "POST", "user.id", "other")));
        rows.add(span(1, 5, 4, "SERVER", 1001, 2, Map.of()));
        rows.add(span(1, 6, 8, "SERVER", 1002, 2, Map.of()));
        rows.add(span(1, 8, 6, "CLIENT", 1000, 2, Map.of("http.method", "GET")));
        try (var guard = guard()) {
            var result = source(rows, guard).read(SCOPE);
            var current = result.current();
            assertEquals(3, current.backendRequests());
            assertEquals(1, current.linkedBackendRequests());
            assertEquals(1, current.browserRequests());
            assertEquals(1, current.affectedBrowserRequests());
            assertEquals(new IdentityCoverage(1L, 1L, 1, 1), current.users());
            assertEquals(new IdentityCoverage(null, null, 0, 0), current.sessions());
            assertNull(result.sample());
            assertNull(result.pages().getFirst().sample());
            assertNull(result.actions().getFirst().sample());
        }
    }

    @Test
    void selectorsRoundTripNativeFacetsAndCompareDistinctMeasuredJourneysWithUnequalDenominators() {
        var rows = new ArrayList<String>();
        for (int trace = 1; trace <= 3; trace++) {
            boolean success = trace < 3;
            String name = success ? JOURNEY : "Browse catalog";
            rows.add(span(trace, 1, 0, "INTERNAL", 980, 30, Map.of("app.journey.name", name, "app.journey.id", "attempt-" + trace,
                    "app.journey.outcome", success ? "success" : "failure")));
            rows.add(span(trace, 2, 1, "INTERNAL", 981, 28, Map.of("app.journey.name", name, "app.journey.id", "attempt-" + trace,
                    "app.operation.name", OPERATION, "app.operation.outcome", success ? "success" : "failure", "app.page.route", PAGE)));
            rows.add(span(trace, 3, 2, "CLIENT", 990, trace * 10, Map.of("http.method", "GET", "usr.id", "private-user", "account.id", "private-account")));
            rows.add(span(trace, 4, 3, "SERVER", 1000 + trace, 2, Map.of("http.status_code", success ? 200 : 500)));
            rows.add(rows.getLast());
        }
        // Cross-tenant reuse of the same trace and span IDs contributes neither a conflict nor an extra identity.
        rows.add(span(1, 3, 2, "CLIENT", 990, 10, Map.of("http.method", "GET", "user.id", "other-tenant")).replace(literal(TENANT), "'elsewhere'"));
        rows.add(span(4, 1, 0, "CLIENT", 987, 5, Map.of("http.method", "GET")));
        rows.add(span(4, 2, 1, "SERVER", 999, 1, Map.of()));
        // One activity issues a second fetch; one browser request also has two selected backend descendants.
        rows.add(span(1, 5, 2, "CLIENT", 998, 10, Map.of("http.method", "GET")));
        rows.add(span(1, 6, 5, "SERVER", 1006, 2, Map.of("http.status_code", 200)));
        rows.add(span(1, 7, 5, "SERVER", 1008, 1, Map.of("http.status_code", 200)));
        try (var guard = guard()) {
            var source = source(rows, guard);
            var result = source.read(SCOPE);
            assertEquals(5, result.current().linkedBackendRequests());
            assertEquals(4, result.current().browserRequests());
            assertEquals(3, result.actions().getFirst().attempts());
            assertEquals(3, result.current().conversion().attempts());
            assertEquals(2.0 / 3, result.current().conversion().rate(), 1e-12);
            assertEquals(0.5, result.current().conversion().averageJourneyRate());
            assertEquals(2, result.current().conversion().measuredJourneys());
            assertEquals(1, result.previous().browserRequests());
            assertEquals(1000, result.previous().end());
            assertNull(result.previous().errorRate());
            assertEquals(new IdentityCoverage(1L, 1L, 3, 1), result.current().accounts());
            assertFalse(JSON.writeValueAsString(result).contains("private-"));
            String operation = result.facets().operations().getFirst();
            String view = result.facets().views().getFirst();
            assertEquals(OPERATION, operation);
            assertEquals(PAGE, view);
            for (String journey : result.facets().journeys()) {
                var filtered = source.read(SCOPE, new Filters(journey, operation, view));
                assertEquals(Status.OBSERVED, filtered.current().status());
                assertEquals(journey.equals(JOURNEY) ? 3 : 1, filtered.current().browserRequests());
                assertEquals(journey.equals(JOURNEY) ? 1.0 : 0.0, filtered.current().conversion().rate());
            }
        }
    }

    @Test
    void viableBranchKeepsCountsWhenAnotherBranchCycles() {
        var rows = List.of(span(1, 1, 0, "CLIENT", 990, 10, Map.of("http.method", "GET")),
                span(1, 2, 1, "SERVER", 1004, 2, Map.of()), span(1, 3, 4, "INTERNAL", 1004, 1, Map.of()),
                span(1, 4, 3, "INTERNAL", 1004, 1, Map.of()));
        try (var guard = guard()) {
            var result = source(rows, guard).read(SCOPE);
            assertEquals(1, result.current().browserRequests());
            assertNull(result.sample());
        }
    }

    @Test
    void incompleteAndNonStringAttributesCannotSubstantiateIdentityLatencyOrConversion() {
        var rows = List.of(span(1, 1, 0, "INTERNAL", 990, 10, Map.of("app.action.name", "Unknown outcome", "app.action.outcome", "pending",
                        "app.journey.name", "Browse", "app.journey.id", "journey-1")),
                span(1, 2, 1, "CLIENT", 995, -1, Map.of("user.id", 7, "session.id", true, "http.method", "GET",
                        "app.page.route", "/orders?user=7")), span(1, 3, 2, "SERVER", 1005, 2, Map.of()));
        try (var guard = guard()) {
            var result = source(rows, guard).read(SCOPE);
            var current = result.current();
            assertEquals(Status.OBSERVED, current.status());
            assertNull(current.users().distinct());
            assertNull(current.sessions().distinct());
            assertNull(current.frontendP95Ms());
            assertNull(current.errorRate());
            assertEquals(0, current.latencySamples());
            assertEquals(0, current.pageIdentifiedRequests());
            assertEquals(1, current.conversion().unknownOutcomes());
            assertNull(current.conversion().averageJourneyRate());
            assertEquals(1, result.actions().getFirst().unknownOutcomes());
            assertNull(result.sample());
        }
    }

    @Test
    void knownIdentityEmbeddedInDisplayLabelsRemainsPrivate() {
        var rows = List.of(span(1, 1, 0, "INTERNAL", 990, 20, Map.of("app.action.name", "Confirm private-account order",
                        "app.page.route", "/cart/private-user-checkout", "app.journey.name", "Pay private-session", "app.journey.id", "J-1")),
                span(1, 2, 1, "CLIENT", 995, 8, Map.of("http.method", "POST", "user.id", "private-user",
                        "account.id", "private-account", "session.id", "private-session")), span(1, 3, 2, "SERVER", 1000, 1, Map.of()));
        try (var guard = guard()) {
            var result = source(rows, guard).read(SCOPE);
            assertEquals(1L, result.current().users().distinct());
            assertFalse(JSON.writeValueAsString(result).contains("private-"));
        }
    }

    private static Map<String, Object> activity(String name, String id, String outcome) {
        return Map.of("app.journey.name", name, "app.journey.id", id, "app.journey.outcome", outcome,
                "app.action.name", "Read page", "app.action.outcome", outcome, "app.page.route", "/catalog");
    }

    private static GreptimeQueryGuard guard() {
        return new GreptimeQueryGuard(1, Duration.ofSeconds(20), Duration.ofSeconds(1));
    }

    private static GreptimeFrontendImpact source(List<String> rows, GreptimeQueryGuard guard) {
        var props = new GreptimeProperties(true, "", System.getenv("HERTZBEAT_TEST_GREPTIME_HTTP"), "public", null, null, null);
        var nativeExecutor = new GreptimeSqlQueryExecutor(props, new RestTemplate(), guard);
        var executor = mock(GreptimeSqlQueryExecutor.class);
        when(executor.executeStrict(anyString())).thenAnswer(call -> {
            String query = call.getArgument(0);
            String fixture = "WITH RECURSIVE fixture AS (" + nativeRows(rows) + "),";
            // The VALUES fixture supplies binary JSON directly. Persisted JSON2 root extraction is exercised by the OTLP replay.
            String statement = query.replace("CAST(json_get(span_attributes,'$') AS BYTEA) AS span_doc", "span_attributes AS span_doc")
                    .replace("CAST(json_get(resource_attributes,'$') AS BYTEA) AS resource_doc", "resource_attributes AS resource_doc");
            return nativeExecutor.executeStrict(statement.replace(TRACE_TABLE_NAME, "fixture").replace("WITH RECURSIVE ", fixture));
        });
        return new GreptimeFrontendImpact(executor);
    }

    private static String span(int trace, int span, int parent, String kind, int start, int duration, Map<String, Object> attributes) {
        return "('%032x','%016x','%016x',%s,%d,%d,%s,%s)".formatted(trace, span, parent, literal(kind), start, duration, literal(TENANT),
                literal(JSON.writeValueAsString(attributes)));
    }

    private static String nativeRows(List<String> rows) {
        return """
                SELECT to_timestamp_nanos(at_ms*1000000) AS timestamp,to_timestamp_nanos((at_ms+ms)*1000000) AS timestamp_end,
                    ms*1000000 AS duration_nano,NULLIF(parent_id,'0000000000000000') AS parent_span_id,trace_id,span_id,kind AS span_kind,'request' AS span_name,
                    'UNSET' AS span_status_code,'' AS span_status_message,'' AS trace_state,'fixture' AS scope_name,'' AS scope_version,
                    CASE WHEN kind='SERVER' THEN 'orders' ELSE 'storefront' END AS service_name,
                    parse_json('{}') AS scope_attributes,parse_json('[]') AS span_events,parse_json('[]') AS span_links,
                    parse_json(attrs) AS span_attributes,parse_json(concat('{"hertzbeat.workspace_id":"',tenant,'","service.namespace":"',
                        CASE WHEN kind='SERVER' THEN 'api' ELSE 'web' END,'","deployment.environment.name":"prod","telemetry.sdk.language":"',
                        CASE WHEN kind='SERVER' THEN 'java' ELSE 'webjs' END,'"}')) AS resource_attributes
                FROM (VALUES """ + " " + String.join(",", rows) + ") t(trace_id,span_id,parent_id,kind,at_ms,ms,tenant,attrs)";
    }
}
