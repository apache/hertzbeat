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

package org.apache.hertzbeat.manager.inspection.domain;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.doThrow;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply;
import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.junit.jupiter.api.Test;

class BrowserRecordingProvenanceTest {
    static final String ORIGIN = "https://www.iana.org:443";
    static final List<String> ADDRESSES = List.of("192.0.43.8");
    static final String REALM = "a".repeat(64);
    static final String NATIVE_GRANT_GENERATION = "00000000-0000-4000-8000-000000000001";
    static final String BROWSER_GENERATION = "00000000-0000-4000-8000-000000000002";
    final Owner owner = new Owner("tester", "workspace");
    final BrowserTargetPolicyStore store = mock(BrowserTargetPolicyStore.class);
    final BrowserTargetScopeService service = new BrowserTargetScopeService(store,
            Clock.fixed(Instant.ofEpochMilli(1000), ZoneOffset.UTC));

    BrowserRecordingProvenanceTest() {
        when(store.read(any())).thenReturn(new BrowserTargetPolicyStore.Stored(0, List.of(), 0, List.of()));
        when(store.subjects(any(), anyString(), anyString())).thenReturn(List.of());
    }

    BrowserDomainPolicy.Session prepare(String record) {
        var session = new BrowserDomainPolicy.Session(UUID.randomUUID().toString(), BrowserDirectRecordingIdentity.TARGET,
                UUID.randomUUID().toString(), "main-default-collector", 100000);
        var admission = new BrowserTargetScopeService.Admission(owner, BrowserDirectRecordingIdentity.root(ORIGIN),
                BrowserDirectRecordingIdentity.TARGET, "main-default-collector", "EXPLICIT_USER_START", "INTERACTIVE", true, null);
        service.prepare(admission, session, ORIGIN, "recording:" + record);
        return session;
    }

    BrowserTargetPolicy.RootReceipt acknowledge(BrowserDomainPolicy.Session session, String browserGeneration) {
        var receipt = new BrowserTargetPolicy.RootReceipt(ORIGIN, ADDRESSES, 443,
                BrowserTargetPolicy.fingerprint(ADDRESSES), NATIVE_GRANT_GENERATION, "0");
        service.acknowledge(owner, session, receipt, new BrowserDomainReply.Capability(
                "VERIFIED", BrowserTargetPolicy.PROTOCOL, "linux-managed-chromium", browserGeneration, REALM));
        return receipt;
    }

    @Test void dedicatedMetadataIsNotWrittenUntilSealAndDoesNotReadSharedHistory() {
        String id = UUID.randomUUID().toString();
        var session = prepare(id);
        acknowledge(session, UUID.randomUUID().toString());
        verify(store, never()).observe(argThat(s -> s.rootFlowId().equals("recording:" + id)), anyList(), anyLong());
        service.sealRecording(owner, session, "recording:" + id);
        verify(store).observe(argThat(s -> s.rootFlowId().equals("recording:" + id)), argThat(values ->
                values.size() == 1 && values.getFirst().observation().origin().equals(ORIGIN)), eq(1000L));
        assertThrows(RuntimeException.class, () -> service.observe(owner, session, List.of(), List.of()));
    }

    @Test void failedRootPersistenceCannotBeAcknowledgedOrSealedLater() {
        String id = UUID.randomUUID().toString();
        var session = prepare(id);
        when(store.observe(any(), anyList(), anyLong())).thenThrow(new IllegalStateException("storage unavailable"));
        String generation = UUID.randomUUID().toString();
        assertThrows(RuntimeException.class, () -> acknowledge(session, generation));
        assertThrows(RuntimeException.class, () -> acknowledge(session, generation));
        assertThrows(RuntimeException.class, () -> service.sealRecording(owner, session, "recording:" + id));
    }

    @Test void cannotSealAnotherRecordingOrUnacknowledgedScope() {
        String id = UUID.randomUUID().toString();
        var session = prepare(id);
        assertThrows(RuntimeException.class, () -> service.sealRecording(owner, session, "recording:" + id));
        acknowledge(session, UUID.randomUUID().toString());
        assertThrows(RuntimeException.class, () -> service.sealRecording(owner, session, "recording:" + UUID.randomUUID()));
    }

    BrowserTargetPolicy.Observation redirect(String generation) {
        return document("https://www.rfc-editor.org:443", ADDRESSES, generation);
    }

    private static BrowserTargetPolicy.Observation document(String origin, List<String> addresses, String generation) {
        return new BrowserTargetPolicy.Observation(origin, "DOCUMENT", "REDIRECT", "document", addresses, 443,
                BrowserTargetPolicy.fingerprint(addresses), generation, 1000, 100000, false);
    }

    private static BrowserDomainPolicy.Session replacement(BrowserDomainPolicy.Session previous) {
        return new BrowserDomainPolicy.Session(previous.runId(), previous.scope(), UUID.randomUUID().toString(),
                previous.collector(), previous.expiresAt());
    }

    private String request(BrowserDomainPolicy.Session session, BrowserTargetPolicy.Observation observation) {
        var intent = new BrowserDomainReply.Intent(UUID.randomUUID().toString(), observation.origin(), observation.navigation(),
                observation.expiresAt(), observation, "APPROVABLE");
        assertTrue(service.observe(owner, session, List.of(intent), List.of()).isEmpty());
        var pending = service.pending(owner, session);
        assertEquals(1, pending.size());
        assertEquals(intent.intentId(), pending.getFirst().intent().intentId());
        return pending.getFirst().requestId();
    }

    private static void assertNoGrants(BrowserDomainPolicy.Snapshot snapshot) {
        assertTrue(snapshot.allowlist().isEmpty());
        assertTrue(snapshot.documentGrants().isEmpty());
        assertTrue(snapshot.targetPolicy().grants().isEmpty());
    }

    @Test void liveAdoptionKeepsOnlyOriginalDocumentPinsAndRetiresOldContext() {
        var previous = prepare(UUID.randomUUID().toString());
        var receipt = acknowledge(previous, BROWSER_GENERATION);
        assertNotEquals(BROWSER_GENERATION, receipt.generation());
        var redirected = redirect(BROWSER_GENERATION);
        var ips = List.of("10.0.0.8");
        var resource = new BrowserTargetPolicy.Observation("https://assets.example:443", "PRIVATE_RESOURCE", null, "image",
                ips, 443, BrowserTargetPolicy.fingerprint(ips), BROWSER_GENERATION, 1000, previous.expiresAt(), true);
        for (var extra : List.of(redirected, resource)) {
            service.decide(owner, previous, request(previous, extra), BrowserTargetScopeService.Choice.SESSION_ALLOW, "0");
        }
        var before = service.snapshot(owner, previous);
        assertTrue(before.documentGrants().contains(new BrowserTargetPolicy.Grant(redirected.origin(), redirected.addresses(), false)));
        assertTrue(before.targetPolicy().grants().contains(new BrowserTargetPolicy.Grant(resource.origin(), ips, true)));
        String pending = request(previous, document(ORIGIN, List.of("192.0.43.9"), BROWSER_GENERATION));

        var next = replacement(previous);
        var adopted = service.adopt(owner, previous, next, receipt);
        var original = new BrowserTargetPolicy.Grant(ORIGIN, ADDRESSES, false);
        assertEquals(List.of(ORIGIN), adopted.allowlist());
        assertEquals(List.of(original), adopted.documentGrants());
        assertEquals(List.of(original), adopted.targetPolicy().grants());
        assertNotEquals(before.epoch().bindingId(), adopted.epoch().bindingId());
        assertTrue(adopted.epoch().session() > before.epoch().session());
        assertEquals(previous.contextId(), adopted.targetPolicy().binding().browserSessionId());
        assertEquals(adopted, service.snapshot(owner, next));
        assertTrue(service.pending(owner, next).isEmpty());
        assertEquals("BROWSER_TARGET_INTENT_STALE", assertThrows(BrowserDomainPolicy.PolicyException.class,
                () -> service.decide(owner, next, pending, BrowserTargetScopeService.Choice.SESSION_ALLOW, "0")).getMessage());
        assertEquals("BROWSER_TARGET_FORBIDDEN", assertThrows(BrowserDomainPolicy.PolicyException.class,
                () -> service.snapshot(owner, previous)).getMessage());
    }

    @Test void liveAdoptionDiscardsRootWhenCurrentPolicyDeniesIt() {
        var previous = prepare(UUID.randomUUID().toString());
        var receipt = acknowledge(previous, BROWSER_GENERATION);
        var subject = service.subject(owner, previous);
        var deny = new BrowserTargetPolicyStore.Rule(BrowserDirectRecordingIdentity.TARGET, ORIGIN, "DOCUMENT",
                BrowserDomainPolicy.Decision.DENY, ADDRESSES, false, 0);
        when(store.read(subject)).thenReturn(new BrowserTargetPolicyStore.Stored(1, List.of(deny), 0, List.of()));
        var next = replacement(previous);
        var adopted = service.adopt(owner, previous, next, receipt);
        assertNoGrants(adopted);
        assertEquals(List.of(new BrowserTargetPolicy.Denial(ORIGIN, "DOCUMENT")), adopted.denials());

        when(store.read(subject)).thenReturn(new BrowserTargetPolicyStore.Stored(2, List.of(), 0, List.of()));
        assertNoGrants(service.snapshot(owner, next));
    }

    @Test void liveAdoptionDiscardsRootWithChangedSessionPins() {
        var previous = prepare(UUID.randomUUID().toString());
        var receipt = acknowledge(previous, BROWSER_GENERATION);
        var changed = document(ORIGIN, List.of("192.0.43.9"), BROWSER_GENERATION);
        var decision = service.decide(owner, previous, request(previous, changed), BrowserTargetScopeService.Choice.SESSION_ALLOW, "0");
        assertEquals(List.of(new BrowserTargetPolicy.Grant(ORIGIN, changed.addresses(), false)), decision.snapshot().documentGrants());
        assertNoGrants(service.adopt(owner, previous, replacement(previous), receipt));
    }

    @Test void ordinaryAdoptionClearsEvenTheStartingDocument() {
        var previous = prepare(UUID.randomUUID().toString());
        acknowledge(previous, BROWSER_GENERATION);
        assertEquals(List.of(new BrowserTargetPolicy.Grant(ORIGIN, ADDRESSES, false)), service.snapshot(owner, previous).documentGrants());
        assertNoGrants(service.adopt(owner, previous, replacement(previous), null));
    }

    @Test void simultaneousSameOriginRecordingsKeepTheirOwnActualDependencies() {
        String first = UUID.randomUUID().toString();
        String second = UUID.randomUUID().toString();
        var a = prepare(first);
        var b = prepare(second);
        String generationA = UUID.randomUUID().toString();
        String generationB = UUID.randomUUID().toString();
        acknowledge(a, generationA);
        acknowledge(b, generationB);
        service.observe(owner, a, List.of(), List.of(redirect(generationA)));
        service.sealRecording(owner, a, "recording:" + first);
        service.sealRecording(owner, b, "recording:" + second);
        verify(store).observe(argThat(subject -> subject.rootFlowId().equals("recording:" + first)),
                argThat(values -> values.size() == 2), eq(1000L));
        verify(store).observe(argThat(subject -> subject.rootFlowId().equals("recording:" + second)),
                argThat(values -> values.size() == 1 && values.getFirst().observation().origin().equals(ORIGIN)), eq(1000L));
    }

    @Test void rootSuccessThenObservationPersistenceFailurePoisonsSeal() {
        String id = UUID.randomUUID().toString();
        var session = prepare(id);
        String generation = UUID.randomUUID().toString();
        acknowledge(session, generation);
        doThrow(new IllegalStateException("storage failure")).when(store).observe(any(), argThat(values ->
                values.stream().anyMatch(value -> value.observation().origin().contains("rfc-editor"))), anyLong());
        assertThrows(RuntimeException.class, () -> service.observe(owner, session, List.of(), List.of(redirect(generation))));
        assertThrows(RuntimeException.class, () -> service.sealRecording(owner, session, "recording:" + id));
        verify(store, never()).observe(argThat(subject -> subject.rootFlowId().equals("recording:" + id)), anyList(), anyLong());
    }

    @Test void failedFinalPersistenceCannotBeRetriedAsSuccessfulSeal() {
        String id = UUID.randomUUID().toString();
        var session = prepare(id);
        acknowledge(session, UUID.randomUUID().toString());
        doThrow(new IllegalStateException("storage failure")).when(store).observe(
                argThat(subject -> subject.rootFlowId().equals("recording:" + id)), anyList(), anyLong());
        assertThrows(RuntimeException.class, () -> service.sealRecording(owner, session, "recording:" + id));
        assertThrows(RuntimeException.class, () -> service.sealRecording(owner, session, "recording:" + id));
        verify(store, times(1)).observe(argThat(subject -> subject.rootFlowId().equals("recording:" + id)), anyList(), anyLong());
    }

    @Test void observationWaitingOnStateLockCannotWriteAfterRevocation() throws Exception {
        String id = UUID.randomUUID().toString();
        var session = prepare(id);
        String generation = UUID.randomUUID().toString();
        acknowledge(session, generation);
        var field = BrowserTargetScopeService.class.getDeclaredField("scopes");
        field.setAccessible(true);
        var states = (java.util.Map<?, ?>) field.get(service);
        Object state = states.get(session.contextId());
        var rejected = new java.util.concurrent.atomic.AtomicBoolean();
        var thread = new Thread(() -> {
            try { service.observe(owner, session, List.of(), List.of(redirect(generation))); }
            catch (RuntimeException expected) { rejected.set(true); }
        });
        synchronized (state) {
            thread.start();
            long limit = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(2);
            while (thread.getState() != Thread.State.BLOCKED && System.nanoTime() < limit) Thread.sleep(1);
            assertEquals(Thread.State.BLOCKED, thread.getState());
            service.revoke(owner, session);
        }
        thread.join(2000);
        assertTrue(rejected.get());
        verify(store, never()).observe(any(), argThat(values -> values.stream().anyMatch(value ->
                value.observation().origin().contains("rfc-editor"))), anyLong());
    }

    @Test void sealedDedicatedSourceSurvivesStoreReconstructionWithoutHistoricalSharedRedirect() {
        var fixture = new BrowserDirectRecordingPolicyTest.Fixture();
        String id = UUID.randomUUID().toString();
        var shared = new BrowserTargetPolicyStore.Subject(owner, BrowserDirectRecordingIdentity.root(ORIGIN), "main-default-collector", REALM);
        fixture.store.observe(shared, List.of(new BrowserTargetPolicyStore.Observed("direct-recording", redirect(UUID.randomUUID().toString()))), 900);
        var scoped = new BrowserTargetScopeService(fixture.store, Clock.fixed(Instant.ofEpochMilli(1000), ZoneOffset.UTC));
        var session = new BrowserDomainPolicy.Session(UUID.randomUUID().toString(), "direct-recording", UUID.randomUUID().toString(),
                "main-default-collector", 100000);
        var admission = new BrowserTargetScopeService.Admission(owner, shared.rootFlowId(), "direct-recording", "main-default-collector",
                "EXPLICIT_USER_START", "INTERACTIVE", true, null);
        scoped.prepare(admission, session, ORIGIN, "recording:" + id);
        String generation = UUID.randomUUID().toString();
        scoped.acknowledge(owner, session, new BrowserTargetPolicy.RootReceipt(ORIGIN, ADDRESSES, 443,
                BrowserTargetPolicy.fingerprint(ADDRESSES), generation, "0"),
                new BrowserDomainReply.Capability("VERIFIED", BrowserTargetPolicy.PROTOCOL, "linux-managed-chromium", generation, REALM));
        scoped.sealRecording(owner, session, "recording:" + id);
        var recreated = new BrowserTargetPolicyStore(fixture.sql);
        assertEquals(2, recreated.read(shared).observations().size());
        var dedicated = recreated.read(new BrowserTargetPolicyStore.Subject(owner, "recording:" + id, "main-default-collector", REALM));
        assertEquals(1, dedicated.observations().size());
        assertEquals(ORIGIN, dedicated.observations().getFirst().observation().origin());
        assertTrue(dedicated.rules().isEmpty());
    }

}
