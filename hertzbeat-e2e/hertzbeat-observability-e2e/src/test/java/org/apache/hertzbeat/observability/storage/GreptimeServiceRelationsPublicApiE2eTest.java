/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.storage;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.protobuf.ByteString;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.resource.v1.Resource;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import io.opentelemetry.proto.trace.v1.Status;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.stream.Collectors;
import java.util.stream.StreamSupport;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.jdbc.Sql;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Proves trace-call relation evidence through the authenticated public HTTP boundary.
 */
@SpringBootTest(
        classes = org.apache.hertzbeat.startup.HertzBeatApplication.class,
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "hertzbeat.otlp.grpc.enabled=false",
                "otel.sdk.disabled=true",
                "scheduler.server.enabled=false",
                "spring.datasource.url=jdbc:h2:mem:hertzbeat-service-relations-e2e;MODE=MYSQL;DB_CLOSE_DELAY=-1",
                "warehouse.store.duckdb.enabled=false",
                "warehouse.store.greptime.username=",
                "warehouse.store.greptime.password="
        })
@Testcontainers
class GreptimeServiceRelationsPublicApiE2eTest extends GreptimeThreeSignalE2eSupport {

    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(20);
    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();
    private static final String CHECKOUT_SERVICE = "relations-checkout";
    private static final String PAYMENT_SERVICE = "relations-payment";
    private static final String INVENTORY_SERVICE = "relations-inventory";
    private static final String SHOP_NAMESPACE = "commerce";
    private static final String STOCK_NAMESPACE = "stock";
    private static final String PRODUCTION = "prod";
    private static final String STAGING = "staging";
    private static final String WINDOW_ORIGIN_SERVICE = "relations-window-origin";
    private static final String WINDOW_HUB_SERVICE = "relations-window-hub";
    private static final String WINDOW_CONSUMER_SERVICE = "relations-window-consumer";
    private static final String MISSING_PRODUCER_CONSUMER_SERVICE = "relations-missing-producer-consumer";
    private static final String HISTORICAL_SERVICE = "relations-window-historical";
    private static final String LEDGER_NAMESPACE = "ledger";
    private static final String LEDGER_ENVIRONMENT = "ledger-canary";
    private static final String REPORTED_TRACE_ID = "61000000000000000000000000000001";
    private static final String REPORTED_CLIENT_SPAN_ID = "6100000000000001";
    private static final String REPORTED_SERVER_SPAN_ID = "6100000000000002";
    private static final String INFERRED_TRACE_ID = "62000000000000000000000000000002";
    private static final String INFERRED_CLIENT_SPAN_ID = "6200000000000001";
    private static final String UNMATCHED_TRACE_ID = "63000000000000000000000000000003";
    private static final String UNMATCHED_CLIENT_SPAN_ID = "6300000000000001";
    private static final String UNMATCHED_SERVER_SPAN_ID = "6300000000000002";
    private static final String WINDOW_PARENT_TRACE_ID = "71000000000000000000000000000001";
    private static final String WINDOW_PARENT_SPAN_ID = "7100000000000001";
    private static final String WINDOW_HUB_SPAN_ID = "7100000000000002";
    private static final String LINKED_PRODUCER_TRACE_ID = "72000000000000000000000000000002";
    private static final String LINKED_PRODUCER_SPAN_ID = "7200000000000001";
    private static final String FIRST_CONSUMER_TRACE_ID = "73000000000000000000000000000003";
    private static final String FIRST_CONSUMER_SPAN_ID = "7300000000000001";
    private static final String SECOND_CONSUMER_TRACE_ID = "74000000000000000000000000000004";
    private static final String SECOND_CONSUMER_SPAN_ID = "7400000000000001";
    private static final String MISSING_PRODUCER_CONSUMER_TRACE_ID = "75000000000000000000000000000005";
    private static final String MISSING_PRODUCER_CONSUMER_SPAN_ID = "7500000000000001";
    private static final String MISSING_PRODUCER_TRACE_ID = "76000000000000000000000000000006";
    private static final String MISSING_PRODUCER_SPAN_ID = "7600000000000001";
    private static final String HISTORICAL_TRACE_ID = "77000000000000000000000000000007";
    private static final String HISTORICAL_SPAN_ID = "7700000000000001";
    private static final String RELATION_ROUTE = "/api/topology/relations";

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(REQUEST_TIMEOUT)
            .build();

    @LocalServerPort
    private int serverPort;

    @Test
    @Sql(statements = "insert into hzb_installation (id, installation_fingerprint, complete) values (1, 'service-registration', true)")
    void authenticatedPublicApiReturnsReportedAndInferredServiceCallsOnce() throws Exception {
        initializeAdministrator();
        String token = login();
        long startedAt = System.currentTimeMillis() - 1_000L;
        long windowEnd = startedAt + 60_000L;

        byte[] reportedCall = reportedCall(startedAt + 2_000L).toByteArray();
        postSignal("traces", reportedCall, token);
        postSignal("traces", reportedCall, token);
        postSignal("traces", unreceivedClient(startedAt + 3_000L).toByteArray(), token);
        postSignal("traces", unmatchedStagingCall(startedAt + 4_000L).toByteArray(), token);

        Map<String, String> parameters = new LinkedHashMap<>();
        parameters.put("start", Long.toString(startedAt));
        parameters.put("end", Long.toString(windowEnd));
        parameters.put("centerService", CHECKOUT_SERVICE);
        parameters.put("centerNamespace", SHOP_NAMESPACE);
        parameters.put("environment", PRODUCTION);
        parameters.put("direction", "downstream");
        parameters.put("depth", "1");
        parameters.put("relationType", "trace-call");

        HttpResponse<byte[]> initial = send(get(RELATION_ROUTE + queryString(parameters), token));
        assertThat(initial.statusCode())
                .as("GET %s response: %s", RELATION_ROUTE, new String(initial.body(), StandardCharsets.UTF_8))
                .isEqualTo(200);

        await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofSeconds(1)).untilAsserted(() -> {
            JsonNode page = authenticatedGet(RELATION_ROUTE, parameters, token);
            assertRelationPage(page, startedAt, windowEnd);
        });
        JsonNode catalog = authenticatedGet("/api/entities/services/observations",
                Map.of("start", Long.toString(startedAt), "end", Long.toString(windowEnd),
                        "environment", PRODUCTION), token);
        assertThat(catalog.path("services")).isNotEmpty();
        int paymentDeployments = 0;
        for (JsonNode entry : catalog.path("services")) {
            JsonNode observation = entry.path("observation");
            assertThat(observation.path("environment").asText()).isEqualTo(PRODUCTION);
            if (PAYMENT_SERVICE.equals(observation.path("name").asText())) {
                assertThat(observation.path("namespace").asText()).isEqualTo(SHOP_NAMESPACE);
                assertThat(observation.path("requests").asLong()).isEqualTo(1L);
                assertThat(observation.path("signals").get(0).asText()).isEqualTo("traces");
                paymentDeployments++;
            }
        }
        assertThat(paymentDeployments).isEqualTo(1);
        assertRegistration(startedAt, windowEnd, token);
    }

    @Test
    void overviewCountsEachFailedCallOnceAndNeverPairsAnotherWorkspacesSpans(@Autowired GreptimeSqlQueryExecutor sql) throws Exception {
        initializeAdministrator();
        String token = login();
        long minute = (System.currentTimeMillis() / 60_000L - 90) * 60_000L;
        String environment = "overview-proof";
        var query = Map.of("start", Long.toString(minute + 15_000L), "end", Long.toString(minute + 195_000L),
                "environment", environment);
        var error = Status.newBuilder().setCode(Status.StatusCode.STATUS_CODE_ERROR).build();
        // Two out-of-window errors, two partial-minute successes, and three different failure modes.
        long[] offsets = {5_000, 20_000, 62_000, 68_000, 125_000, 185_000, 205_000};
        var batch = ExportTraceServiceRequest.newBuilder();
        for (int i = 0; i < offsets.length; i++) {
            var trace = "8100000000000000000000000000000" + i;
            var client = baseSpan(trace, REPORTED_CLIENT_SPAN_ID, null, "POST /orders", Span.SpanKind.SPAN_KIND_CLIENT,
                    minute + offsets[i], 9);
            var server = baseSpan(trace, REPORTED_SERVER_SPAN_ID, REPORTED_CLIENT_SPAN_ID, "POST /orders",
                    Span.SpanKind.SPAN_KIND_SERVER, minute + offsets[i] + 1, 5);
            if (i == 0 || i == 3 || i == 4 || i == 6) {
                client.setStatus(error.toBuilder().setMessage("rpc failed\r\n\tcause: deadline exceeded"));
            }
            if (i == 2 || i == 3) {
                server.setStatus(error);
            }
            batch.addResourceSpans(resourceSpans("overview-cart", SHOP_NAMESPACE, environment, client.build()));
            batch.addResourceSpans(resourceSpans("overview-payment", SHOP_NAMESPACE, environment, server.build()));
        }
        postSignal("traces", batch.build().toByteArray(), token);
        awaitRelations(query, token, page -> assertOverviewCalls(page, minute));

        var nativeRows = sql.executeStrict("SELECT SUM(request_count) AS requests, SUM(error_count) AS errors"
                + " FROM greptime_private.semantic_relationships WHERE rel_type='calls' AND confidence=1.0"
                + " AND src_id='overview-cart' AND dst_id='overview-payment'"
                + " AND observed_at >= to_timestamp_millis(" + (minute + 60_000L) + ")"
                + " AND observed_at < to_timestamp_millis(" + (minute + 180_000L) + ")");
        assertThat(nativeRows).hasSize(1);
        assertThat(((Number) nativeRows.getFirst().get("requests")).longValue()).isEqualTo(3);
        assertThat(((Number) nativeRows.getFirst().get("errors")).longValue()).isEqualTo(2);

        // Reuse the exact trace and parent IDs. A server in a different workspace cannot
        // add an error to an existing edge or introduce a new destination.
        String insert = """
                INSERT INTO hertzbeat_otlp_traces (timestamp,duration_nano,trace_id,span_id,parent_span_id,
                    span_kind,span_name,span_status_code,service_name,resource_attributes,span_attributes)
                VALUES (%d,90000000,'81000000000000000000000000000002','%s','6100000000000001',
                    'SPAN_KIND_SERVER','foreign','STATUS_CODE_ERROR','%s',
                    '{"hertzbeat.workspace_id":"other","service.namespace":"commerce","deployment.environment.name":"overview-proof"}','{}')
                """;
        sql.executeMutationStrict(insert.formatted((minute + 62_002L) * 1_000_000L, REPORTED_SERVER_SPAN_ID, "overview-payment"));
        sql.executeMutationStrict(insert.formatted((minute + 62_003L) * 1_000_000L, "6100000000000003", "foreign-only"));
        var page = authenticatedGet(RELATION_ROUTE, query, token);
        assertOverviewCalls(page, minute);
        var graph = page.path("graph");
        var sample = edgeTo(graph.path("edges"), nodesById(graph), "overview-payment");
        var waterfall = authenticatedGet("/api/traces/" + sample.path("sampleTraceId").asText(),
                Map.of("start", query.get("start"), "end", query.get("end"), "spanId", sample.path("sampleSpanId").asText()), token);
        assertThat(waterfall.at("/gantt/state").asText()).isEqualTo("ready");
        assertThat(waterfall.path("selectedSpanId").asText()).isEqualTo(REPORTED_CLIENT_SPAN_ID);
        assertThat(waterfall.at("/gantt/detail/spans")).hasSize(2).anyMatch(span ->
                REPORTED_CLIENT_SPAN_ID.equals(span.path("spanId").asText())
                        && "rpc failed cause: deadline exceeded".equals(span.path("statusMessage").asText()));
        var focused = new LinkedHashMap<>(query);
        focused.put("centerService", "overview-cart");
        focused.put("centerNamespace", SHOP_NAMESPACE);
        focused.put("direction", "downstream");
        focused.put("depth", "1");
        assertOverviewCalls(authenticatedGet(RELATION_ROUTE, focused, token), minute);
        var profiles = authenticatedGet("/api/entities/services/observations/map", query, token).path("services");
        assertThat(profiles).hasSize(2);
        // Node RED measures received calls. A sender-only failure belongs to the edge, not the payment server.
        assertThat(profiles).anyMatch(profile -> "overview-payment".equals(profile.at("/identity/serviceName").asText())
                && profile.at("/summary/requestCount").asLong() == 5 && profile.at("/summary/errorCount").asLong() == 2);
    }

    private void assertOverviewCalls(JsonNode page, long minute) {
        var graph = assertGraphPage(page, 1, 1);
        var edge = edgeTo(graph.path("edges"), nodesById(graph), "overview-payment");
        var red = edge.path("redMetrics");
        assertThat(red.path("requestCount").asLong()).isEqualTo(5);
        assertThat(red.path("errorCount").asLong()).isEqualTo(3);
        assertThat(red.path("errorRate").asDouble()).isEqualTo(0.6);
        assertThat(red.path("latencyAvgMs").asDouble()).isEqualTo(5);
        assertThat(red.path("latencyP95Ms").asDouble()).isPositive();
        assertThat(edge.path("sampleTraceId").asText()).isEqualTo("81000000000000000000000000000004");
        assertThat(edge.path("sampleSpanId").asText()).isEqualTo(REPORTED_CLIENT_SPAN_ID);
        assertSampleTime(page, edge, minute + 125_000L);
    }

    private void assertRegistration(long start, long end, String token) throws Exception {
        var preview = Map.of("start", start, "end", end, "environment", PRODUCTION, "serviceName", PAYMENT_SERVICE,
                "serviceNamespace", SHOP_NAMESPACE, "serviceSelection", "deployment");
        var invalid = Map.of("start", start, "end", end, "serviceSelection", "other");
        var response = send(postJson("/api/entities/services/observations/register/preview",
                OBJECT_MAPPER.writeValueAsBytes(invalid), token));
        assertThat(response.statusCode()).isEqualTo(400);
        JsonNode entry = registration("preview", preview, token);
        assertThat(entry.path("status").asText()).isEqualTo("new");
        assertThat(entry.path("service").path("environment").asText()).isEqualTo(PRODUCTION);
        var apply = Map.of("start", start, "end", end, "selections",
                List.of(Map.of("service", entry.path("service"), "monitorIds", List.of())));
        JsonNode result = registration("apply", apply, token);
        assertThat(result.path("status").asText()).isEqualTo("created");
        long id = result.path("entityId").asLong();
        assertThat(id).isPositive();
        JsonNode repeated = registration("apply", apply, token);
        assertThat(repeated.path("status").asText()).isEqualTo("registered");
        assertThat(repeated.path("entityId").asLong()).isEqualTo(id);
        assertThat(registration("preview", preview, token).path("entityId").asLong()).isEqualTo(id);
        assertDependencyDecision(start, end, token, id);
        assertEntityRedScope(start, end, token, id);
        assertServiceProfiles(start, end, token, id);
        assertServiceDrillDown(start, end, token);
        assertServiceObjective(start, end, token);
        var focused = authenticatedGet("/api/topology/service", Map.of("start", Long.toString(start), "end", Long.toString(end),
                "centerService", CHECKOUT_SERVICE, "centerNamespace", SHOP_NAMESPACE,
                "environment", PRODUCTION, "direction", "downstream"), token);
        assertThat(focused.path("nodes")).anyMatch(node -> PAYMENT_SERVICE.equals(node.path("entityName").asText()));
        assertThat(focused.path("edges")).isNotEmpty();
        JsonNode catalog = authenticatedGet("/api/entities/services/observations",
                Map.of("start", Long.toString(start), "end", Long.toString(end), "environment", PRODUCTION), token);
        assertThat(catalog.path("services")).anyMatch(row ->
                PAYMENT_SERVICE.equals(row.path("observation").path("name").asText()) && row.path("entityId").asLong() == id);
    }

    private void assertEntityRedScope(long start, long end, String token, long id) throws Exception {
        String path = "/api/entities/" + id + "/signals/red";
        var scope = Map.of("start", Long.toString(start), "end", Long.toString(end), "source", "external",
                "environment", PRODUCTION, "serviceName", PAYMENT_SERVICE, "serviceNamespace", SHOP_NAMESPACE);
        var identity = authenticatedGet(path, scope, token).path("identity");
        assertThat(identity.path("entityId").asText()).isEqualTo(Long.toString(id));
        assertThat(identity.path("serviceName").asText()).isEqualTo(PAYMENT_SERVICE);
        assertThat(identity.path("serviceNamespace").asText()).isEqualTo(SHOP_NAMESPACE);
        assertThat(identity.path("deploymentEnvironment").asText()).isEqualTo(PRODUCTION);
        var repeatedSource = send(get(path + queryString(scope) + "&source=self", token));
        assertThat(repeatedSource.statusCode()).isEqualTo(400);
    }

    private void assertServiceProfiles(long start, long end, String token, long id) throws Exception {
        String root = "/api/entities/services/observations";
        var window = Map.of("start", Long.toString(start), "end", Long.toString(end), "environment", PRODUCTION);
        var assignments = authenticatedGet(root, window, token);
        assertThat(assignments.path("services").isArray()).isTrue();
        var ranked = authenticatedGet(root + "/directory", Map.of("start", Long.toString(start), "end", Long.toString(end),
                "serviceName", PAYMENT_SERVICE, "serviceNamespace", SHOP_NAMESPACE, "environment", PRODUCTION), token);
        assertThat(ranked.path("content")).hasSize(1);
        JsonNode service = ranked.path("content").get(0);
        assertThat(service.at("/identity/entityId").asText()).isEqualTo(Long.toString(id));
        assertThat(service.at("/identity/deploymentEnvironment").asText()).isEqualTo(PRODUCTION);
        assertThat(service.path("nodeId").asText()).isNotBlank();
        var reversed = send(get(root + "/map?start=" + end + "&end=" + start, token));
        assertThat(reversed.statusCode()).isEqualTo(400);
        assertThat(OBJECT_MAPPER.readTree(reversed.body()).path("msg").asText()).isEqualTo("Invalid service observation scope");
        var page = authenticatedGet(root + "/map", window, token);
        assertThat(page.path("services")).anyMatch(row -> row.path("nodeId").equals(service.path("nodeId")));
        assertThat(page.path("services")).allMatch(row -> PRODUCTION.equals(row.at("/identity/deploymentEnvironment").asText()));
        var selected = List.of(Map.of("name", PAYMENT_SERVICE, "namespace", SHOP_NAMESPACE, "environment", PRODUCTION),
                Map.of("name", PAYMENT_SERVICE, "namespace", SHOP_NAMESPACE, "environment", STAGING));
        var request = Map.of("start", start, "end", end, "services", selected);
        String path = root + "/map/profiles";
        var response = send(postJson(path, OBJECT_MAPPER.writeValueAsBytes(request), token));
        assertThat(response.statusCode()).isEqualTo(200);
        JsonNode exact = OBJECT_MAPPER.readTree(response.body()).at("/data/services");
        assertThat(exact).hasSize(1);
        assertThat(exact.at("/0/nodeId")).isEqualTo(service.path("nodeId"));
        assertThat(exact.at("/0/identity/entityId").asText()).isEqualTo(Long.toString(id));
        var empty = Map.of("start", start, "end", end, "services", List.of());
        assertThat(send(postJson(path, OBJECT_MAPPER.writeValueAsBytes(empty), token)).statusCode()).isEqualTo(400);
    }

    private void assertServiceObjective(long start, long end, String token) throws Exception {
        String root = "/api/entities/services/observations/context";
        var scope = Map.of("start", Long.toString(start), "end", Long.toString(end),
                "serviceName", PAYMENT_SERVICE, "serviceNamespace", SHOP_NAMESPACE, "environment", PRODUCTION);
        var settings = authenticatedGet(root, scope, token).path("settings");
        assertThat(settings.hasNonNull("revision")).isFalse();
        String path = root + queryString(scope);
        Map<String, Object> change = Map.of("targetBasisPoints", 9995, "windowDays", 7);
        var saved = putDecision(path, change, token, 200);
        assertThat(saved.hasNonNull("revision")).isTrue();
        putDecision(path, change, token, 409);
        var current = authenticatedGet(root, scope, token).path("settings");
        assertThat(current.path("revision")).isEqualTo(saved.path("revision"));
        assertThat(current.path("targetBasisPoints").asInt()).isEqualTo(9995);
        assertThat(current.path("windowDays").asInt()).isEqualTo(7);
        var staging = new LinkedHashMap<>(scope);
        staging.put("environment", STAGING);
        assertThat(authenticatedGet(root, staging, token).path("settings").hasNonNull("targetBasisPoints")).isFalse();
        assertThat(authenticatedGet(root + "/monitors", scope, token).isArray()).isTrue();
    }

    private void assertServiceDrillDown(long start, long end, String token) throws Exception {
        String root = "/api/entities/services/observations/";
        var scope = Map.of("start", Long.toString(start), "end", Long.toString(end),
                "serviceName", PAYMENT_SERVICE, "serviceNamespace", SHOP_NAMESPACE, "environment", PRODUCTION);
        assertThat(authenticatedGet(root + "trend", scope, token)).anyMatch(row -> row.path("requests").asLong() > 0);
        var operations = authenticatedGet(root + "operations", scope, token);
        assertThat(operations.path("rows")).isNotEmpty();
        var sample = new java.util.HashMap<>(scope);
        sample.put("traceId", REPORTED_TRACE_ID);
        sample.put("spanId", REPORTED_SERVER_SPAN_ID);
        var requests = authenticatedGet(root + "operation-requests", sample, token);
        assertThat(requests.path("observed").asBoolean()).isTrue();
        assertThat(requests.path("rows")).isNotEmpty();
        assertThat(authenticatedGet(root + "operation-flow", sample, token).path("requests").asLong()).isPositive();
        var saved = new java.util.HashMap<>(scope);
        saved.put("endpointResource", requests.path("resource").asText());
        for (String chart : List.of("operation-latency", "request-time")) {
            var current = authenticatedGet(root + chart, sample, token);
            assertThat(current.path("requests").asLong()).isPositive();
            var replay = servicePost(root + chart, saved, token);
            assertThat(replay.path("requests")).isEqualTo(current.path("requests"));
        }
        sample.put("direction", "upstream");
        assertThat(authenticatedGet(root + "operation-dependencies", sample, token).path("rows")).isNotEmpty();
        var call = Map.of("source", Map.of("name", CHECKOUT_SERVICE, "namespace", SHOP_NAMESPACE, "environment", PRODUCTION),
                "target", Map.of("name", PAYMENT_SERVICE, "namespace", SHOP_NAMESPACE, "environment", PRODUCTION));
        var trend = Map.of("start", start, "end", end, "calls", List.of(call));
        assertThat(servicePost(root + "dependency-trends", trend, token)).anyMatch(row -> row.path("requests").asLong() > 0);
        var resources = Map.of("start", start, "end", end, "call", call, "sort", "requests", "page", 0);
        assertThat(servicePost(root + "dependency-resources", resources, token).path("rows")).isNotEmpty();
    }

    private JsonNode servicePost(String path, Object request, String token) throws Exception {
        var response = send(postJson(path, OBJECT_MAPPER.writeValueAsBytes(request), token));
        assertThat(response.statusCode()).as("POST %s", path).isEqualTo(200);
        JsonNode envelope = OBJECT_MAPPER.readTree(response.body());
        assertThat(envelope.path("code").asInt(-1)).isZero();
        return envelope.path("data");
    }

    private void assertDependencyDecision(long start, long end, String token, long paymentId) throws Exception {
        String path = "/api/entities/services/dependency-decisions";
        var scope = Map.of("serviceName", CHECKOUT_SERVICE, "serviceNamespace", SHOP_NAMESPACE, "environment", PRODUCTION);
        JsonNode checkout = registration("apply", Map.of("start", start, "end", end, "selections",
                List.of(Map.of("service", scope, "monitorIds", List.of()))), token);
        long checkoutId = checkout.path("entityId").asLong();
        assertThat(checkoutId).isPositive().isNotEqualTo(paymentId);
        var change = new LinkedHashMap<String, Object>(scope);
        change.put("mode", "declare");
        change.put("sourceEntityId", checkoutId);
        change.put("targetEntityId", paymentId);
        JsonNode decision = putDecision(path, change, token, 200);
        assertThat(decision.path("mode").asText()).isEqualTo("declare");
        assertThat(decision.path("targetEntityId").asLong()).isEqualTo(paymentId);
        assertThat(authenticatedGet(path, scope, token)).hasSize(1);
        assertThat(authenticatedGet(path,
                Map.of("serviceName", CHECKOUT_SERVICE, "serviceNamespace", SHOP_NAMESPACE, "environment", STAGING), token)).isEmpty();
        change.put("mode", "restore");
        change.put("id", decision.path("id").asLong());
        change.put("revision", decision.path("revision").asLong() + 1);
        putDecision(path, change, token, 409);
        assertThat(authenticatedGet(path, scope, token)).hasSize(1);
        change.put("revision", decision.path("revision").asLong());
        assertThat(putDecision(path, change, token, 200).path("mode").asText()).isEqualTo("restore");
        assertThat(authenticatedGet(path, scope, token)).isEmpty();
    }

    private JsonNode putDecision(String path, Map<String, Object> change, String token, int expected) throws Exception {
        HttpResponse<byte[]> response = send(authorize(request(path).header("Content-Type", "application/json")
                .PUT(HttpRequest.BodyPublishers.ofByteArray(OBJECT_MAPPER.writeValueAsBytes(change))), token).build());
        assertThat(response.statusCode()).as("PUT %s", path).isEqualTo(expected);
        JsonNode envelope = OBJECT_MAPPER.readTree(response.body());
        if (expected == 200) {
            assertThat(envelope.path("code").asInt(-1)).isZero();
        }
        return envelope.path("data");
    }

    private JsonNode registration(String action, Object request, String token) throws Exception {
        String path = "/api/entities/services/observations/register/" + action;
        var response = send(postJson(path, OBJECT_MAPPER.writeValueAsBytes(request), token));
        assertThat(response.statusCode()).as("POST %s", path).isEqualTo(200);
        var envelope = OBJECT_MAPPER.readTree(response.body());
        assertThat(envelope.path("code").asInt(-1)).isZero();
        assertThat(envelope.path("data")).hasSize(1);
        return envelope.path("data").get(0);
    }

    @Test
    void authenticatedPublicApiResolvesWindowParentsAndLinkedConsumersWithoutDoubleCounting() throws Exception {
        initializeAdministrator();
        String token = login();
        long windowStart = System.currentTimeMillis() - Duration.ofMinutes(8).toMillis();
        long windowEnd = windowStart + Duration.ofMinutes(2).toMillis();
        long hubObservedAt = windowStart + 10_000L;
        long firstConsumptionAt = windowStart + 20_000L;
        long secondConsumptionAt = windowStart + 30_000L;

        postSignal("traces", historicalServer(windowStart - Duration.ofMinutes(10).toMillis()).toByteArray(), token);
        postSignal("traces", synchronousCall(windowStart - 45_000L, hubObservedAt).toByteArray(), token);
        postSignal("traces", linkedProducer(windowStart - 15_000L).toByteArray(), token);

        byte[] firstConsumption =
                linkedConsumption(FIRST_CONSUMER_TRACE_ID, FIRST_CONSUMER_SPAN_ID, firstConsumptionAt, true)
                        .toByteArray();
        postSignal("traces", firstConsumption, token);
        postSignal("traces", firstConsumption, token);
        postSignal("traces",
                linkedConsumption(SECOND_CONSUMER_TRACE_ID, SECOND_CONSUMER_SPAN_ID, secondConsumptionAt, false)
                        .toByteArray(), token);
        postSignal("traces", missingProducerConsumption(windowStart + 40_000L).toByteArray(), token);

        awaitRelations(relationParameters(windowStart, windowEnd, WINDOW_HUB_SERVICE, "upstream", 1), token, page -> {
            JsonNode graph = assertGraphPage(page, 1, 1);
            assertOutsideParentEdge(page, graph, hubObservedAt);
        });

        awaitRelations(relationParameters(windowStart, windowEnd, WINDOW_HUB_SERVICE, "downstream", 1), token, page -> {
            JsonNode graph = assertGraphPage(page, 1, 1);
            assertLinkedConsumerEdge(page, graph, firstConsumptionAt, secondConsumptionAt);
        });

        awaitRelations(relationParameters(windowStart, windowEnd, WINDOW_ORIGIN_SERVICE, "downstream", 2), token, page -> {
            JsonNode graph = assertGraphPage(page, 2, 2);
            JsonNode upstream = assertOutsideParentEdge(page, graph, hubObservedAt);
            JsonNode downstream = assertLinkedConsumerEdge(page, graph, firstConsumptionAt, secondConsumptionAt);

            assertThat(graph.path("nodes").findValuesAsText("entityName"))
                    .containsExactlyInAnyOrder(WINDOW_ORIGIN_SERVICE, WINDOW_HUB_SERVICE, WINDOW_CONSUMER_SERVICE);
            assertThat(graph.path("nodes").findValuesAsText("entityName")).doesNotContain(HISTORICAL_SERVICE);
            Set<String> edgeIds = Set.of(upstream.path("id").asText(), downstream.path("id").asText());
            assertThat(textValues(page.path("sampleTimes").fieldNames()))
                    .containsExactlyInAnyOrderElementsOf(edgeIds);
        });

        awaitRelations(
                relationParameters(windowStart, windowEnd, MISSING_PRODUCER_CONSUMER_SERVICE, "upstream", 1),
                token, page -> {
                    JsonNode graph = assertGraphPage(page, 1, 0);
                    assertThat(graph.path("nodes")).isEmpty();
                    assertThat(page.path("sampleTimes")).isEmpty();
                });
    }

    @Test
    void followsTheRelationCursorWithoutLosingSamplesAcrossPages() throws Exception {
        initializeAdministrator();
        String token = login();
        long start = System.currentTimeMillis() - 60_000L;
        String environment = "paged-relations";
        Map<String, Long> expected = new LinkedHashMap<>();
        ExportTraceServiceRequest.Builder batch = ExportTraceServiceRequest.newBuilder();
        for (int i = 0; i < 1_501; i++) {
            String trace = "%032x".formatted(0x123400 + i);
            long time = start + 1_000L + i;
            Span client = baseSpan(trace, REPORTED_CLIENT_SPAN_ID, null, "GET /segment",
                    Span.SpanKind.SPAN_KIND_CLIENT, time, 8L).build();
            Span server = baseSpan(trace, REPORTED_SERVER_SPAN_ID, REPORTED_CLIENT_SPAN_ID, "GET /segment",
                    Span.SpanKind.SPAN_KIND_SERVER, time + 1L, 5L).build();
            batch.addResourceSpans(resourceSpans("paged-hub", SHOP_NAMESPACE, environment, client))
                    .addResourceSpans(resourceSpans("segment-" + i, SHOP_NAMESPACE, environment, server));
            expected.put(trace, time + 1L);
            if (batch.getResourceSpansCount() == 300 || i == 1_500) {
                postSignal("traces", batch.build().toByteArray(), token);
                batch.clear();
            }
        }

        Map<String, String> query = new LinkedHashMap<>();
        query.put("start", Long.toString(start));
        query.put("end", Long.toString(start + 60_000L));
        query.put("environment", environment);
        query.put("relationType", "trace-call");
        awaitRelations(query, token, first -> {
            assertThat(first.path("graph").path("edges")).hasSize(1_500);
            String cursor = first.path("nextCursor").asText("");
            assertThat(cursor).isNotBlank();
        });
        JsonNode first = authenticatedGet(RELATION_ROUTE, query, token);
        query.put("after", first.path("nextCursor").asText());
        JsonNode second = authenticatedGet(RELATION_ROUTE, query, token);
        assertThat(second.path("graph").path("edges")).hasSize(1);
        assertThat(second.path("nextCursor").isNull()).isTrue();
        for (JsonNode page : java.util.List.of(first, second)) {
            for (JsonNode edge : page.path("graph").path("edges")) {
                Long timestamp = expected.remove(edge.path("sampleTraceId").asText());
                assertThat(timestamp).as("each reported call appears only once").isNotNull();
                assertSampleTime(page, edge, timestamp);
            }
        }
        assertThat(expected).isEmpty();
    }

    private void assertRelationPage(JsonNode page, long startedAt, long windowEnd) {
        assertThat(page.has("graph")).isTrue();
        assertThat(page.has("nextCursor")).isTrue();
        assertThat(page.path("nextCursor").isNull()).isTrue();
        assertThat(page.path("sampleTimes").isObject()).isTrue();

        JsonNode graph = page.path("graph");
        JsonNode edges = graph.path("edges");
        assertThat(edges).hasSize(2);
        Map<String, JsonNode> nodes = StreamSupport.stream(graph.path("nodes").spliterator(), false)
                .collect(Collectors.toMap(node -> node.path("id").asText(), node -> node));

        JsonNode reported = edgeTo(edges, nodes, PAYMENT_SERVICE);
        assertCommonEdge(reported, startedAt + 2_001L);
        assertThat(reported.path("sampleTraceId").asText()).isEqualTo(REPORTED_TRACE_ID);
        assertThat(reported.path("sampleSpanId").asText()).isEqualTo(REPORTED_SERVER_SPAN_ID);
        assertThat(StreamSupport.stream(reported.path("evidenceBadges").spliterator(), false).map(JsonNode::asText).toList())
                .containsSequence(REPORTED_TRACE_ID, "POST /payments");
        assertThat(reported.path("redMetrics").path("requestCount").asLong()).isEqualTo(1L);
        assertThat(reported.path("targetRef").asText()).isEqualTo("trace:" + REPORTED_TRACE_ID);

        JsonNode reportedTarget = nodes.get(reported.path("targetNodeId").asText());
        assertThat(reportedTarget).isNotNull();
        assertThat(reportedTarget.path("entityName").asText()).isEqualTo(PAYMENT_SERVICE);
        assertThat(reportedTarget.path("namespace").asText()).isEqualTo(SHOP_NAMESPACE);
        assertThat(reportedTarget.path("environment").asText()).isEqualTo(PRODUCTION);
        assertThat(reportedTarget.path("entityType").asText()).isEqualTo("service");
        assertThat(reportedTarget.path("entityId").isNull()).isTrue();
        assertThat(textValues(reportedTarget.path("evidenceBadges")))
                .contains("otlp-trace-call")
                .doesNotContain("inferred-peer");

        JsonNode inferred = edgeTo(edges, nodes, INVENTORY_SERVICE);
        assertCommonEdge(inferred, startedAt + 3_000L);
        assertThat(inferred.path("sampleTraceId").asText()).isEqualTo(INFERRED_TRACE_ID);
        assertThat(inferred.path("sampleSpanId").asText()).isEqualTo(INFERRED_CLIENT_SPAN_ID);
        assertThat(StreamSupport.stream(inferred.path("evidenceBadges").spliterator(), false).map(JsonNode::asText).toList())
                .containsSequence("inferred-peer", "peer.service", INFERRED_TRACE_ID, "GET /inventory");
        assertThat(inferred.path("redMetrics").path("requestCount").asLong()).isEqualTo(1L);
        assertThat(inferred.path("targetRef").asText()).isEqualTo("trace:" + INFERRED_TRACE_ID);

        JsonNode inferredTarget = nodes.get(inferred.path("targetNodeId").asText());
        assertThat(inferredTarget).isNotNull();
        assertThat(inferredTarget.path("entityName").asText()).isEqualTo(INVENTORY_SERVICE);
        assertThat(inferredTarget.path("namespace").asText()).isEqualTo(STOCK_NAMESPACE);
        assertThat(inferredTarget.path("environment").asText()).isEqualTo(PRODUCTION);
        assertThat(inferredTarget.path("entityType").asText()).isEqualTo("remote-service");
        assertThat(inferredTarget.path("entityId").isNull()).isTrue();
        assertThat(textValues(inferredTarget.path("evidenceBadges")))
                .contains("otlp-trace-call", "inferred-peer", "peer.service");

        Map<String, JsonNode> nodesById = StreamSupport.stream(graph.path("nodes").spliterator(), false)
                .collect(Collectors.toMap(node -> node.path("id").asText(), node -> node));
        assertThat(nodesById.get(reported.path("sourceNodeId").asText()).path("entityName").asText())
                .isEqualTo(CHECKOUT_SERVICE);
        assertThat(nodesById.get(inferred.path("sourceNodeId").asText()).path("entityName").asText())
                .isEqualTo(CHECKOUT_SERVICE);

        Set<String> edgeIds = Set.of(reported.path("id").asText(), inferred.path("id").asText());
        assertThat(textValues(page.path("sampleTimes").fieldNames()))
                .containsExactlyInAnyOrderElementsOf(edgeIds);
        edgeIds.forEach(edgeId -> assertThat(page.path("sampleTimes").path(edgeId).asLong())
                .isBetween(startedAt, windowEnd));
        assertThat(graph.path("nodes").findValuesAsText("entityName"))
                .doesNotContain("staging-unmatched");
    }

    private void assertCommonEdge(JsonNode edge, long observationTime) {
        assertCommonEdge(edge, observationTime, observationTime);
    }

    private void assertCommonEdge(JsonNode edge, long firstSeen, long lastSeen) {
        assertThat(edge.isObject()).isTrue();
        assertThat(edge.path("relationType").asText()).isEqualTo("trace-call");
        assertThat(edge.path("relationSource").asText()).isEqualTo("otlp-trace-call");
        assertThat(textValues(edge.path("evidenceBadges"))).contains("otlp-trace-call");
        assertThat(edge.path("sourceEntityId").isNull()).isTrue();
        assertThat(edge.path("targetEntityId").isNull()).isTrue();
        assertThat(edge.path("sourceNodeId").asText()).isNotBlank();
        assertThat(edge.path("targetNodeId").asText()).isNotBlank();
        assertThat(edge.path("firstSeen").asText()).isEqualTo(Instant.ofEpochMilli(firstSeen).toString());
        assertThat(edge.path("lastSeen").asText()).isEqualTo(Instant.ofEpochMilli(lastSeen).toString());
        assertThat(edge.path("sampleTraceId").asText()).isNotBlank();
        assertThat(edge.path("sampleSpanId").asText()).isNotBlank();
        assertThat(edge.path("redMetrics").path("requestRatePerSecond").asDouble()).isPositive();
        assertThat(edge.path("redMetrics").path("errorCount").asLong()).isZero();
        assertThat(edge.path("redMetrics").path("errorRate").asDouble()).isZero();
    }

    private JsonNode assertGraphPage(JsonNode page, int depth, int edgeCount) {
        assertThat(page.has("graph")).isTrue();
        assertThat(page.has("nextCursor")).isTrue();
        assertThat(page.path("nextCursor").isNull()).isTrue();
        assertThat(page.path("sampleTimes").isObject()).isTrue();
        JsonNode graph = page.path("graph");
        assertThat(graph.path("depth").asInt()).isEqualTo(depth);
        assertThat(graph.path("edges")).hasSize(edgeCount);
        return graph;
    }

    private void assertEdge(JsonNode edge, Map<String, JsonNode> nodes, String sourceName, String targetName,
                            long firstSeen, long lastSeen, long requestCount) {
        assertCommonEdge(edge, firstSeen, lastSeen);
        JsonNode source = nodes.get(edge.path("sourceNodeId").asText());
        JsonNode target = nodes.get(edge.path("targetNodeId").asText());
        assertThat(source).isNotNull();
        assertThat(target).isNotNull();
        assertThat(source.path("entityName").asText()).isEqualTo(sourceName);
        assertThat(target.path("entityName").asText()).isEqualTo(targetName);
        assertThat(edge.path("redMetrics").path("requestCount").asLong()).isEqualTo(requestCount);
    }

    private JsonNode assertOutsideParentEdge(JsonNode page, JsonNode graph, long observedAt) {
        Map<String, JsonNode> nodes = nodesById(graph);
        JsonNode edge = edgeTo(graph.path("edges"), nodes, WINDOW_HUB_SERVICE);
        assertEdge(edge, nodes, WINDOW_ORIGIN_SERVICE, WINDOW_HUB_SERVICE, observedAt, observedAt, 1L);
        assertThat(edge.path("sampleTraceId").asText()).isEqualTo(WINDOW_PARENT_TRACE_ID);
        assertThat(edge.path("sampleSpanId").asText()).isEqualTo(WINDOW_HUB_SPAN_ID);
        assertSampleTime(page, edge, observedAt);
        return edge;
    }

    private JsonNode assertLinkedConsumerEdge(JsonNode page, JsonNode graph, long firstObservedAt, long lastObservedAt) {
        Map<String, JsonNode> nodes = nodesById(graph);
        JsonNode edge = edgeTo(graph.path("edges"), nodes, WINDOW_CONSUMER_SERVICE);
        assertEdge(edge, nodes, WINDOW_HUB_SERVICE, WINDOW_CONSUMER_SERVICE,
                firstObservedAt, lastObservedAt, 2L);
        assertThat(edge.path("sampleTraceId").asText()).isEqualTo(SECOND_CONSUMER_TRACE_ID);
        assertThat(edge.path("sampleSpanId").asText()).isEqualTo(SECOND_CONSUMER_SPAN_ID);
        assertThat(edge.path("targetRef").asText()).isEqualTo("trace:" + SECOND_CONSUMER_TRACE_ID);
        assertSampleTime(page, edge, lastObservedAt);
        return edge;
    }

    private void assertSampleTime(JsonNode page, JsonNode edge, long observedAt) {
        assertThat(page.path("sampleTimes").path(edge.path("id").asText()).asLong()).isEqualTo(observedAt);
    }

    private Map<String, JsonNode> nodesById(JsonNode graph) {
        return StreamSupport.stream(graph.path("nodes").spliterator(), false)
                .collect(Collectors.toMap(node -> node.path("id").asText(), node -> node));
    }

    private void awaitRelations(Map<String, String> parameters, String token, Consumer<JsonNode> assertion)
            throws Exception {
        await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofSeconds(1)).untilAsserted(() -> {
            JsonNode page = authenticatedGet(RELATION_ROUTE, parameters, token);
            assertion.accept(page);
        });
    }

    private Map<String, String> relationParameters(long startedAt, long windowEnd, String centerService,
                                                   String direction, int depth) {
        Map<String, String> parameters = new LinkedHashMap<>();
        parameters.put("start", Long.toString(startedAt));
        parameters.put("end", Long.toString(windowEnd));
        parameters.put("centerService", centerService);
        parameters.put("centerNamespace", LEDGER_NAMESPACE);
        parameters.put("environment", LEDGER_ENVIRONMENT);
        parameters.put("direction", direction);
        parameters.put("depth", Integer.toString(depth));
        parameters.put("relationType", "trace-call");
        return parameters;
    }

    private JsonNode edgeTo(JsonNode edges, Map<String, JsonNode> nodes, String targetName) {
        for (JsonNode edge : edges) {
            JsonNode target = nodes.get(edge.path("targetNodeId").asText());
            if (target != null && targetName.equals(target.path("entityName").asText())) {
                return edge;
            }
        }
        throw new AssertionError("No relation edge to " + targetName + ": " + edges);
    }

    private Set<String> textValues(JsonNode values) {
        return StreamSupport.stream(values.spliterator(), false)
                .map(JsonNode::asText)
                .collect(Collectors.toSet());
    }

    private Set<String> textValues(java.util.Iterator<String> values) {
        return StreamSupport.stream(((Iterable<String>) () -> values).spliterator(), false)
                .collect(Collectors.toSet());
    }

    @Test
    void normalizationPreviewIsReadOnlyAndConfirmedRevisionAppliesToNewSpans() throws Exception {
        initializeAdministrator();
        String token = login();
        String path = "/api/ingestion/otlp/normalization";
        long start = System.currentTimeMillis() - 1_000L;
        long end = start + 60_000L;
        String original = "rename-fixture-origin";
        String renamed = "rename-fixture-target";
        var scope = Map.of("start", Long.toString(start), "end", Long.toString(end), "environment", "preview");
        sendPreviewSpan(token, original, start + 100L, "a100000000000001");
        await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofSeconds(1)).untilAsserted(() ->
                assertThat(authenticatedGet("/api/entities/services/observations", scope, token).path("services"))
                        .anyMatch(row -> original.equals(row.path("observation").path("name").asText())));

        var rule = Map.of("id", "review", "kind", "SERVICE", "enabled", true, "pattern", original, "replacement", renamed);
        var draft = Map.of("revision", 0, "rules", List.of(rule), "tagRules", List.of());
        var preview = Map.of("start", start, "end", end, "search", original, "environment", "preview", "policy", draft);
        var response = send(postJson(path + "/preview", OBJECT_MAPPER.writeValueAsBytes(preview), token));
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(OBJECT_MAPPER.readTree(response.body()).path("data").path("rows"))
                .anyMatch(row -> original.equals(row.path("input").path("service").asText())
                        && renamed.equals(row.path("output").path("service").asText()));
        assertThat(authenticatedGet(path, Map.of(), token).path("revision").asLong(-1)).isZero();
        var update = authorize(request(path).header("Content-Type", "application/json")
                .PUT(HttpRequest.BodyPublishers.ofByteArray(OBJECT_MAPPER.writeValueAsBytes(draft))), token).build();
        assertThat(send(update).statusCode()).isEqualTo(200);
        assertThat(send(update).statusCode()).isEqualTo(409);
        assertThat(authenticatedGet(path, Map.of(), token).path("revision").asLong()).isEqualTo(1);
        sendPreviewSpan(token, original, start + 200L, "a100000000000002");
        await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofSeconds(1)).untilAsserted(() -> {
            var services = authenticatedGet("/api/entities/services/observations", scope, token).path("services");
            assertThat(services).anyMatch(row -> renamed.equals(row.path("observation").path("name").asText()));
            assertThat(services).anyMatch(row -> original.equals(row.path("observation").path("name").asText()));
        });
    }

    private void sendPreviewSpan(String token, String name, long timestamp, String spanId) throws Exception {
        var span = baseSpan("a100000000000000" + spanId, spanId, null, "GET /preview",
                Span.SpanKind.SPAN_KIND_SERVER, timestamp, 2L).build();
        postSignal("traces", ExportTraceServiceRequest.newBuilder()
                .addResourceSpans(resourceSpans(name, SHOP_NAMESPACE, "preview", span)).build().toByteArray(), token);
    }

    private ExportTraceServiceRequest reportedCall(long timeMillis) {
        Span client = baseSpan(REPORTED_TRACE_ID, REPORTED_CLIENT_SPAN_ID, null, "POST /payments",
                Span.SpanKind.SPAN_KIND_CLIENT, timeMillis, 8L).build();
        Span server = baseSpan(REPORTED_TRACE_ID, REPORTED_SERVER_SPAN_ID, REPORTED_CLIENT_SPAN_ID,
                "POST /payments", Span.SpanKind.SPAN_KIND_SERVER, timeMillis + 1L, 5L).build();
        return ExportTraceServiceRequest.newBuilder()
                .addResourceSpans(resourceSpans(CHECKOUT_SERVICE, SHOP_NAMESPACE, PRODUCTION, client))
                .addResourceSpans(resourceSpans(PAYMENT_SERVICE, SHOP_NAMESPACE, PRODUCTION, server))
                .build();
    }

    private ExportTraceServiceRequest unreceivedClient(long timeMillis) {
        Span client = baseSpan(INFERRED_TRACE_ID, INFERRED_CLIENT_SPAN_ID, null, "GET /inventory",
                Span.SpanKind.SPAN_KIND_CLIENT, timeMillis, 3L)
                .addAttributes(attribute("server.service.name", INVENTORY_SERVICE))
                .addAttributes(attribute("server.service.namespace", STOCK_NAMESPACE))
                .addAttributes(attribute("server.address", "relations-inventory.internal"))
                .build();
        return ExportTraceServiceRequest.newBuilder()
                .addResourceSpans(resourceSpans(CHECKOUT_SERVICE, SHOP_NAMESPACE, PRODUCTION, client))
                .build();
    }

    private ExportTraceServiceRequest unmatchedStagingCall(long timeMillis) {
        Span client = baseSpan(UNMATCHED_TRACE_ID, UNMATCHED_CLIENT_SPAN_ID, null, "POST /staging-payments",
                Span.SpanKind.SPAN_KIND_CLIENT, timeMillis, 6L).build();
        Span server = baseSpan(UNMATCHED_TRACE_ID, UNMATCHED_SERVER_SPAN_ID, UNMATCHED_CLIENT_SPAN_ID,
                "POST /staging-payments", Span.SpanKind.SPAN_KIND_SERVER, timeMillis + 1L, 2L).build();
        return ExportTraceServiceRequest.newBuilder()
                .addResourceSpans(resourceSpans(CHECKOUT_SERVICE, SHOP_NAMESPACE, STAGING, client))
                .addResourceSpans(resourceSpans("staging-unmatched", SHOP_NAMESPACE, STAGING, server))
                .build();
    }

    private ExportTraceServiceRequest synchronousCall(long parentTimeMillis, long hubTimeMillis) {
        Span origin = baseSpan(WINDOW_PARENT_TRACE_ID, WINDOW_PARENT_SPAN_ID, null, "POST /ledger",
                Span.SpanKind.SPAN_KIND_CLIENT, parentTimeMillis, 120_000L).build();
        Span hub = baseSpan(WINDOW_PARENT_TRACE_ID, WINDOW_HUB_SPAN_ID, WINDOW_PARENT_SPAN_ID,
                "POST /ledger", Span.SpanKind.SPAN_KIND_SERVER, hubTimeMillis, 5L).build();
        return ExportTraceServiceRequest.newBuilder()
                .addResourceSpans(resourceSpans(WINDOW_ORIGIN_SERVICE, LEDGER_NAMESPACE, LEDGER_ENVIRONMENT, origin))
                .addResourceSpans(resourceSpans(WINDOW_HUB_SERVICE, LEDGER_NAMESPACE, LEDGER_ENVIRONMENT, hub))
                .build();
    }

    private ExportTraceServiceRequest linkedProducer(long timeMillis) {
        Span producer = baseSpan(LINKED_PRODUCER_TRACE_ID, LINKED_PRODUCER_SPAN_ID, null, "publish ledger",
                Span.SpanKind.SPAN_KIND_PRODUCER, timeMillis, 3L).build();
        return ExportTraceServiceRequest.newBuilder()
                .addResourceSpans(resourceSpans(WINDOW_HUB_SERVICE, LEDGER_NAMESPACE, LEDGER_ENVIRONMENT, producer))
                .build();
    }

    private ExportTraceServiceRequest linkedConsumption(String traceId, String spanId, long timeMillis,
                                                        boolean duplicateLink) {
        Span.Link producerLink = spanLink(LINKED_PRODUCER_TRACE_ID, LINKED_PRODUCER_SPAN_ID);
        Span.Builder consumer = baseSpan(traceId, spanId, null, "consume ledger",
                Span.SpanKind.SPAN_KIND_CONSUMER, timeMillis, 4L)
                .addLinks(spanLink(MISSING_PRODUCER_TRACE_ID, MISSING_PRODUCER_SPAN_ID))
                .addLinks(producerLink);
        if (duplicateLink) {
            consumer.addLinks(producerLink);
        }
        return ExportTraceServiceRequest.newBuilder()
                .addResourceSpans(resourceSpans(WINDOW_CONSUMER_SERVICE, LEDGER_NAMESPACE, LEDGER_ENVIRONMENT,
                        consumer.build()))
                .build();
    }

    private ExportTraceServiceRequest missingProducerConsumption(long timeMillis) {
        Span consumer = baseSpan(MISSING_PRODUCER_CONSUMER_TRACE_ID, MISSING_PRODUCER_CONSUMER_SPAN_ID, null,
                "consume missing ledger event", Span.SpanKind.SPAN_KIND_CONSUMER, timeMillis, 4L)
                .addLinks(spanLink(MISSING_PRODUCER_TRACE_ID, MISSING_PRODUCER_SPAN_ID))
                .build();
        return ExportTraceServiceRequest.newBuilder()
                .addResourceSpans(resourceSpans(MISSING_PRODUCER_CONSUMER_SERVICE, LEDGER_NAMESPACE,
                        LEDGER_ENVIRONMENT, consumer))
                .build();
    }

    private ExportTraceServiceRequest historicalServer(long timeMillis) {
        Span historical = baseSpan(HISTORICAL_TRACE_ID, HISTORICAL_SPAN_ID, null, "GET /historical-ledger",
                Span.SpanKind.SPAN_KIND_SERVER, timeMillis, 5L).build();
        return ExportTraceServiceRequest.newBuilder()
                .addResourceSpans(resourceSpans(HISTORICAL_SERVICE, LEDGER_NAMESPACE, LEDGER_ENVIRONMENT, historical))
                .build();
    }

    private Span.Link spanLink(String traceId, String spanId) {
        return Span.Link.newBuilder()
                .setTraceId(id(traceId))
                .setSpanId(id(spanId))
                .build();
    }

    private Span.Builder baseSpan(String traceId, String spanId, String parentSpanId, String name,
                                  Span.SpanKind kind, long timeMillis, long durationMillis) {
        Span.Builder span = Span.newBuilder()
                .setTraceId(id(traceId))
                .setSpanId(id(spanId))
                .setName(name)
                .setKind(kind)
                .setStartTimeUnixNano(timeMillis * 1_000_000L)
                .setEndTimeUnixNano((timeMillis + durationMillis) * 1_000_000L);
        if (parentSpanId != null) {
            span.setParentSpanId(id(parentSpanId));
        }
        return span;
    }

    private ResourceSpans resourceSpans(String serviceName, String namespace, String environment, Span span) {
        return ResourceSpans.newBuilder()
                .setResource(resource(serviceName, namespace, environment))
                .addScopeSpans(ScopeSpans.newBuilder().addSpans(span))
                .build();
    }

    private Resource resource(String serviceName, String namespace, String environment) {
        return Resource.newBuilder().addAllAttributes(java.util.List.of(
                attribute("service.name", serviceName),
                attribute("service.namespace", namespace),
                attribute("deployment.environment.name", environment))).build();
    }

    private KeyValue attribute(String key, String value) {
        return KeyValue.newBuilder()
                .setKey(key)
                .setValue(AnyValue.newBuilder().setStringValue(value))
                .build();
    }

    private ByteString id(String hex) {
        return ByteString.copyFrom(HexFormat.of().parseHex(hex));
    }

    private String login() throws Exception {
        byte[] body = OBJECT_MAPPER.writeValueAsBytes(Map.of(
                "type", 0,
                "identifier", "admin",
                "credential", "hertzbeat"));
        HttpResponse<byte[]> response = send(postJson("/api/account/auth/form", body, null));
        assertThat(response.statusCode()).isEqualTo(200);
        JsonNode envelope = OBJECT_MAPPER.readTree(response.body());
        assertThat(envelope.path("code").asInt()).isZero();
        String token = envelope.path("data").path("token").asText();
        assertThat(token).isNotBlank();
        return token;
    }

    private void postSignal(String signal, byte[] payload, String token) throws Exception {
        HttpResponse<byte[]> response = send(postProtobuf("/api/otlp/v1/" + signal, payload, token));
        assertThat(response.statusCode())
                .as("OTLP %s response: %s", signal, new String(response.body(), StandardCharsets.UTF_8))
                .isBetween(200, 299);
    }

    private JsonNode authenticatedGet(String path, Map<String, String> parameters, String token) throws Exception {
        HttpResponse<byte[]> response = send(get(path + queryString(parameters), token));
        assertThat(response.statusCode())
                .as("GET %s response: %s", path, new String(response.body(), StandardCharsets.UTF_8))
                .isEqualTo(200);
        JsonNode envelope = OBJECT_MAPPER.readTree(response.body());
        assertThat(envelope.path("code").asInt()).isZero();
        return envelope.path("data");
    }

    private HttpRequest postProtobuf(String path, byte[] body, String token) {
        return authorize(request(path)
                .header("Content-Type", "application/x-protobuf")
                .header("Accept", "application/x-protobuf")
                .POST(HttpRequest.BodyPublishers.ofByteArray(body)), token).build();
    }

    private HttpRequest postJson(String path, byte[] body, String token) {
        return authorize(request(path)
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(body)), token).build();
    }

    private HttpRequest get(String path, String token) {
        return authorize(request(path).header("Accept", "application/json").GET(), token).build();
    }

    private HttpRequest.Builder request(String path) {
        return HttpRequest.newBuilder()
                .uri(URI.create("http://127.0.0.1:" + serverPort + path))
                .timeout(REQUEST_TIMEOUT);
    }

    private HttpRequest.Builder authorize(HttpRequest.Builder builder, String token) {
        if (token != null) {
            builder.header("Authorization", "Bearer " + token);
        }
        return builder;
    }

    private HttpResponse<byte[]> send(HttpRequest request) throws Exception {
        return httpClient.send(request, HttpResponse.BodyHandlers.ofByteArray());
    }

    private String queryString(Map<String, String> parameters) {
        StringBuilder query = new StringBuilder("?");
        parameters.forEach((key, value) -> {
            if (query.length() > 1) {
                query.append('&');
            }
            query.append(URLEncoder.encode(key, StandardCharsets.UTF_8))
                    .append('=')
                    .append(URLEncoder.encode(value, StandardCharsets.UTF_8));
        });
        return query.toString();
    }
}
