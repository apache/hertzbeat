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
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.StreamSupport;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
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
    private static final String REPORTED_TRACE_ID = "61000000000000000000000000000001";
    private static final String REPORTED_CLIENT_SPAN_ID = "6100000000000001";
    private static final String REPORTED_SERVER_SPAN_ID = "6100000000000002";
    private static final String INFERRED_TRACE_ID = "62000000000000000000000000000002";
    private static final String INFERRED_CLIENT_SPAN_ID = "6200000000000001";
    private static final String UNMATCHED_TRACE_ID = "63000000000000000000000000000003";
    private static final String UNMATCHED_CLIENT_SPAN_ID = "6300000000000001";
    private static final String UNMATCHED_SERVER_SPAN_ID = "6300000000000002";

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(REQUEST_TIMEOUT)
            .build();

    @LocalServerPort
    private int serverPort;

    @Test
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

        String route = "/api/topology/relations";
        HttpResponse<byte[]> initial = send(get(route + queryString(parameters), token));
        assertThat(initial.statusCode())
                .as("GET %s response: %s", route, new String(initial.body(), StandardCharsets.UTF_8))
                .isEqualTo(200);

        await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofSeconds(1)).untilAsserted(() -> {
            JsonNode page = authenticatedGet(route, parameters, token);
            assertRelationPage(page, startedAt, windowEnd);
        });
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
        assertThat(edge.isObject()).isTrue();
        assertThat(edge.path("relationType").asText()).isEqualTo("trace-call");
        assertThat(edge.path("relationSource").asText()).isEqualTo("otlp-trace-call");
        assertThat(textValues(edge.path("evidenceBadges"))).contains("otlp-trace-call");
        assertThat(edge.path("sourceEntityId").isNull()).isTrue();
        assertThat(edge.path("targetEntityId").isNull()).isTrue();
        assertThat(edge.path("sourceNodeId").asText()).isNotBlank();
        assertThat(edge.path("targetNodeId").asText()).isNotBlank();
        assertThat(edge.path("firstSeen").asText()).isEqualTo(Instant.ofEpochMilli(observationTime).toString());
        assertThat(edge.path("lastSeen").asText()).isEqualTo(Instant.ofEpochMilli(observationTime).toString());
        assertThat(edge.path("sampleTraceId").asText()).isNotBlank();
        assertThat(edge.path("sampleSpanId").asText()).isNotBlank();
        assertThat(edge.path("redMetrics").path("requestRatePerSecond").asDouble()).isPositive();
        assertThat(edge.path("redMetrics").path("errorCount").asLong()).isZero();
        assertThat(edge.path("redMetrics").path("errorRate").asDouble()).isZero();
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
