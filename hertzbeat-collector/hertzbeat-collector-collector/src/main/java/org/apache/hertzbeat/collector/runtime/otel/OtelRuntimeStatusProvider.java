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

package org.apache.hertzbeat.collector.runtime.otel;

import java.util.List;
import org.apache.hertzbeat.collector.dispatch.CollectorRuntimeStatusProvider;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus.FailureCode;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus.ObservedLong;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus.OtlpGatewayStatus;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus.OtlpGatewayTransport;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus.RuntimeTelemetry;

/**
 * Adapts the local supervisor snapshot to the versioned Collector control-plane contract.
 */
public class OtelRuntimeStatusProvider implements CollectorRuntimeStatusProvider {

    private final OtelRuntimeProperties properties;
    private final OtelRuntimeSupervisor supervisor;
    private final OtelRuntimeTelemetryClient telemetryClient;
    private final OtelRuntimeDiagnosticsReader diagnosticsReader;
    private final OtelRuntimeFailureClassifier failureClassifier;
    private OtelRuntimeSnapshot observed;
    private OtelRuntimeDiagnosticsReader.Cursor cursor;
    private OtelRuntimeExporterHealth metrics;
    private OtelRuntimeExporterHealth logs;
    private OtelRuntimeExporterHealth traces;
    private boolean unmatchedEnqueueFailure;

    public OtelRuntimeStatusProvider(
            OtelRuntimeProperties properties,
            OtelRuntimeSupervisor supervisor,
            OtelRuntimeTelemetryClient telemetryClient,
            OtelRuntimeDiagnosticsReader diagnosticsReader,
            OtelRuntimeFailureClassifier failureClassifier) {
        this.properties = properties;
        this.supervisor = supervisor;
        this.telemetryClient = telemetryClient;
        this.diagnosticsReader = diagnosticsReader;
        this.failureClassifier = failureClassifier;
    }

    @Override
    public synchronized ManagedOtelRuntimeStatus status() {
        OtelRuntimeSnapshot snapshot = supervisor.snapshot();
        List<ManagedOtelRuntimeStatus.ManagedOtelSourceStatus> sources =
                properties.isEnabled() ? sanitize(supervisor.sourceStatuses()) : List.of();
        if (observed == null || observed.pid() != snapshot.pid() || observed.restartCount() != snapshot.restartCount()
                || !observed.logStart().equals(snapshot.logStart())) {
            cursor = snapshot.logStart();
            metrics = new OtelRuntimeExporterHealth();
            logs = new OtelRuntimeExporterHealth();
            traces = new OtelRuntimeExporterHealth();
            unmatchedEnqueueFailure = false;
        }
        observed = snapshot;
        // The child writes independently. A queue sample must never acknowledge diagnostics logged after that sample.
        var diagnostics = diagnosticsReader.read(properties, cursor);
        RuntimeTelemetry telemetry = telemetry(snapshot, sources);
        FailureCode failureCode = failureCode(snapshot, telemetry, diagnostics);
        if (snapshot.state() == OtelRuntimeState.RUNNING && available(telemetry.queueSize())) {
            cursor = diagnostics.end();
        }
        return new ManagedOtelRuntimeStatus(
                ManagedOtelRuntimeStatus.CURRENT_SCHEMA_VERSION,
                properties.isEnabled(),
                ManagedOtelRuntimeStatus.RuntimeState.valueOf(snapshot.state().name()),
                properties.desiredConfig().revision(),
                supervisor.activeRevision(),
                snapshot.pid(),
                credentialState(),
                snapshot.restartCount(),
                snapshot.changedAt(),
                diagnosticsReader.sanitize(snapshot.lastError(), properties),
                failureCode,
                telemetry,
                sources,
                otlpGateway(snapshot)
        );
    }

    private OtlpGatewayStatus otlpGateway(OtelRuntimeSnapshot snapshot) {
        if (!properties.isOtlpGatewayEnabled()) {
            return OtlpGatewayStatus.disabled();
        }
        if (!properties.isEnabled() || snapshot.state() != OtelRuntimeState.RUNNING) {
            return OtlpGatewayStatus.unavailable();
        }
        // Gateway mode renders both OTLP receivers into the same health-checked runtime.
        return OtlpGatewayStatus.available(List.of(
                OtlpGatewayTransport.HTTP_PROTOBUF,
                OtlpGatewayTransport.GRPC));
    }

    private List<ManagedOtelRuntimeStatus.ManagedOtelSourceStatus> sanitize(
            List<ManagedOtelRuntimeStatus.ManagedOtelSourceStatus> sources) {
        return sources.stream()
                .map(source -> new ManagedOtelRuntimeStatus.ManagedOtelSourceStatus(
                        source.type(),
                        source.name(),
                        source.revision(),
                        source.state(),
                        diagnosticsReader.sanitize(source.lastError(), properties)))
                .toList();
    }

    private RuntimeTelemetry telemetry(
            OtelRuntimeSnapshot snapshot, List<ManagedOtelRuntimeStatus.ManagedOtelSourceStatus> sources) {
        boolean fileConsumerConfigured = sources.stream()
                .anyMatch(source -> source.type() == ManagedOtelRuntimeStatus.SourceType.FILE_LOG);
        if (!properties.isEnabled() || snapshot.state() != OtelRuntimeState.RUNNING) {
            return RuntimeTelemetry.unavailable(fileConsumerConfigured);
        }
        return telemetryClient.scrape(properties, fileConsumerConfigured);
    }

    private FailureCode failureCode(OtelRuntimeSnapshot snapshot, RuntimeTelemetry telemetry,
                                    OtelRuntimeDiagnosticsReader.Diagnostics diagnostics) {
        FailureCode supervisorFailure = failureClassifier.classify(snapshot.lastError());
        FailureCode diagnosticFailure = diagnostics.latest();
        if (snapshot.state() != OtelRuntimeState.RUNNING) {
            return diagnosticFailure == FailureCode.STORAGE_CORRUPTED || diagnosticFailure == FailureCode.PORT_CONFLICT
                    ? diagnosticFailure : supervisorFailure;
        }
        var sizes = telemetry.queueSizeBySignal();
        boolean labelled = available(sizes.metrics()) || available(sizes.logs()) || available(sizes.traces());
        metrics.observe(diagnostics, "metrics", labelled ? sizes.metrics() : telemetry.queueSize(),
                telemetry.sendFailed().metrics(), telemetry.sent().metrics(), telemetry.enqueueFailed().metrics());
        logs.observe(diagnostics, "logs", labelled ? sizes.logs() : telemetry.queueSize(),
                telemetry.sendFailed().logs(), telemetry.sent().logs(), telemetry.enqueueFailed().logs());
        traces.observe(diagnostics, "traces", labelled ? sizes.traces() : telemetry.queueSize(),
                telemetry.sendFailed().traces(), telemetry.sent().traces(), telemetry.enqueueFailed().traces());
        // Read the log first, then scrape. A rejection between those reads can appear in
        // counters one sample before its log line. Consume it once, within this process.
        boolean enqueueFailure = metrics.enqueueFailed() || logs.enqueueFailed() || traces.enqueueFailed();
        boolean storageFull = diagnostics.storageFull() && (enqueueFailure || unmatchedEnqueueFailure);
        unmatchedEnqueueFailure = enqueueFailure && !diagnostics.storageFull();
        if (supervisorFailure != FailureCode.NONE && supervisorFailure != FailureCode.UNKNOWN) {
            return supervisorFailure;
        }
        if (metrics.authenticationFailed() || logs.authenticationFailed() || traces.authenticationFailed()) {
            return FailureCode.AUTHENTICATION_FAILED;
        }
        if (queueFull(telemetry)) {
            return FailureCode.QUEUE_FULL;
        }
        if (storageFull) {
            return FailureCode.STORAGE_FULL;
        }
        if (metrics.backendUnavailable() || logs.backendUnavailable() || traces.backendUnavailable()) {
            return FailureCode.BACKEND_UNAVAILABLE;
        }
        return supervisorFailure;
    }

    private boolean queueFull(RuntimeTelemetry telemetry) {
        ManagedOtelRuntimeStatus.SignalGauges sizes = telemetry.queueSizeBySignal();
        ManagedOtelRuntimeStatus.SignalGauges capacities = telemetry.queueCapacityBySignal();
        boolean perSignalAvailable = queueGaugeAvailable(sizes.metrics(), capacities.metrics())
                || queueGaugeAvailable(sizes.logs(), capacities.logs())
                || queueGaugeAvailable(sizes.traces(), capacities.traces());
        if (perSignalAvailable) {
            return queueGaugeFull(sizes.metrics(), capacities.metrics())
                    || queueGaugeFull(sizes.logs(), capacities.logs())
                    || queueGaugeFull(sizes.traces(), capacities.traces());
        }
        return available(telemetry.queueSize())
                && available(telemetry.queueCapacity())
                && telemetry.queueCapacity().value() > 0
                && telemetry.queueSize().value() >= telemetry.queueCapacity().value();
    }

    private boolean queueGaugeAvailable(ObservedLong size, ObservedLong capacity) {
        return available(size) && available(capacity);
    }

    private boolean queueGaugeFull(ObservedLong size, ObservedLong capacity) {
        return queueGaugeAvailable(size, capacity)
                && capacity.value() > 0
                && size.value() >= capacity.value();
    }

    private static boolean available(ObservedLong value) {
        return value.state() == ManagedOtelRuntimeStatus.ValueState.AVAILABLE;
    }

    private ManagedOtelRuntimeStatus.IntakeCredentialState credentialState() {
        if (!properties.isEnabled()) {
            return ManagedOtelRuntimeStatus.IntakeCredentialState.NOT_REQUIRED;
        }
        if (properties.getToken() == null || properties.getToken().isBlank()) {
            return ManagedOtelRuntimeStatus.IntakeCredentialState.MISSING;
        }
        return ManagedOtelRuntimeStatus.IntakeCredentialState.CONFIGURED;
    }
}
