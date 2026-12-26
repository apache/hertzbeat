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

import static org.apache.hertzbeat.common.constants.CommonConstants.PARAM_INVALID_CODE;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.google.protobuf.ByteString;
import com.usthe.sureness.subject.support.SurenessSubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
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
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.apache.hertzbeat.alert.dao.SingleAlertDao;
import org.apache.hertzbeat.common.entity.alerter.SingleAlert;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.manager.service.AccountService;
import org.apache.hertzbeat.manager.setup.installation.InstallationCompletionService;
import org.apache.hertzbeat.manager.setup.installation.InstallationFingerprint;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Proves the authenticated public HTTP boundary can ingest, detect, and query all three signals in Greptime.
 */
@SpringBootTest(
        classes = org.apache.hertzbeat.startup.HertzBeatApplication.class,
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "hertzbeat.otlp.grpc.enabled=false",
                "hertzbeat.observability.opencost.url=",
                "hertzbeat.observability.pyroscope-url=",
                "otel.sdk.disabled=true",
                "scheduler.server.enabled=false",
                "spring.datasource.url=jdbc:h2:mem:hertzbeat-authenticated-greptime-e2e;MODE=MYSQL;DB_CLOSE_DELAY=-1",
                "warehouse.store.duckdb.enabled=false",
                "warehouse.store.greptime.username=",
                "warehouse.store.greptime.password="
        })
@Testcontainers
class AuthenticatedGreptimeThreeSignalPublicApiE2eTest extends GreptimeThreeSignalE2eSupport {

    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(20);
    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();
    private static final String CHECKOUT_IMPACT_TRACE = "ce000000000000000000000000000021";
    private static final String WRONG_NAMESPACE = "orders";
    private static final String WRONG_ENVIRONMENT = "staging";
    private static final String WRONG_NAMESPACE_TRACE_ID = "55555555555555555555555555555555";
    private static final String WRONG_NAMESPACE_SPAN_ID = "5555555555555555";
    private static final String WRONG_ENVIRONMENT_TRACE_ID = "66666666666666666666666666666666";
    private static final String WRONG_ENVIRONMENT_SPAN_ID = "6666666666666666";

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(REQUEST_TIMEOUT)
            .build();

    @Autowired
    private InstallationCompletionService installation;

    @Autowired
    private SingleAlertDao singleAlertDao;

    @Autowired
    private AccountService accounts;

    @LocalServerPort
    private int serverPort;

    // The shared container also holds the relation suite's high-cardinality traces.
    // Give this application context its own database while keeping both workspaces together.
    @DynamicPropertySource
    static void authenticatedDatabase(DynamicPropertyRegistry registry) throws Exception {
        String database = "authenticated_" + UUID.randomUUID().toString().replace("-", "");
        String endpoint = "http://" + GREPTIME.getHost() + ":" + GREPTIME.getMappedPort(4000);
        String sql = URLEncoder.encode("CREATE DATABASE " + database, StandardCharsets.UTF_8);
        var request = HttpRequest.newBuilder(URI.create(endpoint + "/v1/sql?db=public"))
                .timeout(REQUEST_TIMEOUT)
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString("sql=" + sql)).build();
        try (var client = HttpClient.newHttpClient()) {
            var response = client.send(request, HttpResponse.BodyHandlers.ofByteArray());
            assertThat(response.statusCode()).isEqualTo(200);
            assertThat(OBJECT_MAPPER.readTree(response.body()).required("output").size()).isOne();
        }
        registry.add("warehouse.store.greptime.database", () -> database);
    }

    @Test
    void authenticatedPublicApiIngestsDetectsAndQueriesThreeSignalsInGreptime() throws Exception {
        initializeAdministrator();
        advertiseCollectorProfile();
        long startedAt = System.currentTimeMillis() - 1_000;
        long signalTimeNanos = System.currentTimeMillis() * 1_000_000L;
        byte[] detectionBody = detectionBody(startedAt);

        assertUnauthenticatedRequestsAreRejected(detectionBody);
        // The production server has a completed installation before catalog writes can take its lock.
        installation.complete(new InstallationFingerprint("a".repeat(64)));
        String adminToken = login();
        assertFederatedSources(adminToken);
        long entityId = createEntity(adminToken, SERVICE_NAME, SERVICE_NAMESPACE, ENVIRONMENT, INSTANCE_ID);
        verifyEntityManagementPatch(adminToken, entityId);
        long mismatchedEntityId = createEntity(
                adminToken, "other-service", SERVICE_NAMESPACE, ENVIRONMENT, INSTANCE_ID);

        postSignal("metrics", metrics(signalTimeNanos).toByteArray(), adminToken);
        postSignal("logs", logs(signalTimeNanos).toByteArray(), adminToken);
        postSignal("traces", traces(signalTimeNanos).toByteArray(), adminToken);
        awaitUnscopedAdminIngest(startedAt, adminToken);
        assertScopedDetectionNotReceived(detectionBody, adminToken);

        String collectorIntakeToken = generateCollectorIntakeToken(adminToken);
        postSignal("metrics", metricWithExemplar(signalTimeNanos).toByteArray(), collectorIntakeToken);
        postSignal("logs", logs(signalTimeNanos).toByteArray(), collectorIntakeToken);
        postSignal("traces", traces(signalTimeNanos).toByteArray(), collectorIntakeToken);

        JsonNode queryContext = awaitReceivedDetection(detectionBody, adminToken);
        assertMismatchedDetectionScopesNotReceived(detectionBody, signalTimeNanos / 1_000_000L, adminToken);
        awaitPublicQueries(queryContext, adminToken);
        assertWindowPreviews(adminToken, signalTimeNanos / 1_000_000L, entityId);
        assertMetricIncident(queryContext, adminToken);
        assertDashboardSources(adminToken, signalTimeNanos / 1_000_000L);
        assertReceiptMeasurements(queryContext, adminToken, signalTimeNanos / 1_000_000L);
        JsonNode inventory = authenticatedGet("/api/ingestion/otlp/metrics/inventory", commonQueryParameters(queryContext), adminToken);
        JsonNode items = inventory.path("items");
        assertThat(items.size()).isEqualTo(1);
        assertThat(items.get(0).path("metricName").asText()).isEqualTo(METRIC_QUERY);
        assertThat(items.get(0).path("lastSampleAt").asLong()).isEqualTo(signalTimeNanos / 1_000_000L);
        assertMismatchedPublicQueriesEmpty(queryContext, adminToken);
        awaitEntityEvidence(entityId, adminToken);
        awaitEntityEvidenceEmpty(mismatchedEntityId, adminToken);
        assertServiceScopedMetricAlertInvestigation(queryContext, adminToken, collectorIntakeToken);

        postSignal("traces", requestLookupTraces(signalTimeNanos).toByteArray(), collectorIntakeToken);
        postSignal("logs", logs(signalTimeNanos, LEGACY_STATUS_FAILURE_TRACE_ID,
                LEGACY_STATUS_FAILURE_SPAN_ID).toByteArray(), collectorIntakeToken);
        awaitRequestLookupFilters(queryContext, adminToken);
        assertTraceDetailDeployment(queryContext, adminToken);
        try {
            applyFiniteTraceTtl();
            assertRequestLookupFilters(queryContext, adminToken);
            assertMissingExactLookupRetention(queryContext, adminToken);
        } finally {
            clearTraceTtlOverride();
        }
        assertCatalogDefinitions(adminToken);
        assertScopedLogFacets(queryContext, adminToken);
        assertLogIssuesAndFindings(queryContext, adminToken);
        assertCatalogPolicies(signalTimeNanos / 1_000_000L, adminToken);
        assertLogConfiguration(adminToken);
        assertQueryProposals(adminToken);
    }

    private void assertFederatedSources(String token) throws Exception {
        String root = "/api/logs/federated";
        assertThat(send(get(root + "/sources", null)).statusCode()).isEqualTo(401);
        assertThat(authenticatedGet(root + "/sources", Map.of(), token).isArray()).isTrue();
        assertThat(send(get(root + "/search?id=unconfigured&start=1&end=2", token)).statusCode()).isEqualTo(404);
        assertThat(send(get(root + "/search?id=unconfigured&start=2&end=1", token)).statusCode()).isEqualTo(400);
    }

    private void assertUnauthenticatedRequestsAreRejected(byte[] detectionBody) throws Exception {
        HttpResponse<byte[]> ingest = send(postProtobuf("/api/otlp/v1/metrics", metrics(
                System.currentTimeMillis() * 1_000_000L).toByteArray(), null));
        assertThat(ingest.statusCode()).isEqualTo(401);

        HttpResponse<byte[]> detection = send(postJson("/api/instrumentation/detect", detectionBody, null));
        assertThat(detection.statusCode()).isEqualTo(401);

        HttpResponse<byte[]> query = send(get("/api/ingestion/otlp/metrics/console", null));
        assertThat(query.statusCode()).isEqualTo(401);
    }

    private void assertWindowPreviews(String token, long timestamp, long entityId) throws Exception {
        String root = "/api/alert/define/preview/";
        String logs = root + "log_window?end=" + (timestamp + 1000);
        Map<String, String> input = Map.of("serviceName", SERVICE_NAME, "serviceNamespace", SERVICE_NAMESPACE,
                "environment", ENVIRONMENT, "searchSyntax", "structured-v1", "search", LOG_BODY);
        var rule = new LinkedHashMap<String, Object>(Map.of("version", 1, "windowMs", 5000, "input", input,
                "comparator", ">", "threshold", 0));
        String expression = OBJECT_MAPPER.writeValueAsString(rule);
        JsonNode rows = catalogData(logs, Map.of("type", "periodic_log", "expr", expression), token);
        assertThat(rows.size()).isOne();
        assertThat(rows.at("/0/start").asLong()).isEqualTo(timestamp - 4000);
        assertThat(rows.at("/0/end").asLong()).isEqualTo(timestamp + 1000);
        assertThat(rows.at("/0/value").asLong()).isPositive();
        assertThat(rows.at("/0/matched").asBoolean()).isTrue();
        assertInvalidWindow(catalogPost(logs, Map.of("type", "periodic_metric", "expr", expression), token));
        var forged = new LinkedHashMap<>(input);
        forged.put("workspaceId", "another-workspace");
        rule.put("input", forged);
        assertInvalidWindow(catalogPost(logs, Map.of("type", "periodic_log", "expr", OBJECT_MAPPER.writeValueAsString(rule)), token));

        var rollup = "rollup_v2:" + OBJECT_MAPPER.writeValueAsString(
                Map.of("mode", "fixed", "aggregation", "max", "intervalSeconds", 15));
        // Other E2E classes share Greptime and can write the same metric for the same service without this entity.
        var metricInput = Map.of("query", METRIC_QUERY, "entityId", Long.toString(entityId),
                "aggregation", "max", "step", "15", "temporalAggregation", rollup);
        String metric = OBJECT_MAPPER.writeValueAsString(Map.of("version", 1, "input", metricInput, "scale", 1,
                "offsetSeconds", 0, "windowSeconds", 300, "reducer", "max", "comparator", ">", "threshold", 0));
        var results = catalogData(root + "metric_window", Map.of("type", "periodic_metric", "expr", metric,
                "provider", "greptime-sql"), token);
        assertThat(results.size()).isOne();
        assertThat(results.at("/0/hertzbeat_entity_id").asText()).isEqualTo(Long.toString(entityId));
        assertThat(results.at("/0/__value__").asDouble()).isEqualTo(1.0);
        assertThat(catalogPost(root + "metric_window", Map.of("type", "periodic_metric", "expr", metric),
                token).statusCode()).isEqualTo(400);
    }

    private void assertInvalidWindow(HttpResponse<byte[]> response) throws Exception {
        assertThat(response.statusCode()).isEqualTo(200);
        var error = OBJECT_MAPPER.readTree(response.body());
        assertThat(error.path("code").asInt(-1)).isEqualTo(PARAM_INVALID_CODE);
        assertThat(error.path("data").isMissingNode() || error.path("data").isNull()).isTrue();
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
        assertThat(response.statusCode()).isBetween(200, 299);
    }

    private String generateCollectorIntakeToken(String adminToken) throws Exception {
        Map<String, String> parameters = Map.of(
                "collectorId", COLLECTOR_ID,
                "workspaceId", "default",
                "expireSeconds", "3600");
        HttpResponse<byte[]> response = send(authorize(request(
                "/api/account/token/collector-intake/generate" + queryString(parameters))
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.noBody()), adminToken).build());
        assertThat(response.statusCode()).isEqualTo(200);
        JsonNode envelope = OBJECT_MAPPER.readTree(response.body());
        assertThat(envelope.path("code").asInt()).isZero();
        String token = envelope.path("data").path("token").asText();
        assertThat(token).isNotBlank();
        return token;
    }

    private void awaitUnscopedAdminIngest(long startedAt, String adminToken) {
        Map<String, String> parameters = new LinkedHashMap<>();
        parameters.put("start", Long.toString(startedAt));
        parameters.put("end", Long.toString(System.currentTimeMillis() + 60_000));
        parameters.put("serviceName", SERVICE_NAME);
        parameters.put("serviceNamespace", SERVICE_NAMESPACE);
        parameters.put("environment", ENVIRONMENT);
        parameters.put("traceId", TRACE_ID);
        parameters.put("pageIndex", "0");
        parameters.put("pageSize", "20");
        await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofSeconds(1)).untilAsserted(() -> {
            JsonNode content = authenticatedGet("/api/logs/list", parameters, adminToken).path("content");
            assertThat(content.isArray()).isTrue();
            assertThat(content.size()).isPositive();
            assertThat(content.get(0).path("resource").has("hertzbeat.collector.id")).isFalse();
        });
    }

    private void assertScopedDetectionNotReceived(byte[] detectionBody, String adminToken) throws Exception {
        HttpResponse<byte[]> response = send(postJson("/api/instrumentation/detect", detectionBody, adminToken));
        assertThat(response.statusCode()).isEqualTo(200);
        JsonNode envelope = OBJECT_MAPPER.readTree(response.body());
        assertThat(envelope.path("code").asInt())
                .as("scoped detection response: %s", envelope)
                .isZero();
        JsonNode data = envelope.path("data");
        assertThat(data.path("signals").path("metrics").path("status").asText()).isNotEqualTo("received");
        assertThat(data.path("signals").path("logs").path("status").asText()).isNotEqualTo("received");
        assertThat(data.path("signals").path("traces").path("status").asText()).isNotEqualTo("received");
        assertThat(data.path("queryJumps").findValuesAsText("enabled")).containsOnly("false");
    }

    private JsonNode awaitReceivedDetection(byte[] detectionBody, String token) {
        JsonNode[] received = new JsonNode[1];
        await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofSeconds(1)).untilAsserted(() -> {
            HttpResponse<byte[]> response = send(postJson("/api/instrumentation/detect", detectionBody, token));
            assertThat(response.statusCode()).isEqualTo(200);
            JsonNode envelope = OBJECT_MAPPER.readTree(response.body());
            assertThat(envelope.path("code").asInt()).isZero();
            JsonNode data = envelope.path("data");
            assertThat(data.path("signals").path("metrics").path("status").asText()).isEqualTo("received");
            assertThat(data.path("signals").path("logs").path("status").asText()).isEqualTo("received");
            assertThat(data.path("signals").path("traces").path("status").asText()).isEqualTo("received");
            assertThat(data.path("queryJumps").isArray()).isTrue();
            assertThat(data.path("queryJumps").size()).isEqualTo(3);
            assertThat(data.path("queryJumps").findValuesAsText("enabled")).containsOnly("true");
            received[0] = data.path("queryJumpContext");
        });
        return received[0];
    }

    private void awaitPublicQueries(JsonNode context, String token) {
        await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofSeconds(1)).untilAsserted(() -> {
            assertMetricsQuery(context, token);
            assertLogsQuery(context, token);
            assertTracesQuery(context, token);
        });
    }

    private void awaitEntityEvidence(long entityId, String token) {
        await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofSeconds(1)).untilAsserted(() -> {
            JsonNode data = authenticatedGet("/api/entities/" + entityId + "/detail", Map.of(), token);
            assertThat(data.path("metricEvidence").findValuesAsText("metricName")).contains(METRIC_NAME);
            assertThat(data.path("logEvidence").findValuesAsText("body")).contains(LOG_BODY);
            assertThat(data.path("traceEvidence").findValuesAsText("traceId")).contains(TRACE_ID);
        });
    }

    private void awaitEntityEvidenceEmpty(long entityId, String token) {
        await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofSeconds(1)).untilAsserted(() -> {
            JsonNode data = authenticatedGet("/api/entities/" + entityId + "/detail", Map.of(), token);
            for (String field : List.of("metricEvidence", "logEvidence", "traceEvidence")) {
                assertThat(data.path(field).isArray()).isTrue();
                assertThat(data.path(field).isEmpty()).isTrue();
            }
        });
    }

    private void assertServiceScopedMetricAlertInvestigation(
            JsonNode context, String adminToken, String collectorIntakeToken) throws Exception {
        long observedAt = System.currentTimeMillis();
        long signalTimeNanos = observedAt * 1_000_000L;
        String wrongNamespaceBody = "wrong-namespace-must-not-leak";
        String wrongEnvironmentBody = "wrong-environment-must-not-leak";

        postSignal("logs", logs(signalTimeNanos, WRONG_NAMESPACE_TRACE_ID, WRONG_NAMESPACE_SPAN_ID,
                wrongNamespaceBody, SERVICE_NAME, WRONG_NAMESPACE, ENVIRONMENT).toByteArray(), collectorIntakeToken);
        postSignal("traces", traces(signalTimeNanos, WRONG_NAMESPACE_TRACE_ID, WRONG_NAMESPACE_SPAN_ID,
                SERVICE_NAME, WRONG_NAMESPACE, ENVIRONMENT).toByteArray(), collectorIntakeToken);
        postSignal("logs", logs(signalTimeNanos, WRONG_ENVIRONMENT_TRACE_ID, WRONG_ENVIRONMENT_SPAN_ID,
                wrongEnvironmentBody, SERVICE_NAME, SERVICE_NAMESPACE, WRONG_ENVIRONMENT).toByteArray(),
                collectorIntakeToken);
        postSignal("traces", traces(signalTimeNanos, WRONG_ENVIRONMENT_TRACE_ID, WRONG_ENVIRONMENT_SPAN_ID,
                SERVICE_NAME, SERVICE_NAMESPACE, WRONG_ENVIRONMENT).toByteArray(), collectorIntakeToken);

        Map<String, String> window = Map.of("start", context.path("startedAt").asText(),
                "end", Long.toString(observedAt + 1));
        awaitScopedSignal(window, adminToken, WRONG_NAMESPACE_TRACE_ID, WRONG_NAMESPACE_SPAN_ID,
                wrongNamespaceBody, WRONG_NAMESPACE, ENVIRONMENT);
        awaitScopedSignal(window, adminToken, WRONG_ENVIRONMENT_TRACE_ID, WRONG_ENVIRONMENT_SPAN_ID,
                wrongEnvironmentBody, SERVICE_NAMESPACE, WRONG_ENVIRONMENT);
        assertOperationSet(window, adminToken, "include", WRONG_ENVIRONMENT_TRACE_ID);
        assertOperationSet(window, adminToken, "exclude");

        Map<String, String> metricLabels = Map.of(
                "alertname", "MetricServiceLatencyHigh",
                "severity", "critical",
                "service_name", SERVICE_NAME,
                "service_namespace", SERVICE_NAMESPACE,
                "deployment_environment_name", ENVIRONMENT);
        long alertId = persistReadBoundaryAlert("default", metricLabels, observedAt);

        JsonNode investigation = authenticatedGet(
                "/api/alerts/" + alertId + "/investigation", window, adminToken);
        assertThat(investigation.path("identity").path("state").asText()).isEqualTo("ready");
        JsonNode identity = investigation.path("identity").path("identity");
        assertThat(identity.path("serviceName").asText()).isEqualTo(SERVICE_NAME);
        assertThat(identity.path("serviceNamespace").asText()).isEqualTo(SERVICE_NAMESPACE);
        assertThat(identity.path("deploymentEnvironment").asText()).isEqualTo(ENVIRONMENT);
        assertThat(investigation.path("alert").path("labels").path("service_name").asText())
                .isEqualTo(SERVICE_NAME);

        assertThat(investigation.path("logs").path("state").asText()).isEqualTo("ready");
        JsonNode records = investigation.path("logs").path("records");
        assertThat(records).isNotEmpty();
        records.forEach(record -> {
            assertThat(record.path("traceId").asText()).isEqualTo(TRACE_ID);
            assertThat(record.path("body").asText()).isEqualTo(LOG_BODY);
        });

        assertThat(investigation.path("traces").path("state").asText())
                .as("trace availability: %s", investigation.path("traces").path("reason"))
                .isEqualTo("ready");
        JsonNode traceRows = investigation.path("traces").path("traces");
        assertThat(traceRows).hasSize(1);
        assertThat(traceRows.get(0).path("traceId").asText()).isEqualTo(TRACE_ID);
        assertThat(traceRows.get(0).path("spanCount").asInt()).isEqualTo(1);

        Map<String, String> conflictingLabels = Map.of(
                "alertname", "ConflictingMetricServiceLatencyHigh",
                "severity", "warning",
                "service.name", SERVICE_NAME,
                "service_name", "inventory-service",
                "service.namespace", SERVICE_NAMESPACE,
                "deployment.environment.name", ENVIRONMENT);
        long conflictingAlertId = persistReadBoundaryAlert("default", conflictingLabels, observedAt);
        JsonNode conflicting = authenticatedGet(
                "/api/alerts/" + conflictingAlertId + "/investigation", window, adminToken);
        assertThat(conflicting.path("identity").path("state").asText()).isEqualTo("unavailable");
        assertThat(conflicting.path("identity").path("reason").asText()).isEqualTo("malformed_data");
        assertThat(conflicting.path("logs").path("reason").asText()).isEqualTo("malformed_data");
        assertThat(conflicting.path("traces").path("reason").asText()).isEqualTo("malformed_data");

        long foreignAlertId = persistReadBoundaryAlert("other-workspace", metricLabels, observedAt);
        HttpResponse<byte[]> foreign = send(get(
                "/api/alerts/" + foreignAlertId + "/investigation" + queryString(window), adminToken));
        assertThat(foreign.statusCode()).isEqualTo(200);
        JsonNode foreignEnvelope = OBJECT_MAPPER.readTree(foreign.body());
        assertThat(foreignEnvelope.path("code").asInt()).isNotZero();
        assertThat(foreignEnvelope.path("msg").asText()).isEqualTo("Alert was not found.");
    }

    private void awaitScopedSignal(Map<String, String> window,
                                   String token,
                                   String traceId,
                                   String spanId,
                                   String body,
                                   String serviceNamespace,
                                   String environment) {
        await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofSeconds(1)).untilAsserted(() -> {
            Map<String, String> parameters = new LinkedHashMap<>(window);
            parameters.put("serviceName", SERVICE_NAME);
            parameters.put("serviceNamespace", serviceNamespace);
            parameters.put("environment", environment);
            parameters.put("traceId", traceId);
            parameters.put("spanId", spanId);
            parameters.put("pageIndex", "0");
            parameters.put("pageSize", "20");

            JsonNode logs = authenticatedGet("/api/logs/list", parameters, token).path("content");
            assertThat(logs.size()).isEqualTo(1);
            assertThat(logs.get(0).path("traceId").asText()).isEqualTo(traceId);
            assertThat(logs.get(0).path("body").asText()).isEqualTo(body);

            JsonNode traces = authenticatedGet("/api/traces/list", parameters, token);
            assertThat(traceIds(traces)).containsExactly(traceId);
        });
    }

    private void assertOperationSet(Map<String, String> window, String token, String match, String... expectedTraceIds)
            throws Exception {
        byte[] body = OBJECT_MAPPER.writeValueAsBytes(Map.of(
                "contract", "trace-operation-set/v1", "requestId", "scoped-" + match,
                "shape", "spans", "population", "matched_spans",
                "window", Map.of("start", Long.parseLong(window.get("start")),
                        "end", Long.parseLong(window.get("end")), "endExclusive", true),
                "scope", Map.of("serviceName", SERVICE_NAME, "serviceNamespace", SERVICE_NAMESPACE,
                        "environment", WRONG_ENVIRONMENT),
                "operationSet", Map.of("match", match, "values", List.of(SPAN_NAME)), "options", Map.of()));
        HttpResponse<byte[]> response = send(postJson("/api/traces/query-v2", body, token));
        assertThat(response.statusCode()).isEqualTo(200);
        JsonNode receipt = OBJECT_MAPPER.readTree(response.body());
        JsonNode scope = receipt.at("/applied/effectiveScope");
        assertThat(scope.path("workspaceId").asText()).isEqualTo("default");
        assertThat(scope.path("environment").asText()).isEqualTo(WRONG_ENVIRONMENT);
        assertThat(traceIds(receipt.at("/evidence/data"))).containsExactlyInAnyOrder(expectedTraceIds);
    }

    private long persistReadBoundaryAlert(String workspaceId, Map<String, String> labels, long activeAt) {
        return singleAlertDao.saveAndFlush(SingleAlert.builder()
                .workspaceId(workspaceId)
                .fingerprint("read-boundary-alert-" + UUID.randomUUID())
                .labels(labels)
                .annotations(Map.of("summary", "Service-scoped metric alert read-boundary fixture"))
                .content("Persisted alert fixture for investigation read-boundary verification")
                .status("firing")
                .triggerTimes(1)
                .startAt(activeAt)
                .activeAt(activeAt)
                .build()).getId();
    }

    private void assertTraceDetailDeployment(JsonNode context, String token) throws Exception {
        String path = "/api/traces/" + LEGACY_STATUS_FAILURE_TRACE_ID;
        Map<String, String> scope = commonQueryParameters(context);
        scope.put("spanId", INVENTORY_SPAN_ID);
        await().atMost(REQUEST_TIMEOUT).untilAsserted(() -> {
            JsonNode match = authenticatedGet(path, scope, token);
            assertThat(match.path("gantt").path("state").asText()).as(match.path("gantt").toString())
                    .isEqualTo("ready");
            assertThat(match.path("gantt").path("detail").findValuesAsText("spanId"))
                    .contains(LEGACY_STATUS_FAILURE_ROOT_SPAN_ID, LEGACY_STATUS_FAILURE_SPAN_ID, INVENTORY_SPAN_ID);
            assertThat(match.path("selectedSpanId").asText()).isEqualTo(INVENTORY_SPAN_ID);
            assertThat(match.path("sameTraceLogs").path("logs").findValuesAsText("spanId"))
                    .contains(LEGACY_STATUS_FAILURE_SPAN_ID);
        });
        Map<String, String> allEnvironments = new LinkedHashMap<>(scope);
        allEnvironments.put("environment", "all");
        assertThat(authenticatedGet(path, allEnvironments, token).path("gantt").path("state").asText())
                .isEqualTo("ready");
        for (String dimension : List.of("environment", "serviceNamespace", "serviceName")) {
            Map<String, String> other = new LinkedHashMap<>(scope);
            other.put(dimension, "other");
            JsonNode miss = authenticatedGet(path, other, token);
            assertThat(miss.path("gantt").path("state").asText()).as(dimension).isEqualTo("empty");
            assertThat(miss.path("sameTraceLogs").path("state").asText()).as(dimension).isEqualTo("empty");
        }
    }

    private void awaitRequestLookupFilters(JsonNode context, String token) {
        await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofSeconds(1)).untilAsserted(() ->
                assertTraceLookup(context, token,
                        Map.of("attributeFilter", "hertzbeat.http.status_class=5xx"),
                        CURRENT_STATUS_FAILURE_TRACE_ID, LEGACY_STATUS_FAILURE_TRACE_ID));
    }

    private void assertRequestLookupFilters(JsonNode context, String token) throws Exception {
        JsonNode exactSpanPage = traceLookupPage(context, token, Map.of("spanId", LEGACY_STATUS_FAILURE_SPAN_ID));
        assertTraceIds(exactSpanPage, Set.of(LEGACY_STATUS_FAILURE_TRACE_ID));
        JsonNode exactSpan = exactSpanPage.path("content").get(0);
        assertThat(exactSpan.path("representativeSpan").path("spanId").asText())
                .isEqualTo(LEGACY_STATUS_FAILURE_SPAN_ID);

        Map<String, String> invalid = commonQueryParameters(context);
        invalid.put("spanId", INVALID_ZERO_SPAN_ID);
        invalid.put("pageIndex", "0");
        invalid.put("pageSize", "20");
        HttpResponse<byte[]> invalidResponse = send(get("/api/traces/list" + queryString(invalid), token));
        assertThat(invalidResponse.statusCode()).isEqualTo(400);
        JsonNode invalidEnvelope = OBJECT_MAPPER.readTree(invalidResponse.body());
        assertThat(invalidEnvelope.path("code").asInt()).isPositive();

        JsonNode missingSpanPage = traceLookupPage(context, token, Map.of("spanId", MISSING_SPAN_ID));
        assertTraceIds(missingSpanPage, Set.of());

        assertTraceLookup(context, token,
                Map.of("attributeFilter", "hertzbeat.http.status_code=500"),
                CURRENT_STATUS_FAILURE_TRACE_ID);
        assertTraceLookup(context, token,
                Map.of("attributeFilter", "hertzbeat.http.status_code=503"),
                LEGACY_STATUS_FAILURE_TRACE_ID);
        assertTraceLookup(context, token,
                Map.of("attributeFilter", "hertzbeat.http.status_class=5xx"),
                CURRENT_STATUS_FAILURE_TRACE_ID, LEGACY_STATUS_FAILURE_TRACE_ID);
        assertTraceLookup(context, token,
                Map.of("minDurationMs", "30", "maxDurationMs", "50"),
                LEGACY_STATUS_FAILURE_TRACE_ID);
        assertTraceLookup(context, token,
                Map.of(
                        "spanId", LEGACY_STATUS_FAILURE_SPAN_ID,
                        "attributeFilter", "hertzbeat.http.status_class=5xx",
                        "minDurationMs", "30",
                        "maxDurationMs", "50"),
                LEGACY_STATUS_FAILURE_TRACE_ID);
    }

    private void assertMissingExactLookupRetention(JsonNode context, String token) throws Exception {
        long recentEnd = System.currentTimeMillis();
        assertMissingExactLookupPages(context, token, recentEnd, false);
        assertMissingExactLookupPages(
                context, token, recentEnd - Duration.ofHours(2).toMillis(), true);
    }

    private void assertMissingExactLookupPages(JsonNode context, String token, long end, boolean outsideRetention)
            throws Exception {
        assertMissingExactLookupPage(context, token, end, Map.of("spanId", MISSING_SPAN_ID), outsideRetention);
        assertMissingExactLookupPage(context, token, end, Map.of("traceId", MISSING_TRACE_ID), outsideRetention);
    }

    private void assertMissingExactLookupPage(JsonNode context, String token, long end,
                                              Map<String, String> filters, boolean outsideRetention) throws Exception {
        Map<String, String> parameters = commonQueryParameters(context);
        parameters.put("start", Long.toString(end - Duration.ofMinutes(1).toMillis()));
        parameters.put("end", Long.toString(end));
        parameters.put("pageIndex", "0");
        parameters.put("pageSize", "20");
        parameters.putAll(filters);
        JsonNode page = authenticatedGet("/api/traces/list", parameters, token);
        assertTraceIds(page, Set.of());
        assertThat(page.path("query").has("outsideRetention")).isEqualTo(outsideRetention);
        if (outsideRetention) {
            assertThat(page.path("query").path("outsideRetention").asBoolean()).isTrue();
        }
    }

    private void assertTraceLookup(JsonNode context, String token, Map<String, String> filters,
                                   String... expectedTraceIds) throws Exception {
        assertTraceIds(traceLookupPage(context, token, filters), Set.of(expectedTraceIds));
    }

    private JsonNode traceLookupPage(JsonNode context, String token, Map<String, String> filters) throws Exception {
        Map<String, String> parameters = commonQueryParameters(context);
        parameters.put("pageIndex", "0");
        parameters.put("pageSize", "20");
        parameters.putAll(filters);
        return authenticatedGet("/api/traces/list", parameters, token);
    }

    private void assertTraceIds(JsonNode page, Set<String> expectedTraceIds) {
        assertThat(page.path("content").isArray()).isTrue();
        assertThat(traceIds(page)).containsExactlyInAnyOrderElementsOf(expectedTraceIds);
    }

    private Set<String> traceIds(JsonNode page) {
        Set<String> traceIds = new LinkedHashSet<>();
        page.path("content").forEach(trace -> traceIds.add(trace.path("traceId").asText()));
        return traceIds;
    }

    private void assertMismatchedPublicQueriesEmpty(JsonNode context, String token) throws Exception {
        for (String dimension : List.of("serviceName", "serviceNamespace", "environment")) {
            Map<String, String> parameters = commonQueryParameters(context);
            parameters.put(dimension, "outside-the-selected-scope");
            assertPublicQueriesEmpty(parameters, token);
        }
    }

    private void assertPublicQueriesEmpty(Map<String, String> parameters, String token) throws Exception {
        Map<String, String> metricParameters = new LinkedHashMap<>(parameters);
        metricParameters.put("query", METRIC_QUERY);
        metricParameters.put("step", "1");
        metricParameters.put("limit", "20");
        JsonNode metrics = authenticatedGet("/api/ingestion/otlp/metrics/console", metricParameters, token);
        JsonNode series = metrics.path("stats").path("nonEmptySeries");
        assertThat(series.isIntegralNumber()).isTrue();
        assertThat(series.asInt()).isZero();

        Map<String, String> pageParameters = new LinkedHashMap<>(parameters);
        pageParameters.put("pageIndex", "0");
        pageParameters.put("pageSize", "20");
        for (String path : List.of("/api/logs/list", "/api/traces/list")) {
            JsonNode content = authenticatedGet(path, pageParameters, token).path("content");
            assertThat(content.isArray()).isTrue();
            assertThat(content.isEmpty()).isTrue();
        }
    }

    private void assertMetricsQuery(JsonNode context, String token) throws Exception {
        Map<String, String> parameters = commonQueryParameters(context);
        parameters.put("query", METRIC_QUERY);
        parameters.put("step", "1");
        parameters.put("limit", "20");
        JsonNode data = authenticatedGet("/api/ingestion/otlp/metrics/console", parameters, token);
        assertThat(data.path("context").path("collectorId").asText()).isEqualTo(COLLECTOR_ID);
        assertThat(data.path("context").path("instance").asText()).isEqualTo(INSTANCE_ID);
        assertThat(data.path("context").path("endpoint").asText()).isEqualTo(ENDPOINT);
        assertThat(data.path("stats").path("nonEmptySeries").asInt()).isPositive();
        assertThat(data.path("results").path("frames").isArray()).isTrue();
        assertThat(data.path("results").path("frames").size()).isPositive();
    }

    private void assertLogsQuery(JsonNode context, String token) throws Exception {
        Map<String, String> parameters = commonQueryParameters(context);
        parameters.put("traceId", TRACE_ID);
        parameters.put("spanId", SPAN_ID);
        parameters.put("severityText", "INFO");
        parameters.put("search", LOG_BODY);
        parameters.put("pageIndex", "0");
        parameters.put("pageSize", "20");
        JsonNode content = authenticatedGet("/api/logs/list", parameters, token).path("content");
        assertThat(content.isArray()).isTrue();
        assertThat(content.size()).isEqualTo(1);
        JsonNode log = content.get(0);
        assertThat(log.path("body").asText()).isEqualTo(LOG_BODY);
        assertThat(log.path("traceId").asText()).isEqualTo(TRACE_ID);
        assertThat(log.path("spanId").asText()).isEqualTo(SPAN_ID);
        assertThat(log.path("resource").path("hertzbeat.collector.id").asText()).isEqualTo(COLLECTOR_ID);
        assertThat(log.path("resource").path("service.instance.id").asText()).isEqualTo(INSTANCE_ID);
        assertThat(log.path("attributes").path("http.route").asText()).isEqualTo(ENDPOINT);
    }

    private void assertTracesQuery(JsonNode context, String token) throws Exception {
        Map<String, String> parameters = commonQueryParameters(context);
        parameters.put("traceId", TRACE_ID);
        parameters.put("operationName", SPAN_NAME);
        parameters.put("spanScope", "root");
        parameters.put("pageIndex", "0");
        parameters.put("pageSize", "20");
        JsonNode content = authenticatedGet("/api/traces/list", parameters, token).path("content");
        assertThat(content.isArray()).isTrue();
        assertThat(content.size()).isEqualTo(1);
        JsonNode trace = content.get(0);
        assertThat(trace.path("traceId").asText()).isEqualTo(TRACE_ID);
        assertThat(trace.path("rootSpanId").asText()).isEqualTo(SPAN_ID);
        assertThat(trace.path("serviceName").asText()).isEqualTo(SERVICE_NAME);
        assertThat(trace.path("resourceAttributes").path("hertzbeat.collector.id").asText())
                .isEqualTo(COLLECTOR_ID);
        assertThat(trace.path("resourceAttributes").path("service.instance.id").asText())
                .isEqualTo(INSTANCE_ID);
    }

    private JsonNode authenticatedGet(String path, Map<String, String> parameters, String token) throws Exception {
        HttpResponse<byte[]> response = send(get(path + queryString(parameters), token));
        assertThat(response.statusCode()).isEqualTo(200);
        JsonNode envelope = OBJECT_MAPPER.readTree(response.body());
        assertThat(envelope.path("code").asInt()).isZero();
        return envelope.path("data");
    }

    private Map<String, String> commonQueryParameters(JsonNode context) {
        Map<String, String> parameters = new LinkedHashMap<>();
        parameters.put("start", context.path("startedAt").asText());
        parameters.put("end", Long.toString(context.path("detectedAt").asLong() + 60_000));
        parameters.put("serviceName", context.path("serviceName").asText());
        parameters.put("serviceNamespace", context.path("serviceNamespace").asText());
        parameters.put("environment", context.path("environment").asText());
        parameters.put("collectorId", context.path("collectorId").asText());
        parameters.put("instance", context.path("serviceInstanceId").asText());
        parameters.put("endpoint", context.path("endpoint").asText());
        return parameters;
    }

    private void assertDashboardSources(String token, long timestamp) throws Exception {
        String root = "/api/signal/dashboard-";
        var monitors = authenticatedGet(root + "monitors", Map.of("search", "unconfigured-monitor"), token);
        assertThat(monitors.isArray()).isTrue();
        assertThat(monitors).isEmpty();
        var window = Map.of("start", Long.toString(timestamp - 1_000), "end", Long.toString(timestamp + 1_000));
        var timeline = authenticatedGet(root + "alert-events", window, token);
        assertThat(timeline.path("events").isArray()).isTrue();
        assertThat(timeline.path("truncated").isBoolean()).isTrue();
        assertThat(send(get(root + "alert-events?start=10&end=9", token)).statusCode()).isEqualTo(400);
        assertThat(authenticatedGet(root + "actions/targets", Map.of(), token).isArray()).isTrue();
        var action = Map.of("type", "webhook", "name", "Test", "method", "POST", "contentType", "json",
                "batchMode", "individual", "url", "https://unconfigured.invalid/receive");
        byte[] body = OBJECT_MAPPER.writeValueAsBytes(Map.of("action", action, "row", Map.of("value", 1)));
        assertThat(send(postJson(root + "actions/preview", body, token)).statusCode()).isEqualTo(403);
    }

    private void assertReceiptMeasurements(JsonNode context, String token, long timestamp) throws Exception {
        String path = "/api/ingestion/otlp/metrics/";
        var scope = commonQueryParameters(context);
        scope.put("query", METRIC_QUERY);
        scope.put("temporalAggregation", "rollup_samples:raw");
        var measured = authenticatedGet(path + "console", scope, token);
        assertThat(measured.path("queryMode").asText()).isEqualTo("observations");
        var frames = measured.at("/results/frames");
        assertThat(frames).hasSize(1);
        assertThat(frames.at("/0/data")).hasSize(1);
        assertThat(frames.at("/0/data/0/0").asLong()).isEqualTo(timestamp);
        assertThat(frames.at("/0/data/0/1").asDouble()).isEqualTo(1.0);
        var following = new LinkedHashMap<>(scope);
        following.put("start", Long.toString(timestamp + 1));
        following.put("end", Long.toString(timestamp + 30_000));
        assertThat(authenticatedGet(path + "console", following, token).at("/stats/nonEmptySeries").asInt(-1)).isZero();
        scope.remove("temporalAggregation");
        scope.put("evidence", "cardinality");
        var cardinality = authenticatedGet(path + "inventory", scope, token);
        assertThat(cardinality.path("metric").asText()).isEqualTo(METRIC_QUERY);
        assertThat(cardinality.path("state").asText()).isEqualTo("ready");
        scope.put("evidence", "exemplars");
        var exemplars = authenticatedGet(path + "console", scope, token);
        assertThat(exemplars.path("status").asText()).isEqualTo("available");
        assertThat(exemplars.path("exemplars")).hasSize(1);
        var observation = exemplars.at("/exemplars/0");
        assertThat(observation.path("traceId").asText()).isEqualTo(TRACE_ID);
        assertThat(observation.path("spanId").asText()).isEqualTo(SPAN_ID);
        assertThat(observation.path("timeUnixNano").asLong()).isEqualTo(timestamp * 1_000_000L - 1);
        scope.put("start", Long.toString(timestamp + 1));
        assertThat(authenticatedGet(path + "console", scope, token).path("exemplars")).isEmpty();
    }

    private void assertLogIssuesAndFindings(JsonNode context, String token) throws Exception {
        var time = commonQueryParameters(context);
        var issues = authenticatedGet("/api/logs/error-issues", Map.of("source", "external",
                "start", time.get("start"), "end", time.get("end")), token);
        assertThat(issues.path("state").asText()).isEqualTo("ready");
        assertThat(issues.path("items").isArray()).isTrue();

        String root = "/api/log-findings";
        assertThat(send(get(root, null)).statusCode()).isEqualTo(401);
        String key = UUID.randomUUID().toString();
        String path = root + "/" + key;
        var cell = OBJECT_MAPPER.readTree("""
                {"kind":"log","title":"Sample","query":{"signal":"logs","timeRange":"last-30m","start":1000,
                "end":1200,"timeZone":"UTC","source":"external"},"record":{"logRecordUid":"order",
                "timeUnixNano":"1100000000","observedTimeUnixNano":null,"severityNumber":17,"severityText":"ERROR",
                "body":"Failed","traceFlags":null,"traceId":null,"spanId":null,"attributes":{},"resource":null,
                "resourceSchemaUrl":null,"instrumentationScope":null,"scopeSchemaUrl":null,"droppedAttributesCount":0}}
                """);
        var edit = Map.of("cell", cell);
        var created = putLogPolicy(path, edit, token, 200);
        assertThat(created.path("key").asText()).isEqualTo(key);
        assertThat(created.path("revision").asLong(-1)).isZero();
        putLogPolicy(path, edit, token, 409);
        var items = authenticatedGet(root, Map.of(), token).path("items");
        assertThat(items).hasSize(1);
        assertThat(items.at("/0/cell/title").asText()).isEqualTo("Sample");
        assertThat(send(authorize(request(path + "?revision=1").DELETE(), token).build()).statusCode()).isEqualTo(409);
        assertThat(send(authorize(request(path + "?revision=0").DELETE(), token).build()).statusCode()).isEqualTo(200);
        assertThat(authenticatedGet(root, Map.of(), token).path("items")).isEmpty();
    }

    private void assertScopedLogFacets(JsonNode context, String token) throws Exception {
        var scope = commonQueryParameters(context);
        String path = "/api/logs/facets/values";
        scope.put("field", "builtin:serviceName");
        var values = authenticatedGet(path, scope, token);
        assertThat(values.at("/field/id").asText()).isEqualTo("builtin:serviceName");
        assertThat(values.at("/values/0/value").asText()).isEqualTo(SERVICE_NAME);
        assertThat(values.at("/values/0/count").asLong()).isPositive();
        scope.put("serviceNamespace", "absent-namespace");
        assertThat(authenticatedGet(path, scope, token).path("values")).isEmpty();
        scope.put("field", "builtin:invalid");
        assertThat(send(get(path + queryString(scope), token)).statusCode()).isEqualTo(400);
    }

    private void assertCatalogDefinitions(String token) throws Exception {
        assertMetricCatalog(token);
        String path = "/api/metrics/derived";
        String name = "derived.requests";
        Map<String, Object> draft = new LinkedHashMap<>();
        draft.put("name", name);
        draft.put("definition", Map.of("a", METRIC_QUERY, "formula", "a"));
        assertThat(catalogPost(path + "?source=self", draft, token).statusCode()).isEqualTo(400);
        var saved = catalogData(path, draft, token);
        assertThat(saved.path("revision").asText()).isNotBlank();
        assertThat(authenticatedGet(path, Map.of(), token).at("/items/0")).isEqualTo(saved);
        draft.put("revision", saved.path("revision").asText());
        draft.put("definition", Map.of("a", METRIC_QUERY, "b", METRIC_QUERY, "formula", "a / (a + b)"));
        var revised = catalogData(path, draft, token);
        assertThat(revised.path("revision")).isNotEqualTo(saved.path("revision"));
        assertThat(catalogPost(path, draft, token).statusCode()).isEqualTo(409);
        String resource = path + "/" + name + "?revision=";
        assertThat(send(authorize(request(resource + saved.path("revision").asText()).DELETE(), token).build()).statusCode()).isEqualTo(409);
        assertThat(send(authorize(request(resource + revised.path("revision").asText()).DELETE(), token).build()).statusCode()).isEqualTo(200);
        assertThat(authenticatedGet(path, Map.of(), token).path("items")).isEmpty();
    }

    private void assertCatalogPolicies(long timestamp, String token) throws Exception {
        Map<String, Object> window = Map.of("start", timestamp - 60_000L, "end", timestamp + 1000L);
        var history = new LinkedHashMap<>(window);
        history.put("prefix", METRIC_QUERY);
        history.put("kind", "historical");
        history.put("setting", "enable");
        var preview = applyCatalogChange("governance", "preview", history, token);
        assertThat(preview.at("/rows/0/current").asText()).isEqualTo("inherit");
        var tags = new LinkedHashMap<>(window);
        tags.put("names", List.of(METRIC_QUERY));
        tags.put("policy", Map.of("mode", "include", "tags", List.of()));
        var estimate = applyCatalogChange("tag-policy", "estimate", tags, token);
        assertThat(estimate.at("/rows/0/measured/state").asText()).isEqualTo("ready");
    }

    private JsonNode applyCatalogChange(String policy, String operation, Map<String, Object> draft, String token) throws Exception {
        String path = "/api/metrics/catalog/" + policy + "/";
        assertThat(catalogPost(path + operation + "?source=self", draft, token).statusCode()).isEqualTo(400);
        var result = catalogData(path + operation, draft, token);
        assertThat(result.at("/rows/0/metric").asText()).isEqualTo(METRIC_QUERY);
        assertThat(result.path("applicable").asBoolean()).isTrue();
        assertThat(result.path("receipt").asText()).isNotBlank();
        draft.put("receipt", result.path("receipt").asText());
        catalogData(path + "apply", draft, token);
        assertThat(catalogPost(path + "apply", draft, token).statusCode()).isEqualTo(409);
        return result;
    }

    private void assertMetricCatalog(String token) throws Exception {
        String usage = "/api/metrics/catalog/usage";
        for (var kind : List.of("dashboards", "alerts")) {
            var assets = authenticatedGet(usage, Map.of("metric", METRIC_QUERY, "kind", kind), token);
            assertThat(assets.path("items").isArray()).isTrue();
            assertThat(assets.path("incomplete").isBoolean()).isTrue();
        }
        String path = "/api/metrics/layout/catalog/columns";
        var before = authenticatedGet(path, Map.of(), token);
        var layout = Map.of("visible", List.of("metricName", "source"), "widths", Map.of("source", 192));
        Map<String, Object> draft = new LinkedHashMap<>();
        draft.put("revision", before.path("revision").asText(null));
        draft.put("layout", layout);
        var put = authorize(request(path).header("Content-Type", "application/json")
                .PUT(HttpRequest.BodyPublishers.ofByteArray(OBJECT_MAPPER.writeValueAsBytes(draft))), token).build();
        var response = send(put);
        assertThat(response.statusCode()).isEqualTo(200);
        var saved = OBJECT_MAPPER.readTree(response.body()).path("data");
        assertThat(saved.path("revision").asText()).isNotBlank();
        assertThat(saved.at("/layout/widths/source").asInt()).isEqualTo(192);
        assertThat(authenticatedGet(path, Map.of(), token)).isEqualTo(saved);
        assertThat(send(put).statusCode()).isEqualTo(409);
    }

    private JsonNode catalogData(String path, Map<String, Object> draft, String token) throws Exception {
        var response = catalogPost(path, draft, token);
        assertThat(response.statusCode()).as(path).isEqualTo(200);
        var envelope = OBJECT_MAPPER.readTree(response.body());
        assertThat(envelope.path("code").asInt(-1)).as(path).isZero();
        return envelope.path("data");
    }

    private HttpResponse<byte[]> catalogPost(String path, Map<String, Object> draft, String token) throws Exception {
        return send(postJson(path, OBJECT_MAPPER.writeValueAsBytes(draft), token));
    }

    private void assertQueryProposals(String token) throws Exception {
        for (String signal : List.of("metrics", "logs")) {
            String path = "/api/" + signal + "/query-proposal";
            assertThat(catalogPost(path + "?source=external", Map.of(), null).statusCode()).isEqualTo(401);
            assertThat(catalogPost(path + "?source=external", Map.of(), token).statusCode()).isEqualTo(400);
        }
        // This workspace is not authorized to read the dedicated self telemetry store.
        assertThat(catalogPost("/api/logs/query-proposal?source=self", Map.of(), token).statusCode()).isEqualTo(403);
        var literal = catalogData("/api/logs/query-proposal?source=external",
                Map.of("question", "count", "scope", Map.of("start", "10", "end", "100", "search", "status:error")), token);
        assertThat(literal.path("state").asText()).isEqualTo("literal");
        var unsupported = catalogData("/api/metrics/query-proposal?source=self", Map.of(), token);
        assertThat(unsupported.path("state").asText()).isEqualTo("unsupported");
        var tooWide = catalogData("/api/metrics/query-proposal?source=external",
                Map.of("question", "count", "scope", Map.of("start", 1, "end", 86_400_002L)), token);
        assertThat(tooWide.path("state").asText()).isEqualTo("narrow_scope");
    }

    private void assertLogConfiguration(String token) throws Exception {
        String root = "/api/logs/pipelines";
        var initial = authenticatedGet(root, Map.of(), token);
        assertThat(initial.path("pipelines")).isEmpty();
        var remove = Map.of("type", "exclude_attribute", "source", "sample_key", "preserveSource", false);
        var policies = List.of(Map.of("name", "Remove test field", "query", "*", "enabled", true, "processors", List.of(remove)));
        String sample = """
                {"resourceLogs":[{"scopeLogs":[{"logRecords":[{"body":{"stringValue":"preview"},
                 "attributes":[{"key":"sample_key","value":{"stringValue":"remove"}}]}]}]}]}
                """;
        var preview = catalogData(root + "/preview", Map.of("sample", sample, "pipelines", policies), token);
        assertThat(preview.at("/steps/0/matched").asInt()).isOne();
        assertThat(preview.at("/steps/0/changed").asInt()).isOne();
        assertThat(preview.path("output").asText()).contains("preview").doesNotContain("sample_key");
        assertThat(authenticatedGet(root, Map.of(), token)).isEqualTo(initial);
        var change = Map.of("pipelines", policies, "revision", initial.path("revision").asLong());
        var saved = putLogPolicy(root, change, token, 200);
        assertThat(saved.path("revision").asLong()).isEqualTo(initial.path("revision").asLong() + 1);
        putLogPolicy(root, change, token, 409);
        assertThat(authenticatedGet(root, Map.of(), token).at("/pipelines/0/name").asText()).isEqualTo("Remove test field");
        var cleared = putLogPolicy(root, Map.of("revision", saved.path("revision").asLong(), "pipelines", List.of()), token, 200);
        assertThat(cleared.path("pipelines")).isEmpty();
        assertThat(authenticatedGet("/api/logs/generated-metrics", Map.of(), token).path("rules").isArray()).isTrue();
        assertThat(authenticatedGet("/api/logs/archives", Map.of(), token).at("/policy/rules").isArray()).isTrue();
        String tables = "/api/metrics/reference-tables";
        var reference = catalogData(tables, Map.of("name", "products", "primaryKey", "id", "csv", "id,name\n01,coffee"), token);
        assertThat(reference.path("rowCount").asInt()).isOne();
        assertThat(authenticatedGet(tables + "/products", Map.of(), token)).isEqualTo(reference);
        assertThat(send(authorize(request(tables + "/products?revision=" + reference.path("revision").asText()).DELETE(), token).build())
                .statusCode()).isEqualTo(200);
    }

    private JsonNode putLogPolicy(String path, Map<String, ?> change, String token, int status) throws Exception {
        var response = send(authorize(request(path).header("Content-Type", "application/json")
                .PUT(HttpRequest.BodyPublishers.ofByteArray(OBJECT_MAPPER.writeValueAsBytes(change))), token).build());
        assertThat(response.statusCode()).as(path).isEqualTo(status);
        return OBJECT_MAPPER.readTree(response.body()).path("data");
    }

    private void assertMetricIncident(JsonNode context, String token) throws Exception {
        Map<String, String> parameters = commonQueryParameters(context);
        parameters.put("query", METRIC_QUERY);
        parameters.put("step", "1");
        JsonNode data = authenticatedGet("/api/ingestion/otlp/metrics/console", parameters, token);
        JsonNode frames = data.path("results").path("frames");
        assertThat(frames).isNotEmpty();
        var query = new LinkedHashMap<String, Object>(parameters);
        query.put("start", Long.parseLong(parameters.get("start")));
        query.put("end", Long.parseLong(parameters.get("end")));
        query.put("signal", "metrics");
        query.put("timeRange", "last-1h");
        query.put("timeZone", "UTC");
        var read = new LinkedHashMap<String, Object>();
        read.put("params", parameters);
        read.put("query", data.get("query"));
        read.put("datasource", data.get("datasource"));
        read.put("queryMode", data.get("queryMode"));
        read.put("frames", List.of());
        var signal = new LinkedHashMap<String, Object>();
        signal.put("query", query);
        signal.put("quickTitle", null);
        signal.put("reads", List.of(read));
        var declaration = Map.of("title", "HTTP metric receipt", "severity", "SEV5", "signal", signal);
        String path = "/api/incidents/" + UUID.randomUUID();
        assertThat(putIncident(path, declaration, token).statusCode()).isEqualTo(409);
        read.put("frames", frames);
        assertThat(putIncident(path, declaration, token).statusCode()).isEqualTo(200);
        assertThat(putIncident(path, declaration, token).statusCode()).isEqualTo(200);
        JsonNode saved = authenticatedGet(path, Map.of(), token);
        assertThat(saved.path("title").asText()).isEqualTo("HTTP metric receipt");
        assertThat(saved.path("signal").path("reads").path(0).path("frames")).isEqualTo(frames);
    }

    private HttpResponse<byte[]> putIncident(String path, Object declaration, String token) throws Exception {
        return send(authorize(request(path).header("Content-Type", "application/json")
                .PUT(HttpRequest.BodyPublishers.ofByteArray(OBJECT_MAPPER.writeValueAsBytes(declaration))), token).build());
    }

    private byte[] detectionBody(long startedAt) throws Exception {
        Map<String, Object> service = Map.of(
                "name", SERVICE_NAME,
                "namespace", SERVICE_NAMESPACE,
                "environment", ENVIRONMENT,
                "serviceInstanceId", INSTANCE_ID,
                "endpoint", ENDPOINT);
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("schemaVersion", 2);
        request.put("sourceKind", "quick_start");
        request.put("recipeId", "opentelemetry_telemetrygen");
        request.put("environment", "vm");
        request.put("platform", "linux_amd64");
        request.put("service", service);
        request.put("intakeProfileId", "collector:" + COLLECTOR_ID);
        request.put("startedAt", startedAt);
        return OBJECT_MAPPER.writeValueAsBytes(request);
    }

    private void assertMismatchedDetectionScopesNotReceived(byte[] detectionBody, long signalTime, String token)
            throws Exception {
        ObjectNode base = (ObjectNode) OBJECT_MAPPER.readTree(detectionBody);
        assertCollectorMismatchRejected(base.deepCopy().put("intakeProfileId", "collector:other"), token);
        List<ObjectNode> mismatches = List.of(
                withServiceField(base, "name", "other-service"),
                withServiceField(base, "namespace", "other-namespace"),
                withServiceField(base, "environment", "other-environment"),
                withServiceField(base, "serviceInstanceId", "other-instance"),
                withServiceField(base, "endpoint", "/other-endpoint"),
                base.deepCopy().put("startedAt", signalTime + 1));
        for (ObjectNode mismatch : mismatches) {
            assertScopedDetectionNotReceived(OBJECT_MAPPER.writeValueAsBytes(mismatch), token);
        }
    }

    private void assertCollectorMismatchRejected(ObjectNode mismatch, String token) throws Exception {
        HttpResponse<byte[]> response = send(postJson(
                "/api/instrumentation/detect", OBJECT_MAPPER.writeValueAsBytes(mismatch), token));
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(OBJECT_MAPPER.readTree(response.body()).path("code").asInt()).isNotZero();
    }

    private ObjectNode withServiceField(ObjectNode base, String field, String value) {
        ObjectNode mismatch = base.deepCopy();
        ((ObjectNode) mismatch.path("service")).put(field, value);
        return mismatch;
    }

    @Test
    void frontendImpactFollowsProxyAncestryInTheAuthenticatedWorkspace() throws Exception {
        initializeAdministrator();
        installation.complete(new InstallationFingerprint("a".repeat(64)));
        String home = login();
        String otherWorkspace = "checkout-impact-sibling";
        String other = provisionWorkspaceToken(otherWorkspace);
        long start = System.currentTimeMillis();
        byte[] declined = checkoutImpactTrace(start, false);
        postSignal("traces", declined, home);
        postSignal("traces", checkoutImpactTrace(start, true), other);
        postSignal("traces", declined, home);

        String route = "/api/entities/services/observations/context/frontend-impact";
        var scope = new LinkedHashMap<>(Map.of(
                "serviceName", "checkout-impact-orders", "serviceNamespace", "commerce", "environment", "proof",
                "start", Long.toString(start), "end", Long.toString(start + 100)));
        verifyAdditionalServiceSources(scope, home);
        String path = route + queryString(scope);
        String homeWorkspace = AuthTokenScopes.DEFAULT_WORKSPACE_ID;
        for (var foreign : List.of(workspaceGet(path, home, otherWorkspace), workspaceGet(path, other, homeWorkspace))) {
            var denied = send(foreign);
            assertThat(denied.statusCode()).isEqualTo(403);
            var envelope = OBJECT_MAPPER.readTree(denied.body());
            assertThat(envelope.required("code").asInt(-1)).isEqualTo(403);
            assertThat(envelope.hasNonNull("data")).isFalse();
        }

        var identified = awaitCheckoutImpact(workspaceGet(path, home, homeWorkspace));
        var anonymous = awaitCheckoutImpact(workspaceGet(path, other, otherWorkspace));
        assertCheckoutImpact(identified, start + 5, "/checkout", 0, 0);
        assertCheckoutImpact(anonymous, start + 5, "/guest/checkout", 1, 1);
        var known = OBJECT_MAPPER.readTree("""
                {"distinct":1,"affected":0,"identifiedRequests":1,"affectedIdentifiedRequests":0}
                """);
        var missing = OBJECT_MAPPER.readTree("""
                {"distinct":null,"affected":null,"identifiedRequests":0,"affectedIdentifiedRequests":0}
                """);
        for (String dimension : List.of("users", "accounts")) {
            assertThat(identified.required(dimension)).as(dimension).isEqualTo(known);
            assertThat(anonymous.required(dimension)).as(dimension).isEqualTo(missing);
        }
        assertThat(identified.required("sessions")).isEqualTo(known);
        assertThat(anonymous.required("sessions")).isEqualTo(OBJECT_MAPPER.readTree("""
                {"distinct":1,"affected":1,"identifiedRequests":1,"affectedIdentifiedRequests":1}
                """));

        scope.put("operation", "apply_coupon");
        var excluded = authenticatedGet(route, scope, other);
        assertThat(excluded.required("status").textValue()).isEqualTo("NO_MATCHING_ACTIVITY");
        assertThat(excluded.required("backendRequests").asInt(-1)).isEqualTo(2);
        assertThat(excluded.required("linkedBackendRequests").asInt(-1)).isOne();
        assertThat(excluded.required("browserRequests").asInt(-1)).isZero();
        assertThat(excluded.required("sample").isNull()).isTrue();
    }

    private void verifyAdditionalServiceSources(Map<String, String> scope, String token) throws Exception {
        String prefix = "/api/entities/services/observations/";
        JsonNode cost = authenticatedGet(prefix + "costs/configuration", Map.of(), token);
        assertThat(cost.isBoolean()).isTrue();
        assertThat(cost.booleanValue()).isFalse();
        JsonNode profiles = authenticatedGet(prefix + "profiling", scope, token);
        assertThat(profiles.required("configured").booleanValue()).isFalse();
        assertThat(profiles.required("types").isEmpty()).isTrue();
        JsonNode findings = authenticatedGet(prefix + "profiling/insights", scope, token);
        assertThat(findings.requiredAt("/coverage/cpu").textValue()).isEqualTo("UNCONFIGURED");
        JsonNode infrastructure = authenticatedGet(prefix + "context/infrastructure-insights", scope, token);
        assertThat(infrastructure.required("status").textValue()).isEqualTo("NO_DATA");
        for (JsonNode data : List.of(findings, infrastructure)) {
            assertThat(data.required("start").asText()).isEqualTo(scope.get("start"));
            assertThat(data.required("end").asText()).isEqualTo(scope.get("end"));
        }
    }

    private HttpRequest workspaceGet(String path, String token, String workspace) {
        return authorize(request(path).header(AuthTokenScopes.WORKSPACE_ID_HEADER, workspace), token).GET().build();
    }

    private JsonNode awaitCheckoutImpact(HttpRequest request) {
        return await().atMost(Duration.ofSeconds(30)).until(() -> {
            var response = send(request);
            assertThat(response.statusCode()).isEqualTo(200);
            var envelope = OBJECT_MAPPER.readTree(response.body());
            assertThat(envelope.required("code").asInt(-1)).isZero();
            var data = envelope.required("data");
            assertThat(data.toString().contains("e2e-private-")).as("opaque browser identities exposed").isFalse();
            return data;
        }, data -> "OBSERVED".equals(data.path("status").textValue()));
    }

    private void assertCheckoutImpact(JsonNode data, long seenAt, String view, int affected, int confirmed) {
        assertThat(data.required("backendRequests").asInt(-1)).isEqualTo(2);
        assertThat(data.required("linkedBackendRequests").asInt(-1)).isOne();
        assertThat(data.required("browserRequests").asInt(-1)).isOne();
        assertThat(data.required("affectedBrowserRequests").asInt(-1)).isEqualTo(affected);
        assertThat(data.required("pages").findValuesAsText("path")).containsExactly(view);
        assertThat(data.required("actions").findValuesAsText("name")).containsExactly("place_order");
        var facets = OBJECT_MAPPER.createObjectNode();
        facets.putArray("journeys").add("checkout");
        facets.putArray("operations").add("place_order");
        facets.putArray("views").add(view);
        assertThat(data.required("facets")).isEqualTo(facets);
        var action = data.requiredAt("/actions/0");
        assertThat(action.required("affectedAttempts").asInt(-1)).isEqualTo(affected);
        for (var measured : List.of(action, data.required("conversion"))) {
            assertThat(measured.required("attempts").asInt(-1)).isOne();
            assertThat(measured.required("successes").asInt(-1)).isEqualTo(confirmed);
            assertThat(measured.required("failures").asInt(-1)).isEqualTo(1 - confirmed);
            assertThat(measured.required("unknownOutcomes").asInt(-1)).isZero();
        }
        assertThat(data.requiredAt("/conversion/rate").asDouble(-1)).isEqualTo(confirmed);
        var sample = data.required("sample");
        assertThat(sample.required("traceId").textValue()).isEqualTo(CHECKOUT_IMPACT_TRACE);
        assertThat(sample.required("spanId").textValue()).isEqualTo("0000000000000006");
        assertThat(sample.required("browserSpanId").textValue()).isEqualTo("0000000000000003");
        assertThat(sample.required("seenAt").asLong(-1)).isEqualTo(seenAt);
        assertThat(data.requiredAt("/pages/0/sample")).isEqualTo(sample);
        assertThat(action.required("sample")).isEqualTo(sample);
    }

    private byte[] checkoutImpactTrace(long start, boolean confirmed) {
        var render = Span.newBuilder().setTraceId(id(CHECKOUT_IMPACT_TRACE)).setSpanId(id("0000000000000001"))
                .setName("GET /store").setKind(Span.SpanKind.SPAN_KIND_SERVER)
                .setStartTimeUnixNano(start * 1_000_000L).setEndTimeUnixNano((start + 30) * 1_000_000L);
        // The storefront records a declined order on HTTP 200 and an already-confirmed order on a 409 retry.
        String outcome = confirmed ? "success" : "failure";
        var order = checkoutChild(render, 2, Span.SpanKind.SPAN_KIND_INTERNAL, "place_order").addAllAttributes(List.of(
                attribute("app.journey.name", "checkout"), attribute("app.journey.id", "e2e-private-checkout"),
                attribute("app.journey.outcome", outcome), attribute("app.operation.name", "place_order"),
                attribute("app.operation.outcome", outcome), attribute("app.page.route", confirmed ? "/guest/checkout" : "/checkout"),
                attribute("session.id", confirmed ? "e2e-private-guest-visit" : "e2e-private-visit")));
        if (!confirmed) {
            order.addAllAttributes(List.of(attribute("user.id", "e2e-private-buyer"), attribute("account.id", "e2e-private-shop")));
        }
        var fetch = checkoutChild(order, 3, Span.SpanKind.SPAN_KIND_CLIENT, "POST").addAttributes(attribute("http.request.method", "POST"));
        var edge = checkoutChild(fetch, 4, Span.SpanKind.SPAN_KIND_SERVER, "POST /checkout");
        var forward = checkoutChild(edge, 5, Span.SpanKind.SPAN_KIND_CLIENT, "POST").addAttributes(attribute("http.request.method", "POST"));
        var target = checkoutChild(forward, 6, Span.SpanKind.SPAN_KIND_SERVER, "POST /orders")
                .addAttributes(attribute("http.route", "/orders")).addAttributes(KeyValue.newBuilder().setKey("http.response.status_code")
                        .setValue(AnyValue.newBuilder().setIntValue(confirmed ? 409 : 200)));

        var coupon = checkoutChild(render, 7, Span.SpanKind.SPAN_KIND_INTERNAL, "apply_coupon").addAllAttributes(List.of(
                attribute("app.page.route", "/offers"), attribute("app.journey.name", "discount"), attribute("app.journey.id", "e2e-private-discount"),
                attribute("app.operation.name", "apply_coupon"), attribute("app.operation.outcome", confirmed ? "failure" : "success"),
                attribute("user.id", "e2e-private-other-buyer"), attribute("account.id", "e2e-private-other-shop"),
                attribute("session.id", "e2e-private-other-visit")));
        var couponFetch = checkoutChild(coupon, 8, Span.SpanKind.SPAN_KIND_CLIENT, "GET").addAttributes(attribute("http.request.method", "GET"));
        var background = checkoutChild(render, 9, Span.SpanKind.SPAN_KIND_SERVER, "POST /orders/reconcile")
                .setStatus(Status.newBuilder().setCode(Status.StatusCode.STATUS_CODE_ERROR));
        var browser = serviceResource("checkout-impact-web", "storefront", "public").toBuilder().addAttributes(attribute("telemetry.sdk.language", "webjs"));
        return ExportTraceServiceRequest.newBuilder().addResourceSpans(ResourceSpans.newBuilder().setResource(browser)
                        .addScopeSpans(ScopeSpans.newBuilder().addSpans(coupon).addSpans(couponFetch).addSpans(order).addSpans(fetch)))
                .addResourceSpans(ResourceSpans.newBuilder().setResource(serviceResource("checkout-impact-edge", "edge", "proof"))
                        .addScopeSpans(ScopeSpans.newBuilder().addSpans(render).addSpans(edge).addSpans(forward)))
                .addResourceSpans(ResourceSpans.newBuilder().setResource(serviceResource("checkout-impact-orders", "commerce", "proof"))
                        .addScopeSpans(ScopeSpans.newBuilder().addSpans(target).addSpans(background))).build().toByteArray();
    }

    private static Span.Builder checkoutChild(Span.Builder parent, int number, Span.SpanKind kind, String name) {
        return Span.newBuilder().setTraceId(parent.getTraceId()).setSpanId(id("%016x".formatted(number))).setParentSpanId(parent.getSpanId())
                .setName(name).setKind(kind).setStartTimeUnixNano(parent.getStartTimeUnixNano() + 1_000_000L)
                .setEndTimeUnixNano(parent.getEndTimeUnixNano() - 1_000_000L);
    }

    private String provisionWorkspaceToken(String workspace) throws Exception {
        SurenessContextHolder.bindSubject(new SurenessSubjectSum.Builder().setPrincipal("admin")
                .setRoles(List.of("admin")).build());
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId(workspace);
        AuthTokenRequestContext.bindWorkspaceId(workspace);
        try {
            return accounts.generateToken("catalog-registration", 300L, AuthTokenScopes.API_ADMIN, workspace);
        } finally {
            AuthTokenRequestContext.clear();
            SurenessContextHolder.unbindSubject();
        }
    }

    private static KeyValue attribute(String key, String value) {
        return KeyValue.newBuilder()
                .setKey(key)
                .setValue(AnyValue.newBuilder().setStringValue(value))
                .build();
    }

    private static ByteString id(String hex) {
        return ByteString.copyFrom(HexFormat.of().parseHex(hex));
    }

    private Resource serviceResource(String name, String namespace, String environment) {
        Resource.Builder resource = Resource.newBuilder();
        Map.of("service.name", name, "service.namespace", namespace, "deployment.environment.name", environment)
                .forEach((key, value) -> resource.addAttributes(KeyValue.newBuilder().setKey(key)
                        .setValue(AnyValue.newBuilder().setStringValue(value))));
        return resource.build();
    }

    private void verifyEntityManagementPatch(String token, long entityId) throws Exception {
        String path = "/api/entities/" + entityId;
        JsonNode before = authenticatedGet(path, Map.of(), token);
        assertThat(before.path("identities").size()).isPositive();
        byte[] patch = OBJECT_MAPPER.writeValueAsBytes(Map.of("owner", "service-operators"));
        HttpRequest put = authorize(request(path + "/management").header("Content-Type", "application/json")
                .PUT(HttpRequest.BodyPublishers.ofByteArray(patch)), token).build();
        HttpResponse<byte[]> response = send(put);
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(OBJECT_MAPPER.readTree(response.body()).path("code").asInt()).isZero();
        JsonNode after = authenticatedGet(path, Map.of(), token);
        assertThat(after.at("/entity/owner").asText()).isEqualTo("service-operators");
        assertThat(after.at("/entity/name").asText()).isEqualTo(SERVICE_NAME);
        for (String field : List.of("identities", "monitorBinds", "relations")) {
            assertThat(after.path(field)).as(field).isEqualTo(before.path(field));
        }
    }

    private long createEntity(String token, String name, String namespace, String environment, String instance)
            throws Exception {
        List<Map<String, Object>> identities = List.of(
                identity("service.name", name, true),
                identity("service.namespace", namespace, false),
                identity("deployment.environment.name", environment, false),
                identity("service.instance.id", instance, false));
        byte[] body = OBJECT_MAPPER.writeValueAsBytes(Map.of(
                "entity", Map.of(
                        "type", "service",
                        "name", name,
                        "namespace", namespace,
                        "environment", environment),
                "identities", identities));
        HttpResponse<byte[]> response = send(postJson("/api/entities", body, token));
        assertThat(response.statusCode()).isEqualTo(200);
        JsonNode envelope = OBJECT_MAPPER.readTree(response.body());
        assertThat(envelope.path("code").asInt()).isZero();
        return envelope.path("data").asLong();
    }

    private Map<String, Object> identity(String key, String value, boolean primary) {
        return Map.of(
                "identityType", "manual",
                "identityKey", key,
                "identityValue", value,
                "primaryIdentity", primary);
    }

    private HttpRequest postProtobuf(String path, byte[] body, String token) {
        HttpRequest.Builder builder = request(path)
                .header("Content-Type", "application/x-protobuf")
                .header("Accept", "application/x-protobuf")
                .POST(HttpRequest.BodyPublishers.ofByteArray(body));
        return authorize(builder, token).build();
    }

    private HttpRequest postJson(String path, byte[] body, String token) {
        HttpRequest.Builder builder = request(path)
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(body));
        return authorize(builder, token).build();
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
