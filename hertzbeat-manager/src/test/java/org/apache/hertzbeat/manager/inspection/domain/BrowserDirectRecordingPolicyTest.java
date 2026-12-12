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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply;
import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

class BrowserDirectRecordingPolicyTest {
    static final String INITIAL = "https://app.example:443";
    static final String LOGIN = "https://login.example:443";
    static final String ZONE = "main-default-collector";
    static final String REALM = "a".repeat(64);
    static final long NOW = 1900000000000L;
    static final long END = NOW + 60000;
    static final Owner OWNER = new Owner("alice", "workspace");

    static String uuid() {
        return UUID.randomUUID().toString();
    }

    static class Fixture {
        final JdbcTemplate sql = new JdbcTemplate(PublicB200Schema.fresh("direct-recording"));
        final BrowserTargetPolicyStore store = new BrowserTargetPolicyStore(sql);
        final BrowserTargetScopeService scopes =
                new BrowserTargetScopeService(
                        store, Clock.fixed(Instant.ofEpochMilli(NOW), ZoneOffset.UTC));
        final BrowserDomainHttpAccess access = mock(BrowserDomainHttpAccess.class);
        final BrowserDomainApprovals approvals = mock(BrowserDomainApprovals.class);
        final BrowserDirectRecordingPolicy management =
                new BrowserDirectRecordingPolicy(store, access, approvals);

        Fixture() {
            when(access.owner()).thenReturn(OWNER);
        }

        BrowserDomainPolicy.Session open(Owner owner, String origin, String realm) {
            var session =
                    new BrowserDomainPolicy.Session(uuid(), "direct-recording", uuid(), ZONE, END);
            var admission =
                    new BrowserTargetScopeService.Admission(
                            owner,
                            BrowserDirectRecordingIdentity.root(origin),
                            "direct-recording",
                            ZONE,
                            "EXPLICIT_USER_START",
                            "INTERACTIVE",
                            true,
                            null);
            scopes.prepare(admission, session, origin);
            var ips = List.of("8.8.8.8");
            String generation = uuid();
            scopes.acknowledge(
                    owner,
                    session,
                    new BrowserTargetPolicy.RootReceipt(
                            origin,
                            ips,
                            443,
                            BrowserTargetPolicy.fingerprint(ips),
                            generation,
                            "0"),
                    new BrowserDomainReply.Capability(
                            "VERIFIED",
                            BrowserTargetPolicy.PROTOCOL,
                            "linux-managed-chromium",
                            generation,
                            realm));
            return session;
        }

        BrowserDomainReply.Intent intent(
                Owner owner,
                BrowserDomainPolicy.Session session,
                String address,
                String eligibility,
                String kind) {
            var ips = address == null ? List.<String>of() : List.of(address);
            // Existing root metadata provides the exact trusted generation.
            var subject = scopes.subject(owner, session);
            String gen = store.read(subject).observations().getFirst().observation().generation();
            String navigation = kind.equals("DOCUMENT") ? "REDIRECT" : null;
            var observed =
                    new BrowserTargetPolicy.Observation(
                            LOGIN,
                            kind,
                            navigation,
                            kind.equals("DOCUMENT") ? "document" : "fetch",
                            ips,
                            443,
                            BrowserTargetPolicy.fingerprint(ips),
                            gen,
                            NOW,
                            END,
                            address != null && address.startsWith("10."));
            return new BrowserDomainReply.Intent(
                    uuid(), LOGIN, navigation, END, observed, eligibility);
        }

        void remember(
                BrowserDomainPolicy.Session s,
                String address,
                BrowserTargetScopeService.Choice choice) {
            scopes.observe(
                    OWNER,
                    s,
                    List.of(intent(OWNER, s, address, "APPROVABLE", "DOCUMENT")),
                    List.of());
            var request = scopes.pending(OWNER, s).getFirst();
            scopes.decide(
                    OWNER,
                    s,
                    request.requestId(),
                    choice,
                    Long.toString(scopes.snapshot(OWNER, s).epoch().permanent()));
        }
    }

    @Test
    void recordingFillUsesTheAcknowledgedDirectDocumentAndRechecksRevocation() {
        var fixture = new Fixture();
        var session = fixture.open(OWNER, INITIAL, REALM);
        var reached = new java.util.concurrent.atomic.AtomicBoolean();
        fixture.scopes.withCredentialFill(OWNER, session, INITIAL, check -> {
            check.run();
            reached.set(true);
        });
        assertTrue(reached.get());
        assertThrows(BrowserDomainPolicy.PolicyException.class,
                () -> fixture.scopes.withCredentialFill(OWNER, session, LOGIN, ignored -> org.junit.jupiter.api.Assertions.fail()));
        fixture.scopes.withCredentialFill(OWNER, session, INITIAL, check -> {
            fixture.scopes.revoke(OWNER, session);
            assertThrows(BrowserDomainPolicy.PolicyException.class, check::run);
        });
    }

    @Test
    void stableScopeAndOwnedEntryPoint() {
        var fixture = new Fixture();
        var targets = fixture.scopes;
        var access = mock(BrowserDomainHttpAccess.class);
        var owned = new BrowserDomainOwnedScopes(null, access, null);
        owned.setTargets(targets);
        var first = owned.prepare(OWNER, uuid(), "direct-recording", "https://app.example/a?secret=one", END, "recording:" + uuid());
        var second = owned.prepare(OWNER, uuid(), "direct-recording", "https://app.example/other?secret=two", END, "recording:" + uuid());
        assertEquals(BrowserDirectRecordingIdentity.root(INITIAL), targets.admission(OWNER, first.session()).rootFlowId());
        assertEquals(BrowserDirectRecordingIdentity.root(INITIAL), targets.admission(OWNER, second.session()).rootFlowId());
        assertTrue(targets.admission(OWNER, first.session()).persistable());
        assertNotEquals(
                BrowserDirectRecordingIdentity.root(INITIAL),
                BrowserDirectRecordingIdentity.root("http://app.example:443"));
        assertNotEquals(
                BrowserDirectRecordingIdentity.root(INITIAL),
                BrowserDirectRecordingIdentity.root("https://app.example:8443"));
        assertThrows(
                RuntimeException.class,
                () -> BrowserDirectRecordingIdentity.root("https://app.example:443/path?secret=x"));
        assertFalse(BrowserDirectRecordingIdentity.root(INITIAL).matches("[a-f0-9-]{36}"));
    }

    @Test
    void persistentReentryAndIsolation() {
        var f = new Fixture();
        var s = f.open(OWNER, INITIAL, REALM);
        f.remember(s, "1.1.1.1", BrowserTargetScopeService.Choice.ALWAYS_ALLOW);
        var next = f.open(OWNER, INITIAL, REALM);
        assertEquals(
                1,
                f.scopes
                        .observe(
                                OWNER,
                                next,
                                List.of(f.intent(OWNER, next, "1.1.1.1", "APPROVABLE", "DOCUMENT")),
                                List.of())
                        .size());
        for (var args :
                List.of(
                        new String[] {"alice", "workspace", "https://other.example:443", REALM},
                        new String[] {"bob", "workspace", INITIAL, REALM},
                        new String[] {"alice", "other", INITIAL, REALM},
                        new String[] {"alice", "workspace", INITIAL, "b".repeat(64)})) {
            var owner = new Owner(args[0], args[1]);
            var isolated = f.open(owner, args[2], args[3]);
            assertTrue(
                    f.scopes
                            .observe(
                                    owner,
                                    isolated,
                                    List.of(
                                            f.intent(
                                                    owner,
                                                    isolated,
                                                    "1.1.1.1",
                                                    "APPROVABLE",
                                                    "DOCUMENT")),
                                    List.of())
                            .isEmpty());
            assertEquals(1, f.scopes.pending(owner, isolated).size());
        }
        var changed = f.open(OWNER, INITIAL, REALM);
        assertTrue(
                f.scopes
                        .observe(
                                OWNER,
                                changed,
                                List.of(
                                        f.intent(
                                                OWNER,
                                                changed,
                                                "9.9.9.9",
                                                "APPROVABLE",
                                                "DOCUMENT")),
                                List.of())
                        .isEmpty());
    }

    @Test
    void permanentDenialSurvivesRealmAckAndRevocationRestoresPending() {
        var f = new Fixture();
        var first = f.open(OWNER, INITIAL, REALM);
        var next = f.open(OWNER, INITIAL, "b".repeat(64));
        var intent = f.intent(OWNER, next, "9.9.9.9", "APPROVABLE", "DOCUMENT");
        f.scopes.observe(OWNER, next, List.of(intent), List.of());
        var pending = f.scopes.pending(OWNER, next).getFirst();
        var previouslyAllowed = f.open(OWNER, INITIAL, "c".repeat(64));
        f.remember(previouslyAllowed, "1.1.1.1", BrowserTargetScopeService.Choice.ALWAYS_ALLOW);
        f.remember(first, "1.1.1.1", BrowserTargetScopeService.Choice.DENY_ALWAYS);
        assertFalse(f.scopes.snapshot(OWNER, previouslyAllowed).allowlist().contains(LOGIN));
        assertEquals("DENY", f.scopes.observe(OWNER, previouslyAllowed,
                List.of(f.intent(OWNER, previouslyAllowed, "1.1.1.1", "APPROVABLE", "DOCUMENT")), List.of())
                .getFirst().intentDecision());
        assertTrue(
                f.scopes.snapshot(OWNER, next).denials().stream()
                        .anyMatch(rule -> rule.origin().equals(LOGIN)));
        assertThrows(
                RuntimeException.class,
                () ->
                        f.scopes.decide(
                                OWNER,
                                next,
                                pending.requestId(),
                                BrowserTargetScopeService.Choice.SESSION_ALLOW,
                                "0"));
        assertEquals(
                "DENY",
                f.scopes
                        .observe(OWNER, next, List.of(intent), List.of())
                        .getFirst()
                        .intentDecision());
        var entry = f.management.review(INITIAL).entries().getFirst();
        f.management.revoke(INITIAL, entry.ruleId(), entry.policyRevision());
        assertTrue(f.scopes.snapshot(OWNER, next).denials().isEmpty());
        assertTrue(f.scopes.observe(OWNER, next, List.of(intent), List.of()).isEmpty());
        assertEquals(1, f.scopes.pending(OWNER, next).size());
    }

    @Test
    void denyWinsAndProtectionCannotBeAllowed() {
        var f = new Fixture();
        var s = f.open(OWNER, INITIAL, REALM);
        f.remember(s, "1.1.1.1", BrowserTargetScopeService.Choice.DENY_ALWAYS);
        var next = f.open(OWNER, INITIAL, REALM);
        var automatic =
                f.scopes.observe(
                        OWNER,
                        next,
                        List.of(f.intent(OWNER, next, "9.9.9.9", "APPROVABLE", "DOCUMENT")),
                        List.of());
        assertEquals("DENY", automatic.getFirst().intentDecision());
        for (var eligibility : List.of("HARD_DENY", "UNRESOLVED")) {
            var fresh = new Fixture();
            var session = fresh.open(OWNER, INITIAL, REALM);
            fresh.scopes.observe(
                    OWNER,
                    session,
                    List.of(
                            fresh.intent(
                                    OWNER,
                                    session,
                                    eligibility.equals("HARD_DENY") ? "169.254.169.254" : null,
                                    eligibility,
                                    "DOCUMENT")),
                    List.of());
            var request = fresh.scopes.pending(OWNER, session).getFirst();
            assertThrows(
                    RuntimeException.class,
                    () ->
                            fresh.scopes.decide(
                                    OWNER,
                                    session,
                                    request.requestId(),
                                    BrowserTargetScopeService.Choice.ALWAYS_ALLOW,
                                    "0"));
            fresh.scopes.decide(
                    OWNER,
                    session,
                    request.requestId(),
                    BrowserTargetScopeService.Choice.DENY_ALWAYS,
                    "0");
        }
    }

    @Test
    void privateResourceCannotGainPersistenceInDirectScope() {
        var f = new Fixture();
        var s = f.open(OWNER, INITIAL, REALM);
        f.scopes.observe(
                OWNER,
                s,
                List.of(f.intent(OWNER, s, "10.0.0.1", "APPROVABLE", "PRIVATE_RESOURCE")),
                List.of());
        var request = f.scopes.pending(OWNER, s).getFirst();
        assertFalse(request.canPersist());
        assertThrows(
                RuntimeException.class,
                () ->
                        f.scopes.decide(
                                OWNER,
                                s,
                                request.requestId(),
                                BrowserTargetScopeService.Choice.ALWAYS_ALLOW,
                                "0"));
    }

    @Test
    void managementWorksWithoutSessionAndRevokesExactRuleWithRevision() {
        var f = new Fixture();
        var s = f.open(OWNER, INITIAL, REALM);
        f.remember(s, "1.1.1.1", BrowserTargetScopeService.Choice.ALWAYS_ALLOW);
        var other = f.open(OWNER, INITIAL, "b".repeat(64));
        f.remember(other, "1.1.1.1", BrowserTargetScopeService.Choice.DENY_ALWAYS);
        var entries = f.management.review(INITIAL).entries();
        assertEquals(2, entries.size());
        assertNotEquals(entries.get(0).environmentId(), entries.get(1).environmentId());
        var allow =
                entries.stream()
                        .filter(e -> e.decision() == BrowserDomainPolicy.Decision.ALLOW)
                        .findFirst()
                        .orElseThrow();
        assertThrows(
                RuntimeException.class, () -> f.management.revoke(INITIAL, allow.ruleId(), "999"));
        assertEquals(2, f.management.review(INITIAL).entries().size());
        when(f.access.owner()).thenReturn(new Owner("bob", "workspace"));
        assertTrue(f.management.review(INITIAL).entries().isEmpty());
        assertThrows(
                RuntimeException.class,
                () -> f.management.revoke(INITIAL, allow.ruleId(), allow.policyRevision()));
        when(f.access.owner()).thenReturn(OWNER);
        assertEquals(
                1,
                f.management
                        .revoke(INITIAL, allow.ruleId(), allow.policyRevision())
                        .entries()
                        .size());
        assertFalse(f.scopes.snapshot(OWNER, s).allowlist().contains(LOGIN));
        verify(f.approvals).synchronizeTargets(OWNER, BrowserDirectRecordingIdentity.root(INITIAL));
    }

    @Test
    void syncFailureNeverReportsSuccessAndDeletionStaysCommitted() {
        var f = new Fixture();
        var s = f.open(OWNER, INITIAL, REALM);
        f.remember(s, "1.1.1.1", BrowserTargetScopeService.Choice.ALWAYS_ALLOW);
        var e = f.management.review(INITIAL).entries().getFirst();
        doThrow(BrowserDomainPolicy.failure("BROWSER_TARGET_POLICY_SYNC_UNCONFIRMED"))
                .when(f.approvals)
                .synchronizeTargets(any(), any());
        assertThrows(
                RuntimeException.class,
                () -> f.management.revoke(INITIAL, e.ruleId(), e.policyRevision()));
        assertTrue(f.management.review(INITIAL).entries().isEmpty());
    }

    @Test
    void permanentRootDenialIsManageableWithoutBrowserStartup() {
        var f = new Fixture();
        var first = f.open(OWNER, INITIAL, REALM);
        var subject = f.scopes.subject(OWNER, first);
        f.store.replace(
                subject,
                0,
                List.of(
                        new BrowserTargetPolicyStore.Rule(
                                "direct-recording",
                                INITIAL,
                                "DOCUMENT",
                                BrowserDomainPolicy.Decision.DENY,
                                List.of(),
                                false,
                                0)),
                OWNER.principal(),
                NOW);
        assertThrows(RuntimeException.class, () -> f.open(OWNER, INITIAL, REALM));
        var entry = f.management.review(INITIAL).entries().getFirst();
        f.management.revoke(INITIAL, entry.ruleId(), entry.policyRevision());
        assertNotNull(f.open(OWNER, INITIAL, REALM));
    }

    @Test
    void allMatchingLiveScopesAreRestrictedAndFailuresCloseOnlyAffectedScopes() {
        var scopes = mock(BrowserTargetScopeService.class);
        var transport = mock(BrowserDomainTransport.class);
        var service = new BrowserDomainApprovals(null, null, null, transport);
        service.setTargets(scopes);
        var one = mock(BrowserDomainChannel.class);
        var two = mock(BrowserDomainChannel.class);
        var other = mock(BrowserDomainChannel.class);
        String root = BrowserDirectRecordingIdentity.root(INITIAL);
        for (var handle : List.of(one, two, other)) {
            var session =
                    new BrowserDomainPolicy.Session(uuid(), "direct-recording", uuid(), ZONE, END);
            when(handle.capturedOwner()).thenReturn(OWNER);
            when(handle.capturedSession()).thenReturn(session);
            when(scopes.contains(OWNER, session)).thenReturn(true);
            when(scopes.admission(OWNER, session))
                    .thenReturn(
                            new BrowserTargetScopeService.Admission(
                                    OWNER,
                                    handle == other
                                            ? BrowserDirectRecordingIdentity.root(
                                                    "https://other.example:443")
                                            : root,
                                    "direct-recording",
                                    ZONE,
                                    "EXPLICIT_USER_START",
                                    "INTERACTIVE",
                                    true,
                                    null));
        }
        when(transport.active(OWNER, ZONE)).thenReturn(List.of(one, two, other));
        when(transport.restrict(eq(one), any())).thenReturn("UNCONFIRMED");
        when(transport.restrict(eq(two), any())).thenReturn("APPLIED");
        assertThrows(RuntimeException.class, () -> service.synchronizeTargets(OWNER, root));
        verify(one).failClosed();
        verify(transport).restrict(eq(two), any());
        verify(two, never()).failClosed();
        verify(transport, never()).restrict(eq(other), any());
        verify(other, never()).failClosed();
        clearInvocations(transport, one, two, other);
        when(scopes.admission(OWNER, one.capturedSession()))
                .thenThrow(BrowserDomainPolicy.failure("BROWSER_TARGET_SESSION_EXPIRED"));
        assertThrows(RuntimeException.class, () -> service.synchronizeTargets(OWNER, root));
        verify(one).failClosed();
        verify(transport).restrict(eq(two), any());
        verify(transport, never()).restrict(eq(other), any());
        verify(other, never()).failClosed();
    }

    @Test
    void strictManagementRequestDoesNotAcceptTargetDataOrSecrets() {
        assertEquals(
                INITIAL,
                org.apache.hertzbeat.manager.controller.BrowserDomainPolicyHttp.directReview(
                        "{\"origin\":\"" + INITIAL + "\"}"));
        assertThrows(
                RuntimeException.class,
                () ->
                        org.apache.hertzbeat.manager.controller.BrowserDomainPolicyHttp
                                .directReview(
                                        "{\"origin\":\"https://app.example:443/a?secret=x\"}"));
        assertThrows(
                RuntimeException.class,
                () ->
                        org.apache.hertzbeat.manager.controller.BrowserDomainPolicyHttp
                                .directReview(
                                        "{\"origin\":\"" + INITIAL + "\",\"owner\":\"bob\"}"));
    }

    @Test
    void importingRecordingCopiesEvidenceButNeverPersistentRulesToRealFlow() throws Exception {
        var f = new Fixture();
        var session = f.open(OWNER, INITIAL, REALM);
        f.remember(session, "1.1.1.1", BrowserTargetScopeService.Choice.ALWAYS_ALLOW);
        var recordings =
                mock(org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.class);
        String recordingId = uuid();
        String flow = uuid();
        String run = uuid();
        String editor = "{\"recording\":{\"runId\":\"" + run + "\",\"phase\":\"returned\",\"direct\":{\"state\":\"closed\","
                + "\"provenanceComplete\":true,\"provenanceRunId\":\"" + run + "\"}}}";
        when(recordings.authorizationContent(OWNER, recordingId)).thenReturn(com.google.gson.JsonParser.parseString(editor).getAsJsonObject());
        var source = f.store.read(f.scopes.subject(OWNER, session));
        f.store.observe(new BrowserTargetPolicyStore.Subject(OWNER, "recording:" + recordingId, ZONE, REALM), source.observations(), NOW);
        var authorization =
                new BrowserFlowAuthorization(
                        f.store,
                        null,
                        recordings,
                        Clock.fixed(Instant.ofEpochMilli(NOW), ZoneOffset.UTC),
                        ZONE);
        authorization.setRecordingRuntime(new org.apache.hertzbeat.manager.inspection.InspectionRecordingRuntime(
                recordings, mock(org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows.class)));
        var method =
                BrowserFlowAuthorization.class.getDeclaredMethod(
                        "copyRecordingMetadata",
                        Owner.class,
                        String.class,
                        String.class,
                        List.class);
        method.setAccessible(true);
        method.invoke(
                authorization,
                OWNER,
                recordingId,
                flow,
                List.of(new BrowserFlowAuthorization.Root("flow-node", INITIAL, ZONE)));
        var copied = f.store.read(new BrowserTargetPolicyStore.Subject(OWNER, flow, ZONE, REALM));
        assertTrue(copied.rules().isEmpty());
        assertEquals(2, copied.observations().size());
        assertTrue(
                copied.observations().stream()
                        .allMatch(value -> value.targetId().equals("flow-node")));
    }

    public static void main(String[] args) throws Exception {
        var instance = new BrowserDirectRecordingPolicyTest();
        int count = 0;
        for (var method : BrowserDirectRecordingPolicyTest.class.getDeclaredMethods())
            if (method.isAnnotationPresent(Test.class)) {
                try {
                    method.invoke(instance);
                    System.out.println("PASS " + method.getName());
                    count++;
                } catch (java.lang.reflect.InvocationTargetException e) {
                    throw new RuntimeException(method.getName(), e.getCause());
                }
            }
        System.out.println("Tests passed: " + count);
    }
}
