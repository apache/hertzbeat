/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

package org.apache.hertzbeat.warehouse.repository;

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.TRACE_TABLE_NAME;
import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.literal;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.warehouse.db.GreptimeQueryGuard;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.web.client.RestTemplate;

/** Executes the service map SQL on Greptime without writing to the configured database. */
@EnabledIfEnvironmentVariable(named = "HERTZBEAT_TEST_GREPTIME_HTTP", matches = ".+")
class GreptimeServiceMapNativeTest {

    @Test
    void historyIncludesRemoteParentsAndLinkedProducersButNeverTheirOtherTenantCopies() {
        String client = span(1, 1, 0, "CLIENT", "frontend", 980, "{}", "[]");
        String server = span(1, 2, 1, "SERVER", "checkout", 1003, "{}", "[]");
        String link = "{\"trace_id\":\"%032x\",\"span_id\":\"%016x\"}".formatted(2, 3);
        String sender = span(2, 3, 0, "PRODUCER", "publisher", 850, "{}", "[]");
        String receiver = span(3, 4, 0, "CONSUMER", "worker", 1005, "{}", "[" + link + "," + link + "]");
        String peer = span(4, 5, 0, "CLIENT", "checkout", 1008, "{\"db.system\":\"redis\",\"db.namespace\":\"cart\"}", "[]");
        // A later child outside the visible window still suppresses the redundant inferred dependency.
        String outbound = span(5, 6, 0, "CLIENT", "checkout", 1009, "{\"peer.service\":\"later\"}", "[]");
        String later = span(5, 7, 6, "SERVER", "later", 1030, "{}", "[]");
        try (var guard = guard()) {
            var executor = fixture(guard, List.of(client, server, server, sender, receiver, peer, outbound, later,
                    client.replace("'shop'", "'other'").replace("'frontend'", "'foreign'")));
            var beans = new DefaultListableBeanFactory();
            beans.registerSingleton("sql", executor);
            var repository = new GreptimeTraceQueryRepository(beans.getBeanProvider(GreptimeSqlQueryExecutor.class), null, null);
            var page = repository.serviceGraphPage(1000, 1010, null, "shop", null, true, "");
            assertNull(page.nextKey());
            // The same query is used if backfills keep changing or more than 256 traces cross the boundary.
            var complete = GreptimeCallScope.general("shop", 1000L, 1010L);
            var calls = executor.executeStrict(complete.spans() + complete.reported()
                    + " SELECT source_service_name,target_service_name FROM reported");
            assertEquals(Set.of("frontend:checkout", "publisher:worker"), calls.stream()
                    .map(row -> row.get("source_service_name") + ":" + row.get("target_service_name")).collect(Collectors.toSet()));
            assertEquals(3, page.rows().size());
            assertEquals(Set.of("frontend:checkout", "publisher:worker", "checkout:cart"), page.rows().stream()
                    .map(row -> row.get("source_service_name") + ":" + row.get("target_service_name")).collect(Collectors.toSet()));
            for (var row : page.rows()) {
                assertEquals(1, ((Number) row.get("request_count")).longValue());
            }
        }
    }

    @Test
    void completeFallbackCountsPhysicalLinkedProducersButNotUnrelatedHistory() {
        String link = "[{\"trace_id\":\"%032x\",\"span_id\":\"%016x\"}]".formatted(2, 3);
        String consumer = span(1, 1, 0, "CONSUMER", "worker", 1005, "{}", link);
        String unrelated = span(3, 2, 0, "SERVER", "unrelated", 900, "{}", "[]");
        String producer = span(2, 3, 0, "PRODUCER", "publisher", 850, "{}", "[]");
        // Re-deliveries of one span are physical input until the ranking step.
        String rows = nativeRows(List.of(consumer, unrelated)) + " UNION ALL SELECT p.* FROM ("
                + nativeRows(List.of(producer)) + ") p CROSS JOIN generate_series(1, %d)";
        var scope = GreptimeCallScope.general("shop", 1000L, 1010L);
        try (var guard = guard()) {
            scope.checkExpandedBudget(fixture(guard, rows.formatted(249_999))::executeStrict);
            var overflow = fixture(guard, rows.formatted(250_000));
            assertThrows(TelemetryStorageUnavailableException.class, () -> scope.checkExpandedBudget(overflow::executeStrict));
        }
    }

    @Test
    void endpointFlowLooksUpConcreteSampleIdsWithinTheWorkspace() {
        var client = span(1, 1, 0, "CLIENT", "frontend", 980, "{}", "[]");
        var server = span(1, 2, 1, "SERVER", "checkout", 1003, "{}", "[]");
        var second = span(2, 3, 0, "SERVER", "checkout", 1005, "{}", "[]");
        try (var guard = guard()) {
            var executor = fixture(guard, List.of(client, server, second, server.replace("'shop'", "'other'").replace("'checkout'", "'foreign'")));
            var first = new GreptimeServiceObservationRepository.RequestSample("%032x".formatted(1), "%016x".formatted(2), 1003L);
            var last = new GreptimeServiceObservationRepository.RequestSample("%032x".formatted(2), "%016x".formatted(3), 1005L);
            var samples = new GreptimeServiceObservationRepository.RequestSamples(2, 1, List.of(first, last));
            var flow = GreptimeEndpointFlow.read(executor, "shop", samples);
            assertEquals(2, flow.flows().size());
            for (var invocation : flow.flows()) {
                assertEquals("checkout", invocation.visits().get(invocation.center()).at().service());
            }
        }
    }

    @Test
    void mapKeepsOneArrivalPerInputAndOneWinnerPerIdentity() {
        String attrs = "{\"hertzbeat.normalization.integration.input_hash\":\"hash\",\"hertzbeat.normalization.integration.observed_at\":\"1\"}";
        String stamped = span(11, 1, 0, "SERVER", "original", 1001, attrs, "[]");
        String renamed = span(11, 1, 0, "SERVER", "alias", 1001, attrs.replace("\"1\"", "\"2\""), "[]");
        String ordinary = span(12, 1, 0, "SERVER", "ordinary", 1003, "{}", "[]");
        String newer = span(12, 1, 0, "SERVER", "winner", 1004, "{}", "[]");
        try (var guard = guard()) {
            var executor = fixture(guard, List.of(stamped, renamed, ordinary, ordinary, newer, newer.replace("'shop'", "'other'")));
            var rows = new GreptimeServiceObservationRepository(executor).findTraced(
                    new GreptimeServiceObservationRepository.Scope("shop", 1000, 1010, null, null, null, null), 501, true);
            assertEquals(List.of("original", "winner"), rows.stream().map(GreptimeServiceObservationRepository.Row::name).toList());
            assertEquals(List.of(1L, 1L), rows.stream().map(GreptimeServiceObservationRepository.Row::requests).toList());
        }
    }

    @Test
    void endpointFlowAndDependenciesResolveCrossWindowParentsWithinWorkspace() {
        String parent = span(1, 1, 0, "CLIENT", "checkout", 980, "{}", "[]");
        String child = span(1, 2, 1, "SERVER", "payment", 1003, "{}", "[]");
        String foreign = span(1, 1, 0, "CLIENT", "other-service", 1004, "{}", "[]").replace("'shop'", "'other'");
        try (var guard = guard()) {
            var repository = new GreptimeServiceObservationRepository(fixture(guard, List.of(parent, child, foreign)));
            var scope = new GreptimeServiceObservationRepository.Scope("shop", 1000, 1010, null, null, "payment", null);
            String trace = "%032x".formatted(1);
            String span = "%016x".formatted(2);
            var flow = repository.endpointFlow(scope, trace, span);
            assertEquals(1, flow.requests());
            assertEquals(1, flow.flows().size());
            assertEquals(List.of("checkout", "payment"), flow.flows().getFirst().visits().stream().map(visit -> visit.at().service()).toList());
            var upstream = repository.endpointDependencies(scope, trace, span, GreptimeEndpointDependencies.Direction.upstream, 0);
            assertEquals(List.of("checkout"), upstream.rows().stream().map(GreptimeEndpointDependencies.Relation::service).toList());
        }
    }

    private static GreptimeQueryGuard guard() {
        return new GreptimeQueryGuard(1, Duration.ofSeconds(20), Duration.ofSeconds(1));
    }

    private static GreptimeSqlQueryExecutor fixture(GreptimeQueryGuard guard, List<String> rows) {
        return fixture(guard, nativeRows(rows));
    }

    private static GreptimeSqlQueryExecutor fixture(GreptimeQueryGuard guard, String input) {
        var props = new GreptimeProperties(true, "", System.getenv("HERTZBEAT_TEST_GREPTIME_HTTP"), "public", null, null, null);
        var nativeExecutor = new GreptimeSqlQueryExecutor(props, new RestTemplate(), guard);
        var executor = mock(GreptimeSqlQueryExecutor.class);
        when(executor.executeStrict(anyString())).thenAnswer(call -> {
            String query = call.getArgument(0);
            if (query.contains("information_schema.columns")) {
                return List.of(Map.of("table_name", TRACE_TABLE_NAME, "column_name", "resource_attributes"));
            }
            // The read-only fixture provides binary JSON directly in place of JSON2 root projections.
            String statement = query.replace("CAST(json_get(span_attributes,'$') AS BYTEA) AS span_attributes", "span_attributes")
                    .replace("CAST(json_get(resource_attributes,'$') AS BYTEA) AS resource_attributes", "resource_attributes")
                    .replace(TRACE_TABLE_NAME, "fixture");
            String prefix = "WITH RECURSIVE fixture AS (" + input + ")";
            if (statement.startsWith("WITH ")) {
                return nativeExecutor.executeStrict(prefix + "," + statement.replaceFirst("^WITH (?:RECURSIVE )?", ""));
            }
            return nativeExecutor.executeStrict(prefix + " " + statement);
        });
        return executor;
    }

    private static String span(int trace, int id, int parent, String kind, String name, int start, String attributes, String links) {
        return "('%032x','%016x','%016x',%s,%s,%d,'shop',%s,%s)".formatted(
                trace, id, parent, literal(kind), literal(name), start, literal(attributes), literal(links));
    }

    private static String nativeRows(List<String> rows) {
        return """
                SELECT to_timestamp_nanos(at_ms*1000000) AS timestamp,to_timestamp_nanos((at_ms+1)*1000000) AS timestamp_end,
                    1000000 AS duration_nano,NULLIF(parent_id,'0000000000000000') AS parent_span_id,trace_id,span_id,kind AS span_kind,'request' AS span_name,
                    'UNSET' AS span_status_code,'' AS span_status_message,'' AS trace_state,'fixture' AS scope_name,'' AS scope_version,
                    svc AS service_name,parse_json('{}') AS scope_attributes,parse_json('[]') AS span_events,parse_json(links) AS span_links,
                    parse_json(attrs) AS span_attributes,parse_json(concat('{"hertzbeat.workspace_id":"',tenant,'"}')) AS resource_attributes
                FROM (VALUES """ + " " + String.join(",", rows) + ") t(trace_id,span_id,parent_id,kind,svc,at_ms,tenant,attrs,links)";
    }
}
