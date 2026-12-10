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

import static org.apache.hertzbeat.common.constants.CommonConstants.MAIN_COLLECTOR_NODE;
import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Capability.HARD_DENY;
import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Capability.UNVERIFIED;
import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Capability.VERIFIED;
import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Decision.ALLOW;
import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Decision.DENY;
import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Navigation.TOP;
import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.failure;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.Gson;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.junit.jupiter.api.Test;

class BrowserDomainPolicyServiceTest {
    private static final String ORIGIN = "https://login.example:443";
    private static final Owner ALICE = new Owner("alice", "workspace-a");
    private static final Owner BOB = new Owner("bob", "workspace-a");
    private static final Owner OPERATOR = new Owner("operator", "workspace-a");

    @Test
    void sessionDecisionsUseOnlyTheServerPendingOriginAndSurviveReconnectButNotRestart() throws Exception {
        var fixture = new Fixture();
        var pending = fixture.service.request(ALICE, fixture.session, ORIGIN, TOP);
        assertEquals(BrowserDomainPolicy.Outcome.PENDING, pending.outcome());
        assertEquals(ORIGIN, pending.pending().origin());
        assertEquals(pending.pending(), fixture.service.request(ALICE, fixture.session, ORIGIN, BrowserDomainPolicy.Navigation.REDIRECT).pending());
        var approved = fixture.service.decide(ALICE, fixture.session, pending.pending().requestId(), ALLOW);
        assertEquals(BrowserDomainPolicy.Outcome.ALLOW, approved.outcome());
        assertTrue(fixture.service.revalidate(ALICE, fixture.session, ORIGIN, approved.epoch()));
        assertEquals(approved, fixture.service.request(ALICE, fixture.session, ORIGIN, TOP));
        assertThrows(BrowserDomainPolicy.PolicyException.class,
                () -> fixture.service.decide(ALICE, fixture.session, pending.pending().requestId(), DENY));
        var restarted = fixture.grant(ALICE, "context-new");
        assertEquals(BrowserDomainPolicy.Outcome.PENDING, fixture.service.request(ALICE, restarted, ORIGIN, TOP).outcome());
        assertFalse(fixture.service.revalidate(ALICE, restarted, ORIGIN, approved.epoch()));
        var recreated = new BrowserDomainPolicyService(fixture.store, fixture.permissions, (owner, session, origin) -> VERIFIED, fixture.clock);
        assertEquals(BrowserDomainPolicy.Outcome.PENDING, recreated.request(ALICE, fixture.session, ORIGIN, TOP).outcome());
    }

    @Test
    void differentActorsWorkspacesRunsAndContextsCannotReusePendingDecisions() throws Exception {
        var fixture = new Fixture();
        var request = fixture.service.request(ALICE, fixture.session, ORIGIN, TOP).pending();
        assertThrows(BrowserDomainPolicy.PolicyException.class, () -> fixture.service.pending(BOB, fixture.session));
        var bob = fixture.grant(BOB, "context-bob");
        assertThrows(BrowserDomainPolicy.PolicyException.class,
                () -> fixture.service.decide(BOB, bob, request.requestId(), ALLOW));
        var otherWorkspace = new Owner("alice", "workspace-b");
        var other = fixture.grant(otherWorkspace, "context-other-workspace");
        assertThrows(BrowserDomainPolicy.PolicyException.class,
                () -> fixture.service.decide(otherWorkspace, other, request.requestId(), ALLOW));
        assertEquals(1, fixture.service.pending(ALICE, fixture.session).size());
        fixture.permissions.owners.remove(fixture.session);
        assertThrows(BrowserDomainPolicy.PolicyException.class, () -> fixture.service.pending(ALICE, fixture.session));
    }

    @Test
    void permanentDenyAndHardNetworkDenialCannotBeOverriddenBySessionApproval() throws Exception {
        var fixture = new Fixture();
        var pending = fixture.service.request(ALICE, fixture.session, ORIGIN, TOP).pending();
        var accepted = fixture.service.decide(ALICE, fixture.session, pending.requestId(), ALLOW);
        fixture.service.putRule(OPERATOR, MAIN_COLLECTOR_NODE, 0, ORIGIN, DENY);
        assertEquals("BROWSER_DOMAIN_PERMANENT_DENY", fixture.service.request(ALICE, fixture.session, ORIGIN, TOP).code());
        assertFalse(fixture.service.revalidate(ALICE, fixture.session, ORIGIN, accepted.epoch()));
        fixture.service.putRule(OPERATOR, MAIN_COLLECTOR_NODE, 1, ORIGIN, ALLOW);
        fixture.capability = HARD_DENY;
        assertEquals("BROWSER_DOMAIN_NETWORK_DENY", fixture.service.request(ALICE, fixture.session, ORIGIN, TOP).code());
        fixture.capability = UNVERIFIED;
        assertEquals("BROWSER_DOMAIN_EGRESS_UNVERIFIED", fixture.service.request(ALICE, fixture.session, ORIGIN, TOP).code());
    }

    @Test
    void sessionDenyCanNarrowPermanentAllowAndAnyEpochChangeInvalidatesOldEvaluation() throws Exception {
        var fixture = new Fixture();
        var pending = fixture.service.request(ALICE, fixture.session, ORIGIN, TOP).pending();
        fixture.service.decide(ALICE, fixture.session, pending.requestId(), DENY);
        fixture.service.putRule(OPERATOR, MAIN_COLLECTOR_NODE, 0, ORIGIN, ALLOW);
        assertEquals("BROWSER_DOMAIN_SESSION_DENY", fixture.service.request(ALICE, fixture.session, ORIGIN, TOP).code());
        var bob = fixture.grant(BOB, "context-bob");
        var allowed = fixture.service.request(BOB, bob, ORIGIN, TOP);
        assertEquals(BrowserDomainPolicy.Outcome.ALLOW, allowed.outcome());
        fixture.service.removeRule(OPERATOR, MAIN_COLLECTOR_NODE, 1, ORIGIN);
        assertFalse(fixture.service.revalidate(BOB, bob, ORIGIN, allowed.epoch()));
        assertEquals(2, fixture.service.rules(OPERATOR, MAIN_COLLECTOR_NODE).revision());
    }

    @Test
    void permanentRuleCrudRequiresWorkbenchAndCollectorPermissionAndUsesCas() throws Exception {
        var fixture = new Fixture();
        fixture.permissions.workbenchAllowed = false;
        assertThrows(BrowserDomainPolicy.PolicyException.class,
                () -> fixture.service.putRule(ALICE, MAIN_COLLECTOR_NODE, 0, ORIGIN, ALLOW));
        assertThrows(BrowserDomainPolicy.PolicyException.class, () -> fixture.service.rules(ALICE, MAIN_COLLECTOR_NODE));
        fixture.permissions.workbenchAllowed = true;
        fixture.service.putRule(ALICE, MAIN_COLLECTOR_NODE, 0, ORIGIN, DENY);
        assertEquals(fixture.service.rules(ALICE, MAIN_COLLECTOR_NODE), fixture.service.rules(BOB, MAIN_COLLECTOR_NODE));
        assertThrows(BrowserDomainPolicy.PolicyException.class,
                () -> fixture.service.removeRule(OPERATOR, MAIN_COLLECTOR_NODE, 0, ORIGIN));
        assertThrows(BrowserDomainPolicy.PolicyException.class,
                () -> fixture.service.rules(OPERATOR, "other-online-collector"));
        assertEquals(0, fixture.service.rules(new Owner("operator", "workspace-b"), MAIN_COLLECTOR_NODE).revision());
        fixture.permissions.workbenchAllowed = false;
        assertThrows(BrowserDomainPolicy.PolicyException.class, () -> fixture.service.rules(OPERATOR, MAIN_COLLECTOR_NODE));
    }

    @Test
    void unknownOrExpiredRequestsAndClosedBindingsCannotMintPermissions() throws Exception {
        var fixture = new Fixture();
        var pending = fixture.service.request(ALICE, fixture.session, ORIGIN, TOP).pending();
        fixture.clock.now += 120001;
        assertTrue(fixture.service.pending(ALICE, fixture.session).isEmpty());
        assertThrows(BrowserDomainPolicy.PolicyException.class,
                () -> fixture.service.decide(ALICE, fixture.session, pending.requestId(), ALLOW));
        var fresh = fixture.service.request(ALICE, fixture.session, ORIGIN, TOP).pending();
        assertNotEquals(pending.requestId(), fresh.requestId());
        fixture.service.revokeSession(ALICE, fixture.session);
        assertThrows(BrowserDomainPolicy.PolicyException.class, () -> fixture.service.pending(ALICE, fixture.session));
        var notOpened = fixture.grant(ALICE, "revoked-before-open");
        fixture.service.revokeSession(ALICE, notOpened);
        assertThrows(BrowserDomainPolicy.PolicyException.class, () -> fixture.service.request(ALICE, notOpened, ORIGIN, TOP));
        fixture.clock.now = fixture.session.expiresAt();
        assertThrows(BrowserDomainPolicy.PolicyException.class, () -> fixture.service.request(ALICE, fixture.session, ORIGIN, TOP));
    }

    @Test
    void pendingRequestsAreBoundedOriginOnlyAndNeverContainTargetUrlsOrValues() throws Exception {
        var fixture = new Fixture();
        for (int index = 0; index < 32; index++) {
            var reply = fixture.service.request(ALICE, fixture.session, "https://host-" + index + ".example", TOP);
            assertEquals(BrowserDomainPolicy.Outcome.PENDING, reply.outcome());
        }
        assertEquals(32, fixture.service.pending(ALICE, fixture.session).size());
        assertThrows(BrowserDomainPolicy.PolicyException.class,
                () -> fixture.service.request(ALICE, fixture.session, ORIGIN, TOP));
        assertThrows(IllegalArgumentException.class,
                () -> fixture.service.request(ALICE, fixture.session, "https://login.example/callback?token=fixture-secret", TOP));
        String json = new Gson().toJson(fixture.service.pending(ALICE, fixture.session));
        assertFalse(json.contains("token"));
        assertFalse(json.contains("callback"));
        assertFalse(json.contains("alice"));
        assertFalse(json.contains(fixture.session.contextId()));
        assertFalse(fixture.service.pending(ALICE, fixture.session).toString().contains("host-"));
    }

    @Test
    void defaultEgressIsUnverifiedAndNoRuleCanActivateIt() throws Exception {
        var fixture = new Fixture();
        var service = new BrowserDomainPolicyService(fixture.store, fixture.permissions);
        service.putRule(OPERATOR, MAIN_COLLECTOR_NODE, 0, ORIGIN, ALLOW);
        assertEquals(BrowserDomainPolicy.Outcome.DENY, service.request(ALICE, fixture.session, ORIGIN, TOP).outcome());
        assertTrue(service.pending(ALICE, fixture.session).isEmpty());
    }

    @Test
    void revocationBeforeAnAuthorizedRequestRegistersStillFencesItsSession() throws Exception {
        var fixture = new Fixture();
        var checked = new CountDownLatch(1);
        var resume = new CountDownLatch(1);
        var first = new AtomicBoolean(true);
        var permissions = new BrowserDomainPolicyService.Permissions() {
            @Override public void requireSession(Owner owner, BrowserDomainPolicy.Session session) {
                fixture.permissions.requireSession(owner, session);
                if (first.compareAndSet(true, false)) {
                    checked.countDown();
                    try {
                        if (!resume.await(2, TimeUnit.SECONDS)) throw failure("TEST_WAIT_EXPIRED");
                    } catch (InterruptedException exception) {
                        Thread.currentThread().interrupt();
                        throw failure("TEST_INTERRUPTED");
                    }
                }
            }

            @Override public void requireWorkbenchAccess(Owner owner, String collector) {
                fixture.permissions.requireWorkbenchAccess(owner, collector);
            }
        };
        var service = new BrowserDomainPolicyService(fixture.store, permissions, (owner, session, origin) -> VERIFIED, fixture.clock);
        try (var pool = Executors.newSingleThreadExecutor()) {
            var request = pool.submit(() -> service.request(ALICE, fixture.session, ORIGIN, TOP));
            try {
                assertTrue(checked.await(2, TimeUnit.SECONDS));
                service.revokeSession(ALICE, fixture.session);
            } finally {
                resume.countDown();
            }
            var exception = assertThrows(java.util.concurrent.ExecutionException.class, () -> request.get(2, TimeUnit.SECONDS));
            assertEquals("BROWSER_DOMAIN_SESSION_REVOKED", exception.getCause().getMessage());
        }
    }

    @Test
    void everyNavigationKindSharesOneOriginDecisionAndFreshAuthorizationIsAlwaysRequired() throws Exception {
        var fixture = new Fixture();
        var pending = fixture.service.request(ALICE, fixture.session, ORIGIN, BrowserDomainPolicy.Navigation.POPUP).pending();
        var accepted = fixture.service.decide(ALICE, fixture.session, pending.requestId(), ALLOW);
        for (var kind : BrowserDomainPolicy.Navigation.values()) {
            assertEquals(accepted, fixture.service.request(ALICE, fixture.session, ORIGIN, kind));
        }
        assertEquals(BrowserDomainPolicy.Outcome.PENDING,
                fixture.service.request(ALICE, fixture.session, "https://sub.login.example", TOP).outcome());
        fixture.permissions.owners.remove(fixture.session);
        assertFalse(fixture.service.revalidate(ALICE, fixture.session, ORIGIN, accepted.epoch()));
        assertThrows(BrowserDomainPolicy.PolicyException.class,
                () -> fixture.service.decide(ALICE, fixture.session, UUID.randomUUID().toString(), ALLOW));
    }

    @Test
    void authorizationRevokedDuringEgressInspectionCannotReturnAnAllowResult() throws Exception {
        var fixture = new Fixture();
        fixture.service.putRule(OPERATOR, MAIN_COLLECTOR_NODE, 0, ORIGIN, ALLOW);
        var service = new BrowserDomainPolicyService(fixture.store, fixture.permissions, (owner, session, origin) -> {
            fixture.permissions.owners.remove(session);
            return VERIFIED;
        }, fixture.clock);
        assertThrows(BrowserDomainPolicy.PolicyException.class, () -> service.request(ALICE, fixture.session, ORIGIN, TOP));
    }

    @Test
    void singleDnsRootDotSharesThePermissionFamilyForAllowDenyCasAndRemoval() throws Exception {
        var fixture = new Fixture();
        fixture.service.putRule(ALICE, MAIN_COLLECTOR_NODE, 0, ORIGIN, ALLOW);
        assertEquals(BrowserDomainPolicy.Outcome.ALLOW, fixture.service.request(ALICE, fixture.session, ORIGIN, TOP).outcome());
        assertEquals(BrowserDomainPolicy.Outcome.ALLOW,
                fixture.service.request(ALICE, fixture.session, "https://login.example.", TOP).outcome());
        assertThrows(BrowserDomainPolicy.PolicyException.class,
                () -> fixture.service.putRule(BOB, MAIN_COLLECTOR_NODE, 0, "https://login.example.", DENY));
        var denied = fixture.service.putRule(BOB, MAIN_COLLECTOR_NODE, 1, "https://login.example.", DENY);
        assertEquals(Map.of(ORIGIN, DENY), denied.origins());
        assertEquals("BROWSER_DOMAIN_PERMANENT_DENY", fixture.service.request(ALICE, fixture.session, ORIGIN, TOP).code());
        assertEquals("BROWSER_DOMAIN_PERMANENT_DENY", fixture.service.request(ALICE, fixture.session, "https://login.example.", TOP).code());
        assertTrue(fixture.service.removeRule(ALICE, MAIN_COLLECTOR_NODE, 2, "https://login.example.").origins().isEmpty());
        var plain = fixture.service.request(ALICE, fixture.session, ORIGIN, TOP);
        var dotted = fixture.service.request(ALICE, fixture.session, "https://login.example.", TOP);
        assertEquals(plain.pending(), dotted.pending());
        fixture.service.decide(ALICE, fixture.session, plain.pending().requestId(), ALLOW);
        assertEquals(BrowserDomainPolicy.Outcome.ALLOW, fixture.service.request(ALICE, fixture.session, "https://login.example.", TOP).outcome());
    }

    private static final class Fixture {
        private final MutableClock clock = new MutableClock();
        private final Authority permissions = new Authority();
        private final BrowserDomainPolicyStore store = new BrowserDomainPolicyStore(BrowserDomainPolicyStoreTest.database());
        private BrowserDomainPolicy.Capability capability = VERIFIED;
        private final BrowserDomainPolicyService service = new BrowserDomainPolicyService(store, permissions,
                (owner, session, origin) -> capability, clock);
        private final BrowserDomainPolicy.Session session = grant(ALICE, "context-alice");

        private Fixture() throws Exception { }

        private BrowserDomainPolicy.Session grant(Owner owner, String context) {
            var value = new BrowserDomainPolicy.Session(UUID.randomUUID().toString(), "root", context,
                    MAIN_COLLECTOR_NODE, clock.now + 600000);
            permissions.owners.put(value, owner);
            return value;
        }
    }

    private static final class Authority implements BrowserDomainPolicyService.Permissions {
        private final Map<BrowserDomainPolicy.Session, Owner> owners = new HashMap<>();
        private boolean workbenchAllowed = true;

        @Override public void requireSession(Owner owner, BrowserDomainPolicy.Session session) {
            if (!workbenchAllowed || !owner.equals(owners.get(session))) throw failure("BROWSER_DOMAIN_FORBIDDEN");
        }

        @Override public void requireWorkbenchAccess(Owner owner, String collector) {
            if (!workbenchAllowed) throw failure("BROWSER_DOMAIN_WORKBENCH_REQUIRED");
        }
    }

    private static final class MutableClock extends Clock {
        private long now = System.currentTimeMillis();

        @Override public ZoneId getZone() { return ZoneOffset.UTC; }

        @Override public Clock withZone(ZoneId zone) { return this; }

        @Override public Instant instant() { return Instant.ofEpochMilli(now); }
    }
}
