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

import com.google.protobuf.ByteString;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import io.opentelemetry.proto.metrics.v1.Exemplar;
import io.opentelemetry.proto.metrics.v1.Gauge;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.NumberDataPoint;
import io.opentelemetry.proto.metrics.v1.ResourceMetrics;
import io.opentelemetry.proto.metrics.v1.ScopeMetrics;
import io.opentelemetry.proto.resource.v1.Resource;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import io.opentelemetry.proto.trace.v1.Status;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus;
import org.apache.hertzbeat.common.entity.manager.Collector;
import org.apache.hertzbeat.manager.dao.CollectorDao;
import org.apache.hertzbeat.manager.instrumentation.intake.CollectorIntakeAdvertisementCodec;
import org.apache.hertzbeat.manager.instrumentation.intake.CollectorIntakeAdvertisementRequest;
import org.apache.hertzbeat.manager.pojo.dto.CollectorInstrumentationIntake.Capability;
import org.apache.hertzbeat.manager.pojo.dto.CollectorInstrumentationIntake.Gateway;
import org.apache.hertzbeat.manager.scheduler.runtime.CollectorRuntimeStatusRegistry;
import org.apache.hertzbeat.observability.fixture.GreptimeE2eSupport;
import org.apache.hertzbeat.startup.TrustedStartup;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.springframework.beans.factory.annotation.Autowired;

/** Shared real-Greptime container and deterministic OTLP payloads for three-signal E2E tests. */
@TrustedStartup
abstract class GreptimeThreeSignalE2eSupport extends GreptimeE2eSupport {

    static final String SERVICE_NAME = "checkout-api";
    static final String SERVICE_NAMESPACE = "commerce";
    static final String ENVIRONMENT = "proof";
    static final String COLLECTOR_ID = "collector-e2e";
    static final String SERVER_PROFILE_ID = "server-e2e";
    static final String INSTANCE_ID = "checkout-e2e-7d9";
    static final String ENDPOINT = "/checkout";
    static final String TRACE_ID = "0123456789abcdef0123456789abcdef";
    static final String SPAN_ID = "0123456789abcdef";
    static final String CURRENT_STATUS_FAILURE_TRACE_ID = "11111111111111111111111111111111";
    static final String CURRENT_STATUS_FAILURE_SPAN_ID = "1111111111111111";
    static final String LEGACY_STATUS_FAILURE_TRACE_ID = "22222222222222222222222222222222";
    static final String LEGACY_STATUS_FAILURE_ROOT_SPAN_ID = "2222222222222222";
    static final String LEGACY_STATUS_FAILURE_SPAN_ID = "3333333333333333";
    static final String INVENTORY_SPAN_ID = "4444444444444444";
    static final String INVALID_ZERO_SPAN_ID = "0000000000000000";
    static final String MISSING_SPAN_ID = "ffffffffffffffff";
    static final String MISSING_TRACE_ID = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    static final String TRACE_TTL = "1h";
    static final String METRIC_NAME = "hertzbeat.e2e.requests";
    static final String METRIC_QUERY = "hertzbeat_e2e_requests";
    static final String LOG_BODY = "three-signal-e2e";
    static final String SPAN_NAME = "GET /checkout";

    @Autowired
    private CollectorDao collectorDao;

    @Autowired
    private CollectorRuntimeStatusRegistry collectorRuntimeStatusRegistry;

    @Autowired
    private GreptimeSqlQueryExecutor greptimeSqlQueryExecutor;

    @Autowired
    private GreptimeProperties greptimeProperties;

    final void advertiseCollectorProfile() {
        String advertisement = new CollectorIntakeAdvertisementCodec().encode(
                new CollectorIntakeAdvertisementRequest(
                        1,
                        Gateway.COLLECTOR,
                        List.of(Capability.OTLP_HTTP_PROTOBUF),
                        "http://127.0.0.1:4318",
                        null));
        collectorDao.save(Collector.builder()
                .name(COLLECTOR_ID)
                .ip("127.0.0.1")
                .status(CommonConstants.COLLECTOR_STATUS_ONLINE)
                .instrumentationIntake(advertisement)
                .build());
        collectorRuntimeStatusRegistry.report(COLLECTOR_ID, availableCollectorGateway());
    }

    final void applyFiniteTraceTtl() {
        String testcontainersEndpoint =
                "http://" + GREPTIME.getHost() + ":" + GREPTIME.getMappedPort(4000);
        assertThat(greptimeProperties.httpEndpoint()).isEqualTo(testcontainersEndpoint);

        List<Map<String, Object>> traceRows =
                greptimeSqlQueryExecutor.executeStrict("SELECT COUNT(*) AS trace_count FROM hertzbeat_otlp_traces");
        assertThat(traceRows).hasSize(1);
        assertThat(((Number) traceRows.getFirst().get("trace_count")).longValue()).isPositive();

        greptimeSqlQueryExecutor.executeMutationStrict("ALTER TABLE hertzbeat_otlp_traces SET 'ttl'='" + TRACE_TTL + "'");
    }

    final void clearTraceTtlOverride() {
        greptimeSqlQueryExecutor.executeMutationStrict("ALTER TABLE hertzbeat_otlp_traces UNSET 'ttl'");
    }

    private ManagedOtelRuntimeStatus availableCollectorGateway() {
        return new ManagedOtelRuntimeStatus(
                ManagedOtelRuntimeStatus.CURRENT_SCHEMA_VERSION,
                true,
                ManagedOtelRuntimeStatus.RuntimeState.RUNNING,
                1,
                1,
                -1,
                ManagedOtelRuntimeStatus.IntakeCredentialState.CONFIGURED,
                0,
                Instant.now(),
                "",
                ManagedOtelRuntimeStatus.FailureCode.NONE,
                ManagedOtelRuntimeStatus.RuntimeTelemetry.unavailable(false),
                List.of(),
                ManagedOtelRuntimeStatus.OtlpGatewayStatus.available(
                        List.of(ManagedOtelRuntimeStatus.OtlpGatewayTransport.HTTP_PROTOBUF)));
    }

    static ExportMetricsServiceRequest metricWithExemplar(long timeNanos) {
        var batch = metrics(timeNanos).toBuilder();
        batch.getResourceMetricsBuilder(0).getScopeMetricsBuilder(0).getMetricsBuilder(0).getGaugeBuilder()
                .getDataPointsBuilder(0).addExemplars(Exemplar.newBuilder()
                        .setTimeUnixNano(timeNanos - 1)
                        .setAsInt(1)
                        .setTraceId(ByteString.copyFrom(HexFormat.of().parseHex(TRACE_ID)))
                        .setSpanId(ByteString.copyFrom(HexFormat.of().parseHex(SPAN_ID))));
        return batch.build();
    }

    static ExportMetricsServiceRequest metrics(long timeNanos) {
        NumberDataPoint point = NumberDataPoint.newBuilder()
                .setTimeUnixNano(timeNanos)
                .setAsInt(1)
                .addAttributes(attribute("http.route", ENDPOINT))
                .build();
        Metric metric = Metric.newBuilder()
                .setName(METRIC_NAME)
                .setGauge(Gauge.newBuilder().addDataPoints(point))
                .build();
        return ExportMetricsServiceRequest.newBuilder()
                .addResourceMetrics(ResourceMetrics.newBuilder()
                        .setResource(resource())
                        .addScopeMetrics(ScopeMetrics.newBuilder().addMetrics(metric)))
                .build();
    }

    static ExportLogsServiceRequest logs(long timeNanos) {
        return logs(timeNanos, TRACE_ID, SPAN_ID);
    }

    static ExportLogsServiceRequest logs(long timeNanos, String traceId, String spanId) {
        return logs(timeNanos, traceId, spanId, LOG_BODY, SERVICE_NAME, SERVICE_NAMESPACE, ENVIRONMENT);
    }

    static ExportLogsServiceRequest logs(long timeNanos,
                                         String traceId,
                                         String spanId,
                                         String body,
                                         String serviceName,
                                         String serviceNamespace,
                                         String environment) {
        LogRecord record = LogRecord.newBuilder()
                .setTimeUnixNano(timeNanos)
                .setObservedTimeUnixNano(timeNanos)
                .setSeverityText("INFO")
                .setBody(AnyValue.newBuilder().setStringValue(body))
                .setTraceId(ByteString.copyFrom(HexFormat.of().parseHex(traceId)))
                .setSpanId(ByteString.copyFrom(HexFormat.of().parseHex(spanId)))
                .addAttributes(attribute("http.route", ENDPOINT))
                .build();
        return ExportLogsServiceRequest.newBuilder()
                .addResourceLogs(ResourceLogs.newBuilder()
                        .setResource(resource(serviceName, serviceNamespace, environment))
                        .addScopeLogs(ScopeLogs.newBuilder().addLogRecords(record)))
                .build();
    }

    static ExportTraceServiceRequest traces(long timeNanos) {
        return traces(timeNanos, TRACE_ID, SPAN_ID, SERVICE_NAME, SERVICE_NAMESPACE, ENVIRONMENT);
    }

    static ExportTraceServiceRequest traces(long timeNanos,
                                            String traceId,
                                            String spanId,
                                            String serviceName,
                                            String serviceNamespace,
                                            String environment) {
        Span span = Span.newBuilder()
                .setTraceId(ByteString.copyFrom(HexFormat.of().parseHex(traceId)))
                .setSpanId(ByteString.copyFrom(HexFormat.of().parseHex(spanId)))
                .setName(SPAN_NAME)
                .setKind(Span.SpanKind.SPAN_KIND_SERVER)
                .setStartTimeUnixNano(timeNanos)
                .setEndTimeUnixNano(timeNanos + 10_000_000L)
                .addAttributes(attribute("http.route", ENDPOINT))
                .build();
        return ExportTraceServiceRequest.newBuilder()
                .addResourceSpans(ResourceSpans.newBuilder()
                        .setResource(resource(serviceName, serviceNamespace, environment))
                        .addScopeSpans(ScopeSpans.newBuilder().addSpans(span)))
                .build();
    }

    static ExportTraceServiceRequest requestLookupTraces(long timeNanos) {
        List<Span> spans = List.of(
                requestSpan(CURRENT_STATUS_FAILURE_TRACE_ID, CURRENT_STATUS_FAILURE_SPAN_ID, null,
                        timeNanos, 20_000_000L, true,
                        attribute("http.route", ENDPOINT),
                        integerAttribute("http.response.status_code", 500)),
                requestSpan(LEGACY_STATUS_FAILURE_TRACE_ID, LEGACY_STATUS_FAILURE_ROOT_SPAN_ID, null,
                        timeNanos, 45_000_000L, true,
                        attribute("http.route", ENDPOINT)),
                requestSpan(LEGACY_STATUS_FAILURE_TRACE_ID, LEGACY_STATUS_FAILURE_SPAN_ID,
                        LEGACY_STATUS_FAILURE_ROOT_SPAN_ID, timeNanos + 2_000_000L, 40_000_000L, true,
                        attribute("http.route", ENDPOINT),
                        integerAttribute("http.status_code", 503)));
        return ExportTraceServiceRequest.newBuilder()
                .addResourceSpans(ResourceSpans.newBuilder()
                        .setResource(resource())
                        .addScopeSpans(ScopeSpans.newBuilder().addAllSpans(spans)))
                .addResourceSpans(ResourceSpans.newBuilder()
                        .setResource(Resource.newBuilder().addAttributes(attribute("service.name", "inventory"))
                                .addAttributes(attribute("service.namespace", "stock"))
                                .addAttributes(attribute("deployment.environment.name", ENVIRONMENT)))
                        .addScopeSpans(ScopeSpans.newBuilder().addSpans(requestSpan(LEGACY_STATUS_FAILURE_TRACE_ID,
                                INVENTORY_SPAN_ID, LEGACY_STATUS_FAILURE_SPAN_ID, timeNanos + 3_000_000L,
                                1_000_000L, false))))
                .build();
    }

    private static Span requestSpan(String traceId, String spanId, String parentSpanId, long startTimeUnixNano,
                                    long durationNanos, boolean error, KeyValue... attributes) {
        Span.Builder builder = Span.newBuilder()
                .setTraceId(ByteString.copyFrom(HexFormat.of().parseHex(traceId)))
                .setSpanId(ByteString.copyFrom(HexFormat.of().parseHex(spanId)))
                .setName(SPAN_NAME)
                .setKind(Span.SpanKind.SPAN_KIND_SERVER)
                .setStartTimeUnixNano(startTimeUnixNano)
                .setEndTimeUnixNano(startTimeUnixNano + durationNanos)
                .addAllAttributes(List.of(attributes));
        if (parentSpanId != null) {
            builder.setParentSpanId(ByteString.copyFrom(HexFormat.of().parseHex(parentSpanId)));
        }
        if (error) {
            builder.setStatus(Status.newBuilder().setCode(Status.StatusCode.STATUS_CODE_ERROR));
        }
        return builder.build();
    }

    private static Resource resource() {
        return resource(SERVICE_NAME, SERVICE_NAMESPACE, ENVIRONMENT);
    }

    private static Resource resource(String serviceName, String serviceNamespace, String environment) {
        return Resource.newBuilder().addAllAttributes(List.of(
                attribute("service.name", serviceName),
                attribute("service.namespace", serviceNamespace),
                attribute("deployment.environment.name", environment),
                attribute("service.instance.id", INSTANCE_ID),
                attribute("hertzbeat.collector.id", COLLECTOR_ID))).build();
    }

    private static KeyValue attribute(String key, String value) {
        return KeyValue.newBuilder()
                .setKey(key)
                .setValue(AnyValue.newBuilder().setStringValue(value))
                .build();
    }

    private static KeyValue integerAttribute(String key, long value) {
        return KeyValue.newBuilder()
                .setKey(key)
                .setValue(AnyValue.newBuilder().setIntValue(value))
                .build();
    }
}
