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

package org.apache.hertzbeat.observability.instrumentation.v2.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.DetectionErrorCode;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Framework;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Language;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Method;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Platform;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ServiceIdentity;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Signal;
import org.apache.hertzbeat.observability.instrumentation.service.InstrumentationCatalogService;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationCollectorReadinessStore.CollectorReadiness;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationCollectorReadinessStore;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore.DetectionCriteria;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore.DetectionSnapshot;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore.SignalObservation;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.SourceKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionRequest;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionStatus;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.PollingDecision;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.SignalDetection;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Availability;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Gateway;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeEndpoint;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeProfile;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.OtlpTransport;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.TransportSecurity;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException;
import org.junit.jupiter.api.Test;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

class InstrumentationDetectionV2ServiceTest {

    private static final long STARTED_AT = 1_710_000_000_000L;
    private static final long DETECTED_AT = STARTED_AT + 5_000;
    private static final String PROFILE_ID = "collector:collector-east";
    private final InstrumentationCatalogV2Service catalog =
            new InstrumentationCatalogV2Service(new InstrumentationCatalogService());
    private final InstrumentationIntakeProfileV2Service profiles = new InstrumentationIntakeProfileV2Service(
            () -> List.of(new IntakeProfile(
                    PROFILE_ID, IntakeKind.HERTZBEAT_COLLECTOR, Availability.AVAILABLE, Gateway.COLLECTOR,
                    List.of(OtlpTransport.HTTP_PROTOBUF), Map.of(OtlpTransport.HTTP_PROTOBUF,
                            new IntakeEndpoint("https://east.example.test/api/otlp", TransportSecurity.TLS)),
                    "Authorization", "collector-east", null)));

    @Test
    void opensOnServerTimeAndReusesTheExactScopeAndDeadlineAfterExpiry() {
        JsonMapper mapper = new JsonMapper();
        ObjectNode request = mapper.valueToTree(scopedJavaRequest());
        request.remove("startedAt");
        AtomicLong clock = new AtomicLong(DETECTED_AT);
        AtomicReference<DetectionCriteria> observed = new AtomicReference<>();
        var service = new InstrumentationDetectionV2Service(catalog, profiles, criteria -> {
            observed.set(criteria);
            return new DetectionSnapshot(Map.of(
                    Signal.METRICS, SignalObservation.received(DETECTED_AT - 1),
                    Signal.LOGS, SignalObservation.received(DETECTED_AT + 1),
                    Signal.TRACES, SignalObservation.received(DETECTED_AT + 120_001)));
        }, clock::get);

        var first = service.detect(mapper.treeToValue(request, DetectionRequest.class));
        assertEquals(DETECTED_AT, first.detectedAt());
        assertEquals(DETECTED_AT, first.context().startedAt());
        assertEquals(DETECTED_AT, first.queryJumpContext().startedAt());
        assertEquals(DETECTED_AT + 120_000, first.context().windowEndAt());
        assertEquals(first.context().windowEndAt(), first.polling().deadlineAt());
        assertEquals(PollingDecision.CONTINUE_POLLING, first.polling().decision());
        assertEquals(new DetectionCriteria("checkout-api", "commerce", "prod", "collector-east",
                "checkout-7d9", "/checkout/{id}", DETECTED_AT, DETECTED_AT), observed.get());
        first.signals().values().forEach(signal -> assertEquals(DetectionStatus.WAITING, signal.status()));

        clock.set(first.polling().deadlineAt() + 1);
        request.put("startedAt", first.context().startedAt());
        var retry = service.detect(mapper.treeToValue(request, DetectionRequest.class));
        assertEquals(first.context(), retry.context());
        assertEquals(first.polling().deadlineAt(), observed.get().detectedAt());
        assertEquals(first.context().startedAt(), observed.get().startedAt());
        assertEquals(DetectionStatus.WAITING, retry.signals().get(Signal.METRICS).status());
        assertEquals(DetectionStatus.RECEIVED, retry.signals().get(Signal.LOGS).status());
        assertEquals(DetectionStatus.WAITING, retry.signals().get(Signal.TRACES).status());
        assertEquals(PollingDecision.MANUAL_RETRY, retry.polling().decision());
    }

    @Test
    void rejectsInvalidExplicitStartsInsteadOfOpeningAnotherWindow() {
        JsonMapper mapper = new JsonMapper();
        ObjectNode request = mapper.valueToTree(scopedJavaRequest());
        var service = new InstrumentationDetectionV2Service(catalog, profiles, ignored -> {
            throw new AssertionError("Invalid windows must not query storage");
        }, () -> DETECTED_AT);
        for (long start : List.of(-1L, 0L, DETECTED_AT + 1, DETECTED_AT + 5_000)) {
            request.put("startedAt", start);
            var detection = mapper.treeToValue(request, DetectionRequest.class);
            var error = assertThrows(InstrumentationV2RequestException.class, () -> service.detect(detection));
            assertEquals(InstrumentationV2RequestException.ErrorCode.CONTEXT_INVALID, error.errorCode());
        }
        request.putNull("startedAt");
        assertThrows(JacksonException.class, () -> mapper.treeToValue(request, DetectionRequest.class));
        request.put("startedAt", "");
        assertThrows(JacksonException.class, () -> mapper.treeToValue(request, DetectionRequest.class));
    }

    @Test
    void scopesDetectionToTheExactOnboardingContextAndKeepsSignalsDistinct() {
        AtomicReference<DetectionCriteria> observedCriteria = new AtomicReference<>();
        InstrumentationSignalDetectionStore store = criteria -> {
            observedCriteria.set(criteria);
            EnumMap<Signal, SignalObservation> observations = new EnumMap<>(Signal.class);
            observations.put(Signal.METRICS, SignalObservation.received(STARTED_AT + 1_000));
            observations.put(Signal.LOGS, SignalObservation.waiting());
            observations.put(Signal.TRACES, SignalObservation.error(
                    DetectionErrorCode.STORAGE_QUERY_FAILED, STARTED_AT + 2_000));
            return new DetectionSnapshot(observations);
        };
        InstrumentationDetectionV2Service service = new InstrumentationDetectionV2Service(
                catalog, profiles, store, () -> DETECTED_AT);

        var response = service.detect(scopedJavaRequest());

        assertEquals(new DetectionCriteria(
                "checkout-api", "commerce", "prod", "collector-east",
                "checkout-7d9", "/checkout/{id}", STARTED_AT, DETECTED_AT), observedCriteria.get());
        assertEquals(DetectionStatus.RECEIVED, response.signals().get(Signal.METRICS).status());
        assertEquals(STARTED_AT + 1_000, response.signals().get(Signal.METRICS).lastReceivedAt());
        assertEquals(DetectionStatus.WAITING, response.signals().get(Signal.LOGS).status());
        assertEquals(DetectionErrorCode.SIGNAL_NOT_RECEIVED, response.signals().get(Signal.LOGS).errorCode());
        assertEquals(DetectionStatus.ERROR, response.signals().get(Signal.TRACES).status());
        assertEquals(DetectionErrorCode.STORAGE_QUERY_FAILED, response.signals().get(Signal.TRACES).errorCode());
        assertEquals("checkout-api", response.queryJumpContext().serviceName());
        assertEquals("collector-east", response.queryJumpContext().collectorId());
        assertEquals("checkout-7d9", response.queryJumpContext().serviceInstanceId());
        assertEquals("/checkout/{id}", response.queryJumpContext().endpoint());
        assertEquals(STARTED_AT, response.queryJumpContext().startedAt());
        assertEquals(DETECTED_AT, response.queryJumpContext().detectedAt());
        assertEquals(response.queryJumpContext(), response.queryJumps().get(0).context());
        assertEquals(response.queryJumpContext(), response.queryJumps().get(1).context());
        assertEquals(response.queryJumpContext(), response.queryJumps().get(2).context());
        assertEquals(PollingDecision.MANUAL_RETRY, response.polling().decision());
        assertNull(response.polling().pollAfterMs());
        assertEquals(STARTED_AT + 120_000, response.polling().deadlineAt());
        assertEquals(Signal.METRICS, response.queryJumps().get(0).signal());
        assertEquals(true, response.queryJumps().get(0).enabled());
    }

    @Test
    void preventsStorageFromOverridingUnsupportedCatalogSignals() {
        InstrumentationSignalDetectionStore store = criteria -> new DetectionSnapshot(Map.of(
                Signal.METRICS, SignalObservation.received(STARTED_AT + 1_000),
                Signal.LOGS, SignalObservation.received(STARTED_AT + 1_000),
                Signal.TRACES, SignalObservation.unavailable(DetectionErrorCode.STORAGE_UNAVAILABLE)));
        InstrumentationDetectionV2Service service =
                new InstrumentationDetectionV2Service(catalog, profiles, store, () -> DETECTED_AT);

        DetectionRequest request = new DetectionRequest(
                2, SourceKind.APPLICATION, "go_ebpf_preview",
                Language.GO,
                Framework.GO_GENERIC,
                Method.EBPF,
                Environment.VM,
                Platform.LINUX_AMD64,
                new ServiceIdentity("checkout-api", "commerce", "prod"),
                PROFILE_ID,
                STARTED_AT);
        var response = service.detect(request);

        assertEquals(DetectionStatus.UNSUPPORTED, response.signals().get(Signal.METRICS).status());
        assertEquals(DetectionStatus.UNSUPPORTED, response.signals().get(Signal.LOGS).status());
        assertEquals(DetectionStatus.UNAVAILABLE, response.signals().get(Signal.TRACES).status());
        assertEquals(DetectionErrorCode.STORAGE_UNAVAILABLE, response.signals().get(Signal.TRACES).errorCode());
        assertEquals(PollingDecision.MANUAL_RETRY, response.polling().decision());
    }

    @Test
    void continuesPollingMixedTerminalAndWaitingSignalsBeforeDeadline() {
        InstrumentationSignalDetectionStore store = criteria -> new DetectionSnapshot(Map.of(
                Signal.METRICS, SignalObservation.received(STARTED_AT + 1_000),
                Signal.LOGS, SignalObservation.waiting(),
                Signal.TRACES, SignalObservation.received(STARTED_AT + 2_000)));
        InstrumentationDetectionV2Service service = new InstrumentationDetectionV2Service(
                catalog, profiles, store, () -> STARTED_AT + 5_000);

        var response = service.detect(javaRequest());

        assertEquals(PollingDecision.CONTINUE_POLLING, response.polling().decision());
        assertEquals(3_000L, response.polling().pollAfterMs());
        assertEquals(STARTED_AT + 120_000, response.polling().deadlineAt());
        assertEquals(true, response.queryJumps().get(0).enabled());
        assertEquals(false, response.queryJumps().get(1).enabled());
        assertEquals(true, response.queryJumps().get(2).enabled());
    }

    @Test
    void completesWhenEverySignalIsReceivedOrUnsupported() {
        InstrumentationSignalDetectionStore store = criteria -> new DetectionSnapshot(Map.of(
                Signal.METRICS, SignalObservation.received(STARTED_AT + 1_000),
                Signal.LOGS, SignalObservation.received(STARTED_AT + 1_500),
                Signal.TRACES, SignalObservation.received(STARTED_AT + 2_000)));
        InstrumentationDetectionV2Service service = new InstrumentationDetectionV2Service(
                catalog, profiles, store, () -> STARTED_AT + 5_000);

        var response = service.detect(nodeRequest());

        assertEquals(PollingDecision.COMPLETE, response.polling().decision());
        assertNull(response.polling().pollAfterMs());
        assertEquals(DetectionStatus.UNSUPPORTED, response.signals().get(Signal.LOGS).status());
        assertEquals(false, response.queryJumps().get(1).enabled());
    }

    @Test
    void stopsAutomaticPollingWhenWaitingReachesDeadline() {
        InstrumentationSignalDetectionStore store = criteria -> new DetectionSnapshot(Map.of(
                Signal.METRICS, SignalObservation.waiting(),
                Signal.LOGS, SignalObservation.waiting(),
                Signal.TRACES, SignalObservation.waiting()));
        InstrumentationDetectionV2Service service = new InstrumentationDetectionV2Service(
                catalog, profiles, store, () -> STARTED_AT + 120_000);

        var response = service.detect(javaRequest());

        assertEquals(PollingDecision.MANUAL_RETRY, response.polling().decision());
        assertNull(response.polling().pollAfterMs());
    }

    @Test
    void reportsFreshCollectorUnavailabilityOnlyForSignalsStillWaiting() {
        InstrumentationSignalDetectionStore store = criteria -> new DetectionSnapshot(Map.of(
                Signal.METRICS, SignalObservation.received(STARTED_AT + 1_000),
                Signal.LOGS, SignalObservation.waiting(),
                Signal.TRACES, SignalObservation.received(STARTED_AT - 1)));
        InstrumentationCollectorReadinessStore readinessStore =
                collectorId -> CollectorReadiness.unavailable();
        InstrumentationDetectionV2Service service = new InstrumentationDetectionV2Service(
                catalog, profiles, store, readinessStore, () -> STARTED_AT + 5_000);

        var response = service.detect(javaRequest());

        assertEquals(DetectionStatus.RECEIVED, response.signals().get(Signal.METRICS).status());
        assertEquals(DetectionStatus.UNAVAILABLE, response.signals().get(Signal.LOGS).status());
        assertEquals(DetectionErrorCode.COLLECTOR_UNAVAILABLE, response.signals().get(Signal.LOGS).errorCode());
        assertEquals(DetectionStatus.UNAVAILABLE, response.signals().get(Signal.TRACES).status());
        assertEquals(DetectionErrorCode.COLLECTOR_UNAVAILABLE, response.signals().get(Signal.TRACES).errorCode());
        assertEquals(PollingDecision.MANUAL_RETRY, response.polling().decision());
    }

    @Test
    void reportsAuthenticationFailureWithoutOverridingReceivedOrUnsupportedSignals() {
        InstrumentationSignalDetectionStore store = criteria -> new DetectionSnapshot(Map.of(
                Signal.METRICS, SignalObservation.received(STARTED_AT + 1_000),
                Signal.LOGS, SignalObservation.waiting(),
                Signal.TRACES, SignalObservation.waiting()));
        InstrumentationCollectorReadinessStore readinessStore =
                collectorId -> CollectorReadiness.authenticationFailed();
        InstrumentationDetectionV2Service service = new InstrumentationDetectionV2Service(
                catalog, profiles, store, readinessStore, () -> STARTED_AT + 5_000);

        var response = service.detect(nodeRequest());

        assertEquals(DetectionStatus.RECEIVED, response.signals().get(Signal.METRICS).status());
        assertEquals(DetectionStatus.UNSUPPORTED, response.signals().get(Signal.LOGS).status());
        assertEquals(DetectionErrorCode.SIGNAL_NOT_SUPPORTED, response.signals().get(Signal.LOGS).errorCode());
        assertEquals(DetectionStatus.ERROR, response.signals().get(Signal.TRACES).status());
        assertEquals(DetectionErrorCode.AUTHENTICATION_FAILED, response.signals().get(Signal.TRACES).errorCode());
    }

    @Test
    void keepsStorageDetectionAuthoritativeWhenReadinessIsUnknownOrFails() {
        InstrumentationSignalDetectionStore store = criteria -> new DetectionSnapshot(Map.of(
                Signal.METRICS, SignalObservation.waiting(),
                Signal.LOGS, SignalObservation.unavailable(DetectionErrorCode.STORAGE_UNAVAILABLE),
                Signal.TRACES, SignalObservation.error(DetectionErrorCode.STORAGE_QUERY_FAILED, null)));
        InstrumentationCollectorReadinessStore readinessStore = collectorId -> {
            throw new IllegalStateException("readiness unavailable");
        };
        InstrumentationDetectionV2Service service = new InstrumentationDetectionV2Service(
                catalog, profiles, store, readinessStore, () -> STARTED_AT + 5_000);

        var response = service.detect(javaRequest());

        assertEquals(DetectionStatus.WAITING, response.signals().get(Signal.METRICS).status());
        assertEquals(DetectionErrorCode.SIGNAL_NOT_RECEIVED, response.signals().get(Signal.METRICS).errorCode());
        assertEquals(DetectionStatus.UNAVAILABLE, response.signals().get(Signal.LOGS).status());
        assertEquals(DetectionErrorCode.STORAGE_UNAVAILABLE, response.signals().get(Signal.LOGS).errorCode());
        assertEquals(DetectionStatus.ERROR, response.signals().get(Signal.TRACES).status());
        assertEquals(DetectionErrorCode.STORAGE_QUERY_FAILED, response.signals().get(Signal.TRACES).errorCode());
    }

    @Test
    void enforcesSignalDetectionStateInvariants() {
        assertThrows(IllegalArgumentException.class, () -> new SignalDetection(DetectionStatus.RECEIVED, null, null));
        assertThrows(IllegalArgumentException.class, () -> new SignalDetection(
                DetectionStatus.WAITING, STARTED_AT, DetectionErrorCode.SIGNAL_NOT_RECEIVED));
        assertThrows(IllegalArgumentException.class, () -> new SignalDetection(
                DetectionStatus.UNSUPPORTED, null, DetectionErrorCode.STORAGE_UNAVAILABLE));
        assertThrows(IllegalArgumentException.class, () -> new SignalDetection(
                DetectionStatus.UNAVAILABLE, null, null));
        assertThrows(IllegalArgumentException.class, () -> new SignalDetection(
                DetectionStatus.ERROR, null, null));
    }

    private DetectionRequest javaRequest() {
        return new DetectionRequest(
                2, SourceKind.APPLICATION, "java_spring_boot_zero_code",
                Language.JAVA,
                Framework.SPRING_BOOT,
                Method.ZERO_CODE,
                Environment.DOCKER,
                Platform.LINUX_AMD64,
                new ServiceIdentity("checkout-api", "commerce", "prod"),
                PROFILE_ID,
                STARTED_AT);
    }

    private DetectionRequest scopedJavaRequest() {
        return new DetectionRequest(
                2, SourceKind.APPLICATION, "java_spring_boot_zero_code",
                Language.JAVA,
                Framework.SPRING_BOOT,
                Method.ZERO_CODE,
                Environment.DOCKER,
                Platform.LINUX_AMD64,
                new ServiceIdentity(
                        "checkout-api", "commerce", "prod", " checkout-7d9 ", " /checkout/{id} "),
                PROFILE_ID,
                STARTED_AT);
    }

    private DetectionRequest nodeRequest() {
        return new DetectionRequest(
                2, SourceKind.APPLICATION, "nodejs_express_zero_code",
                Language.NODEJS,
                Framework.EXPRESS,
                Method.ZERO_CODE,
                Environment.DOCKER,
                Platform.LINUX_AMD64,
                new ServiceIdentity("checkout-api", "commerce", "prod"),
                PROFILE_ID,
                STARTED_AT);
    }
}
