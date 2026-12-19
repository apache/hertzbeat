/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.storage;

import static org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Signal.LOGS;
import static org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Signal.METRICS;
import static org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Signal.TRACES;
import static org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionStatus.RECEIVED;
import static org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionStatus.WAITING;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.awaitility.Awaitility.await;

import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.resource.v1.Resource;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.dto.trace.TraceListItemDto;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.observability.ingestion.service.OtlpGrpcIngestionService;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Framework;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Language;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Method;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Platform;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ServiceIdentity;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Signal;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore.DetectionCriteria;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.SourceKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionRequest;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionResponse;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionStatus;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.PollingDecision;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.QueryJump;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.QueryJumpContext;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException;
import org.apache.hertzbeat.observability.instrumentation.v2.service.InstrumentationCatalogV2Service;
import org.apache.hertzbeat.observability.instrumentation.v2.service.InstrumentationDetectionV2Service;
import org.apache.hertzbeat.observability.logs.service.LogQueryService;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.apache.hertzbeat.observability.traces.service.EntityTraceQueryService;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.testcontainers.junit.jupiter.Testcontainers;

/** Proves scoped onboarding detection against telemetry written through the real HertzBeat ingestion services. */
@SpringBootTest(
        classes = org.apache.hertzbeat.startup.HertzBeatApplication.class,
        properties = {
                "hertzbeat.otlp.grpc.enabled=false",
                "otel.sdk.disabled=true",
                "scheduler.server.enabled=false",
                "spring.datasource.url=jdbc:h2:mem:hertzbeat-e2e;MODE=MYSQL;DB_CLOSE_DELAY=-1",
                "warehouse.store.duckdb.enabled=false",
                "warehouse.store.greptime.username=",
                "warehouse.store.greptime.password="
        })
@Testcontainers(disabledWithoutDocker = true)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class GreptimeThreeSignalInstrumentationE2eTest extends GreptimeThreeSignalE2eSupport {

    @Autowired
    private OtlpGrpcIngestionService ingestionService;

    @Autowired
    private InstrumentationCatalogV2Service currentCatalog;

    @Autowired
    private InstrumentationDetectionV2Service detectionService;

    @Autowired
    private InstrumentationSignalDetectionStore signalDetectionStore;

    @Autowired
    private GreptimeSqlQueryExecutor queryExecutor;

    @Autowired
    private CollectorScopedMetricsQueryService metricsQueryService;

    @Autowired
    private LogQueryService logQueryService;

    @Autowired
    private EntityTraceQueryService traceQueryService;

    @AfterEach
    void clearRequestContext() {
        AuthTokenRequestContext.clear();
    }

    @Test
    @Order(1)
    void firstDirectMetricNeedsOnlyServiceNameAndNeverMatchesOtherScopes() {
        String name = "first-onboarding-service";
        long startedAt = System.currentTimeMillis() - 1_000;
        var metric = metrics(System.currentTimeMillis() * 1_000_000L).toBuilder();
        metric.getResourceMetricsBuilder(0)
                .setResource(Resource.newBuilder().addAttributes(resourceAttribute("service.name", name)))
                .getScopeMetricsBuilder(0).getMetricsBuilder(0)
                .setName("onboarding.first")
                .getGaugeBuilder().getDataPointsBuilder(0).clearAttributes();

        AuthTokenRequestContext.bindWorkspaceId("default");
        ingestionService.ingestMetricsGrpc(metric.build());
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("default");
        await().pollInSameThread().atMost(Duration.ofSeconds(15)).untilAsserted(() -> {
            var received = signalDetectionStore.detect(new DetectionCriteria(
                    name, null, null, null, null, null, startedAt, System.currentTimeMillis()));
            assertThat(received.observation(METRICS).status()).isEqualTo(RECEIVED);
        });

        long now = System.currentTimeMillis();
        for (DetectionCriteria unmatched : List.of(
                new DetectionCriteria(name, "shop", null, null, null, null, startedAt, now),
                new DetectionCriteria(name, null, "prod", null, null, null, startedAt, now),
                new DetectionCriteria(name, null, null, COLLECTOR_ID, null, null, startedAt, now),
                new DetectionCriteria(name, null, null, null, INSTANCE_ID, null, startedAt, now),
                new DetectionCriteria(name, null, null, null, null, ENDPOINT, startedAt, now))) {
            assertThat(signalDetectionStore.detect(unmatched).observation(METRICS).status())
                    .as("first export must not satisfy scope %s", unmatched).isEqualTo(WAITING);
        }
    }

    @Test
    @Order(2)
    void ingestedSignalsConvergeToReceivedUnderExactOnboardingContext() {
        advertiseCollectorProfile();
        long startedAt = System.currentTimeMillis() - 1_000;
        long signalTimeNanos = System.currentTimeMillis() * 1_000_000L;

        AuthTokenRequestContext.bindWorkspaceId("default");
        AuthTokenRequestContext.bindCollectorId(COLLECTOR_ID);
        try {
            ingestionService.ingestMetricsGrpc(metrics(signalTimeNanos));
            ingestionService.ingestLogsGrpc(logs(signalTimeNanos));
            ingestionService.ingestTracesGrpc(traces(signalTimeNanos));
        } finally {
            AuthTokenRequestContext.clear();
        }

        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("default");
        AuthTokenRequestContext.bindWorkspaceId("default");
        await().pollInSameThread().atMost(Duration.ofSeconds(20)).pollInterval(Duration.ofSeconds(1)).untilAsserted(() -> {
            List<Map<String, Object>> rows = queryExecutor.executeStrict(
                    "SELECT COUNT(*) AS signal_count FROM hertzbeat_otlp_traces");
            assertThat(rows).hasSize(1);
            assertThat(((Number) rows.getFirst().get("signal_count")).longValue())
                    .as("trace schema: %s", queryExecutor.executeStrict("DESC TABLE hertzbeat_otlp_traces"))
                    .isPositive();
        });
        await().pollInSameThread().atMost(Duration.ofSeconds(20)).pollInterval(Duration.ofSeconds(1)).untilAsserted(
                () -> assertNativeContextMappings(startedAt, System.currentTimeMillis()));
        await().pollInSameThread().atMost(Duration.ofSeconds(20)).pollInterval(Duration.ofSeconds(1)).untilAsserted(
                () -> assertCurrentDetectionContract(startedAt));

        var nativeSnapshot = signalDetectionStore.detect(new DetectionCriteria(
                SERVICE_NAME,
                SERVICE_NAMESPACE,
                ENVIRONMENT,
                COLLECTOR_ID,
                INSTANCE_ID,
                ENDPOINT,
                startedAt,
                System.currentTimeMillis()));
        assertThat(nativeSnapshot.observation(LOGS)).as("native log detector snapshot").satisfies(observation -> {
            assertThat(observation.status()).isEqualTo(RECEIVED);
            assertThat(observation.lastReceivedAt()).isBetween(startedAt, System.currentTimeMillis());
        });

        DetectionRequest request = new DetectionRequest(
                2,
                SourceKind.APPLICATION,
                "java_spring_boot_zero_code",
                Language.JAVA,
                Framework.SPRING_BOOT,
                Method.ZERO_CODE,
                Environment.VM,
                Platform.LINUX_AMD64,
                new ServiceIdentity(
                        SERVICE_NAME, SERVICE_NAMESPACE, ENVIRONMENT, INSTANCE_ID, ENDPOINT),
                "collector:" + COLLECTOR_ID,
                startedAt);

        await().pollInSameThread().atMost(Duration.ofSeconds(20)).pollInterval(Duration.ofSeconds(1)).untilAsserted(() -> {
            DetectionResponse response = detectionService.detect(request);
            assertThat(response.signals().get(METRICS).status()).isEqualTo(RECEIVED);
            assertThat(response.signals().get(LOGS).status()).isEqualTo(RECEIVED);
            assertThat(response.signals().get(TRACES).status()).isEqualTo(RECEIVED);
            assertThat(response.queryJumps())
                    .hasSize(3)
                    .extracting(QueryJump::signal)
                    .containsExactly(METRICS, LOGS, TRACES);
            assertThat(response.queryJumps()).allSatisfy(jump -> {
                assertThat(jump.enabled()).isTrue();
                assertThat(jump.context().serviceName()).isEqualTo(SERVICE_NAME);
                assertThat(jump.context().serviceNamespace()).isEqualTo(SERVICE_NAMESPACE);
                assertThat(jump.context().environment()).isEqualTo(ENVIRONMENT);
                assertThat(jump.context().collectorId()).isEqualTo(COLLECTOR_ID);
                assertThat(jump.context().serviceInstanceId()).isEqualTo(INSTANCE_ID);
                assertThat(jump.context().endpoint()).isEqualTo(ENDPOINT);
                assertThat(jump.context().startedAt()).isEqualTo(startedAt);
                assertThat(jump.context().detectedAt()).isGreaterThanOrEqualTo(startedAt);
            });
            assertThat(response.polling().decision()).isEqualTo(PollingDecision.COMPLETE);
        });

        assertNotReceived(requestWith(request, "other-service", SERVICE_NAMESPACE, ENVIRONMENT,
                COLLECTOR_ID, startedAt));
        assertNotReceived(requestWith(request, SERVICE_NAME, "other-namespace", ENVIRONMENT,
                COLLECTOR_ID, startedAt));
        assertNotReceived(requestWith(request, SERVICE_NAME, SERVICE_NAMESPACE, "other-environment",
                COLLECTOR_ID, startedAt));
        assertThatThrownBy(() -> detectionService.detect(requestWith(
                request, SERVICE_NAME, SERVICE_NAMESPACE, ENVIRONMENT, "other-collector", startedAt)))
                .isInstanceOfSatisfying(InstrumentationV2RequestException.class, error ->
                        assertThat(error.errorCode()).isEqualTo(InstrumentationV2RequestException.ErrorCode.INTAKE_PROFILE_NOT_FOUND));
        var otherCollector = signalDetectionStore.detect(new DetectionCriteria(
                SERVICE_NAME, SERVICE_NAMESPACE, ENVIRONMENT, "other-collector",
                INSTANCE_ID, ENDPOINT, startedAt, System.currentTimeMillis()));
        for (var signal : Signal.values()) {
            assertThat(otherCollector.observation(signal).status()).isEqualTo(WAITING);
        }
        assertNotReceived(requestWith(request, SERVICE_NAME, SERVICE_NAMESPACE, ENVIRONMENT,
                COLLECTOR_ID, signalTimeNanos / 1_000_000L + 1));
        assertNotReceived(requestWithContext(request, "other-instance", ENDPOINT));
        assertNotReceived(requestWithContext(request, INSTANCE_ID, "/other"));

        DetectionResponse detected = detectionService.detect(request);
        assertProductionQueries(
                enabledJump(detected, METRICS).context(),
                enabledJump(detected, LOGS).context(),
                enabledJump(detected, TRACES).context());
    }

    @Test
    @Order(3)
    void linuxRecipesEnableOnlyPromisedSignalsAndWaitForMissingLogs() {
        String name = "checkout-linux-sdk";
        var service = new ServiceIdentity(name, SERVICE_NAMESPACE, ENVIRONMENT, INSTANCE_ID, null);
        var resource = Resource.newBuilder().addAllAttributes(List.of(
                resourceAttribute("service.name", name),
                resourceAttribute("service.namespace", SERVICE_NAMESPACE),
                resourceAttribute("deployment.environment.name", ENVIRONMENT),
                resourceAttribute("service.instance.id", INSTANCE_ID))).build();
        long startedAt = System.currentTimeMillis() - 1_000;
        long time = System.currentTimeMillis() * 1_000_000L;
        var metric = metrics(time).toBuilder();
        metric.getResourceMetricsBuilder(0).setResource(resource);
        var trace = traces(time).toBuilder();
        trace.getResourceSpansBuilder(0).setResource(resource);
        var log = logs(time).toBuilder();
        log.getResourceLogsBuilder(0).setResource(resource);

        AuthTokenRequestContext.bindWorkspaceId("default");
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("default");
        ingestionService.ingestMetricsGrpc(metric.build());
        ingestionService.ingestTracesGrpc(trace.build());
        await().pollInSameThread().atMost(Duration.ofSeconds(20)).untilAsserted(() ->
                assertLinuxReceipts(service, startedAt, Set.of(METRICS, TRACES)));

        ingestionService.ingestLogsGrpc(log.build());
        await().pollInSameThread().atMost(Duration.ofSeconds(20)).untilAsserted(() ->
                assertLinuxReceipts(service, startedAt, Set.of(METRICS, LOGS, TRACES)));
    }

    private static KeyValue resourceAttribute(String key, String value) {
        return KeyValue.newBuilder().setKey(key).setValue(AnyValue.newBuilder().setStringValue(value)).build();
    }

    private void assertLinuxReceipts(ServiceIdentity service, long startedAt, Set<Signal> arrived) {
        for (String id : List.of("dotnet_aspnet_core_zero_code", "go_go_generic_sdk",
                "python_flask_zero_code", "python_django_zero_code", "ruby_sdk", "rust_sdk", "cpp_sdk",
                "swift_sdk", "elixir_sdk", "vector", "logstash")) {
            var recipe = currentCatalog.catalog().recipes().stream()
                    .filter(option -> option.id().equals(id)).findFirst().orElseThrow();
            var response = detectionService.detect(new DetectionRequest(
                    2, recipe.kind(), id, recipe.language(), recipe.framework(), recipe.method(),
                    Environment.VM, Platform.LINUX_ARM64, service, SERVER_PROFILE_ID, startedAt));
            Set<Signal> promised = switch (id) {
                case "elixir_sdk" -> Set.of(TRACES);
                case "vector", "logstash" -> Set.of(LOGS);
                default -> Set.of(METRICS, LOGS, TRACES);
            };
            assertThat(response.polling().decision()).as(id).isEqualTo(arrived.containsAll(promised)
                    ? PollingDecision.COMPLETE
                    : PollingDecision.CONTINUE_POLLING);
            assertThat(response.signals()).containsOnlyKeys(METRICS, LOGS, TRACES);
            assertThat(response.queryJumps()).extracting(QueryJump::signal)
                    .containsExactlyInAnyOrder(METRICS, LOGS, TRACES);
            for (var jump : response.queryJumps()) {
                var signal = jump.signal();
                var expected = !promised.contains(signal) ? DetectionStatus.UNSUPPORTED
                        : arrived.contains(signal) ? RECEIVED : DetectionStatus.WAITING;
                var observation = response.signals().get(signal);
                assertThat(observation.status()).as("%s %s", id, signal).isEqualTo(expected);
                assertThat(jump.enabled()).isEqualTo(expected == RECEIVED);
                assertThat(jump.context().serviceName()).isEqualTo(service.name());
                assertThat(jump.context().serviceNamespace()).isEqualTo(SERVICE_NAMESPACE);
                assertThat(jump.context().environment()).isEqualTo(ENVIRONMENT);
                assertThat(jump.context().serviceInstanceId()).isEqualTo(INSTANCE_ID);
                assertThat(jump.context().startedAt()).isEqualTo(startedAt);
                if (jump.enabled()) {
                    assertThat(observation.lastReceivedAt()).isBetween(startedAt, response.detectedAt());
                } else {
                    assertThat(observation.lastReceivedAt()).isNull();
                }
            }
        }
    }

    private void assertCurrentDetectionContract(long startedAt) {
        var response = detectionService.detect(
                new DetectionRequest(
                        2,
                        SourceKind.QUICK_START,
                        "opentelemetry_telemetrygen",
                        null,
                        null,
                        null,
                        Environment.VM,
                        Platform.LINUX_AMD64,
                        new ServiceIdentity(
                                SERVICE_NAME, SERVICE_NAMESPACE, ENVIRONMENT, INSTANCE_ID, ENDPOINT),
                        "collector:" + COLLECTOR_ID,
                        startedAt));
        assertThat(response.signals().values())
                .allMatch(signal -> signal.status()
                        == RECEIVED);
        assertThat(response.queryJumps()).hasSize(3).allMatch(jump -> jump.enabled()
                && COLLECTOR_ID.equals(jump.context().collectorId())
                && INSTANCE_ID.equals(jump.context().serviceInstanceId())
                && ENDPOINT.equals(jump.context().endpoint())
                && startedAt == jump.context().startedAt());

        var directServerResponse = detectionService.detect(
                new DetectionRequest(
                        2,
                        SourceKind.QUICK_START,
                        "opentelemetry_telemetrygen",
                        null,
                        null,
                        null,
                        Environment.VM,
                        Platform.LINUX_AMD64,
                        new ServiceIdentity(
                                SERVICE_NAME, SERVICE_NAMESPACE, ENVIRONMENT, INSTANCE_ID, ENDPOINT),
                        SERVER_PROFILE_ID,
                        startedAt));
        assertThat(directServerResponse.signals().values())
                .allMatch(signal -> signal.status()
                        != RECEIVED);
        assertThat(directServerResponse.queryJumps()).hasSize(3).allMatch(jump -> !jump.enabled());
    }

    private void assertNativeContextMappings(long startedAt, long detectedAt) {
        assertThat(queryExecutor.executeStrict("""
                SELECT service_name, resource_attributes, log_attributes, timestamp
                FROM hertzbeat_otlp_logs
                WHERE service_name = '%s'
                  AND timestamp >= to_timestamp_millis(%d)
                  AND timestamp < to_timestamp_millis(%d)
                ORDER BY timestamp DESC LIMIT 1
                """.formatted(SERVICE_NAME, startedAt, detectedAt + 1)))
                .singleElement()
                .satisfies(row -> {
                    assertThat(String.valueOf(row.get("resource_attributes")))
                            .contains("service.instance.id", INSTANCE_ID);
                    assertThat(String.valueOf(row.get("log_attributes")))
                            .contains("http.route", ENDPOINT);
                });
        assertThat(queryExecutor.executeStrict("""
                SELECT COUNT(*) AS signal_count FROM hertzbeat_otlp_logs
                WHERE service_name = '%s'
                  AND json_get_string(resource_attributes, '$["service.namespace"]') = '%s'
                  AND json_get_string(resource_attributes, '$["deployment.environment.name"]') = '%s'
                  AND json_get_string(resource_attributes, '$["hertzbeat.collector.id"]') = '%s'
                  AND json_get_string(resource_attributes, '$["service.instance.id"]') = '%s'
                  AND json_get_string(log_attributes, '$["http.route"]') = '%s'
                  AND timestamp >= to_timestamp_millis(%d)
                  AND timestamp < to_timestamp_millis(%d)
                """.formatted(
                        SERVICE_NAME,
                        SERVICE_NAMESPACE,
                        ENVIRONMENT,
                        COLLECTOR_ID,
                        INSTANCE_ID,
                        ENDPOINT,
                        startedAt,
                        detectedAt + 1)))
                .singleElement()
                .satisfies(row -> assertThat(((Number) row.get("signal_count")).longValue()).isPositive());
        assertThat(queryExecutor.executeStrict("""
                SELECT service_name,
                  json_get_string(resource_attributes, '$["service.instance.id"]') AS service_instance_id,
                  json_get_string(span_attributes, '$["http.route"]') AS http_route,
                  timestamp
                FROM hertzbeat_otlp_traces
                WHERE service_name = '%s'
                  AND timestamp >= to_timestamp_millis(%d)
                  AND timestamp < to_timestamp_millis(%d)
                ORDER BY timestamp DESC LIMIT 1
                """.formatted(SERVICE_NAME, startedAt, detectedAt + 1)))
                .singleElement()
                .satisfies(row -> {
                    assertThat(row.get("service_instance_id")).hasToString(INSTANCE_ID);
                    assertThat(row.get("http_route")).hasToString(ENDPOINT);
                });
    }

    private QueryJump enabledJump(DetectionResponse response, Signal signal) {
        return response.queryJumps().stream()
                .filter(jump -> jump.signal() == signal && jump.enabled())
                .findFirst()
                .orElseThrow();
    }

    private void assertProductionQueries(
            QueryJumpContext metricsContext,
            QueryJumpContext logsContext,
            QueryJumpContext tracesContext) {
        long end = metricsContext.detectedAt() + 60_000;
        OtlpMetricsConsoleDto metrics = metricsQueryService.query(new CollectorScopedMetricsQueryService.Request(
                "default", null, null, metricsContext.startedAt(), end, metricsContext.serviceName(),
                metricsContext.serviceNamespace(), metricsContext.environment(), metricsContext.collectorId(),
                INSTANCE_ID, ENDPOINT, "hertzbeat_e2e_requests", null, null,
                null, null, "1", "20", null));
        assertThat(metrics.getContext().getCollectorId()).isEqualTo(metricsContext.collectorId());
        assertThat(metrics.getContext().getInstance()).isEqualTo(INSTANCE_ID);
        assertThat(metrics.getContext().getEndpoint()).isEqualTo(ENDPOINT);
        assertThat(metrics.getQuery())
                .contains("hertzbeat_e2e_requests")
                .contains("hertzbeat_collector_id=\"" + metricsContext.collectorId() + "\"")
                .contains("service_instance_id=\"" + INSTANCE_ID + "\"")
                .contains("http_route=\"" + ENDPOINT + "\"");
        assertThat(metrics.getStats().getNonEmptySeries()).isPositive();
        assertThat(metrics.getResults().getFrames()).isNotEmpty();
        assertThat(metrics.getResults().getFrames())
                .flatExtracting(frame -> frame.getData())
                .anySatisfy(row -> assertThat(Double.parseDouble(String.valueOf(row[1]))).isEqualTo(1.0));
        OtlpMetricsConsoleDto missingInstanceMetrics = metricsQueryService.query(
                new CollectorScopedMetricsQueryService.Request(
                        "default", null, null, metricsContext.startedAt(), end, metricsContext.serviceName(),
                        metricsContext.serviceNamespace(), metricsContext.environment(), metricsContext.collectorId(),
                        "other-instance", ENDPOINT, "hertzbeat_e2e_requests", null, null,
                        null, null, "1", "20", null));
        assertThat(missingInstanceMetrics.getStats().getNonEmptySeries()).isZero();

        org.springframework.data.domain.Page<LogEntry> logs = logQueryService.list(
                logsContext.startedAt(), end, TRACE_ID, SPAN_ID, null, "INFO", "three-signal-e2e",
                logsContext.serviceName(), logsContext.serviceNamespace(), logsContext.environment(),
                "hertzbeat.collector.id=" + logsContext.collectorId()
                        + " and service.instance.id=" + INSTANCE_ID,
                "http.route=" + ENDPOINT, 0, 20, false, false);
        assertThat(logs.getContent()).singleElement().satisfies(log -> {
            assertThat(log.getBody()).isEqualTo("three-signal-e2e");
            assertThat(log.getTraceId()).isEqualTo(TRACE_ID);
            assertThat(log.getSpanId()).isEqualTo(SPAN_ID);
            assertThat(log.getResource()).containsEntry("hertzbeat.collector.id", logsContext.collectorId());
            assertThat(log.getResource()).containsEntry("service.instance.id", INSTANCE_ID);
            assertThat(log.getAttributes()).containsEntry("http.route", ENDPOINT);
        });

        org.springframework.data.domain.Page<TraceListItemDto> traces = traceQueryService.queryTraceList(
                null, tracesContext.startedAt(), end, TRACE_ID, false,
                tracesContext.serviceName(), tracesContext.serviceNamespace(), tracesContext.environment(),
                "hertzbeat.collector.id=" + tracesContext.collectorId()
                        + " and service.instance.id=" + INSTANCE_ID,
                "GET /checkout", null, null, 0, 20, false, null, "http.route=" + ENDPOINT);
        assertThat(traces.getContent()).singleElement().satisfies(trace -> {
            assertThat(trace.getTraceId()).isEqualTo(TRACE_ID);
            assertThat(trace.getRootSpanId()).isEqualTo(SPAN_ID);
            assertThat(trace.getServiceName()).isEqualTo(tracesContext.serviceName());
            assertThat(trace.getResourceAttributes())
                    .containsEntry("hertzbeat.collector.id", tracesContext.collectorId())
                    .containsEntry("service.instance.id", INSTANCE_ID);
        });

        assertThat(logQueryService.list(
                logsContext.startedAt(), end, null, null, null, null, null,
                logsContext.serviceName(), logsContext.serviceNamespace(), logsContext.environment(),
                "service.instance.id=other-instance", "http.route=" + ENDPOINT, 0, 20, false, false))
                .isEmpty();
        assertThat(traceQueryService.queryTraceList(
                null, tracesContext.startedAt(), end, null, false,
                tracesContext.serviceName(), tracesContext.serviceNamespace(), tracesContext.environment(),
                "service.instance.id=other-instance", null, null, null,
                0, 20, false, null, "http.route=" + ENDPOINT))
                .isEmpty();
    }

    private DetectionRequest requestWith(
            DetectionRequest source,
            String serviceName,
            String serviceNamespace,
            String environment,
            String collectorId,
            long startedAt) {
        return new DetectionRequest(
                source.schemaVersion(),
                source.sourceKind(),
                source.recipeId(),
                source.language(),
                source.framework(),
                source.method(),
                source.environment(),
                source.platform(),
                new ServiceIdentity(
                        serviceName,
                        serviceNamespace,
                        environment,
                        source.service().serviceInstanceId(),
                        source.service().endpoint()),
                "collector:" + collectorId,
                startedAt);
    }

    private DetectionRequest requestWithContext(
            DetectionRequest source, String serviceInstanceId, String endpoint) {
        return new DetectionRequest(
                source.schemaVersion(),
                source.sourceKind(),
                source.recipeId(),
                source.language(),
                source.framework(),
                source.method(),
                source.environment(),
                source.platform(),
                new ServiceIdentity(
                        source.service().name(),
                        source.service().namespace(),
                        source.service().environment(),
                        serviceInstanceId,
                        endpoint),
                source.intakeProfileId(),
                source.startedAt());
    }

    private void assertNotReceived(DetectionRequest request) {
        DetectionResponse response = detectionService.detect(request);
        assertThat(List.of(
                response.signals().get(METRICS).status(),
                response.signals().get(LOGS).status(),
                response.signals().get(TRACES).status()))
                .doesNotContain(RECEIVED);
        assertThat(response.queryJumps()).hasSize(3).allMatch(jump -> !jump.enabled());
    }

}
