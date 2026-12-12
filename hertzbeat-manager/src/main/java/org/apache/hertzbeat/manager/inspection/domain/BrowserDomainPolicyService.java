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
import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Decision.ALLOW;
import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Decision.DENY;
import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.failure;

import java.time.Clock;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.UUID;
import java.util.function.Supplier;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;

/**
 * Policy core with explicit authority and transport ports; management wiring does not provide networking capability.
 * This policy approves document navigation and navigation redirects, never individual images or XHR requests.
 * A verified transport must independently enforce the collector's fixed IP/DNS/network restrictions for all traffic
 * and acknowledge the current document-navigation policy. UI approval or a route interceptor alone is insufficient.
 */
public final class BrowserDomainPolicyService {
    private static final int SESSION_LIMIT = 1024;
    private static final int PENDING_LIMIT = 32;
    private static final long PENDING_MILLIS = 120000;
    private final BrowserDomainPolicyStore store;
    private final Permissions permissions;
    private final Egress egress;
    private final Clock clock;
    private final Map<Key, State> sessions = new HashMap<>();

    /** Implementations must check current credentials, actor/workspace ownership and explicit collector access, not inventory presence. */
    public interface Permissions {
        /** Validates the exact active run/scope/context and its original deadline; ownership transfer must change context identity. */
        void requireSession(Owner owner, BrowserDomainPolicy.Session session);

        /** Requires the existing workbench admission plus permission on this workspace and collector. */
        void requireWorkbenchAccess(Owner owner, String collector);
    }

    /** Network enforcement capability, supplied by the collector transport rather than request data. */
    public interface Egress {
        /** Requires fixed network enforcement for all traffic and an acknowledged document-navigation policy. */
        BrowserDomainPolicy.Capability inspect(Owner owner, BrowserDomainPolicy.Session session, String origin);
    }

    public BrowserDomainPolicyService(BrowserDomainPolicyStore store, Permissions permissions, Egress egress, Clock clock) {
        this.store = Objects.requireNonNull(store);
        this.permissions = Objects.requireNonNull(permissions);
        this.egress = Objects.requireNonNull(egress);
        this.clock = Objects.requireNonNull(clock);
    }

    public BrowserDomainPolicyService(BrowserDomainPolicyStore store, Permissions permissions) {
        this(store, permissions, (owner, session, origin) -> BrowserDomainPolicy.Capability.UNVERIFIED, Clock.systemUTC());
    }

    boolean intentExpired(long expiresAt) {
        return expiresAt <= clock.millis();
    }

    public BrowserDomainPolicy.Result request(Owner owner, BrowserDomainPolicy.Session session,
                                             String origin, BrowserDomainPolicy.Navigation navigation) {
        return request(owner, session, origin, navigation, Long.MAX_VALUE);
    }

    /** A private collector intent supplies its first-observed expiry; repeated polling never renews it. */
    public BrowserDomainPolicy.Result request(Owner owner, BrowserDomainPolicy.Session session,
            String origin, BrowserDomainPolicy.Navigation navigation, long intentExpiresAt) {
        String canonical = BrowserDomainOrigin.canonical(origin);
        if (navigation == null) throw failure("BROWSER_DOMAIN_PENDING_INVALID");
        if (intentExpired(intentExpiresAt)) throw failure("BROWSER_DOMAIN_INTENT_EXPIRED");
        State state = state(owner, session);
        synchronized (state) {
            check(owner, session, state);
            return evaluate(owner, session, state, canonical, navigation, true, intentExpiresAt);
        }
    }

    /** Trusted Direct creation only: the explicitly entered initial target is an implicit session navigation choice. */
    public BrowserDomainPolicy.Snapshot prepareOwned(Owner owner, BrowserDomainPolicy.Session session, String initialOrigin) {
        workbench(owner, session.collector());
        binding(owner, session);
        if (session.expiresAt() <= clock.millis()) throw failure("BROWSER_DOMAIN_SESSION_EXPIRED");
        String origin = BrowserDomainOrigin.canonical(initialOrigin);
        State state = acquire(owner, session);
        synchronized (state) {
            if (state.revoked) throw failure("BROWSER_DOMAIN_SESSION_REVOKED");
            if (state.initialOrigin != null && !state.initialOrigin.equals(origin)) throw failure("BROWSER_DOMAIN_BINDING_INVALID");
            state.initialOrigin = origin;
            var snapshot = snapshot(owner, session, state);
            permissions.requireWorkbenchAccess(owner, session.collector());
            if (state.revoked || session.expiresAt() <= clock.millis()) throw failure("BROWSER_DOMAIN_SESSION_EXPIRED");
            return snapshot;
        }
    }

    /** Adopt a new writer context only after its old native policy was revoked by the controlled release. */
    public BrowserDomainPolicy.Snapshot adopt(Owner owner, BrowserDomainPolicy.Session session, String initialOrigin) {
        State state = state(owner, session);
        synchronized (state) {
            check(owner, session, state);
            String origin = BrowserDomainOrigin.canonical(initialOrigin);
            if (state.initialOrigin != null && !state.initialOrigin.equals(origin)) throw failure("BROWSER_DOMAIN_BINDING_INVALID");
            state.initialOrigin = origin;
            return snapshot(owner, session, state);
        }
    }

    public BrowserDomainPolicy.Snapshot snapshot(Owner owner, BrowserDomainPolicy.Session session) {
        State state = state(owner, session);
        synchronized (state) {
            check(owner, session, state);
            var snapshot = snapshot(owner, session, state);
            check(owner, session, state);
            return snapshot;
        }
    }

    /** Authorize on the request thread, then read fresh deny-only state under the native transport fence. */
    public Supplier<BrowserDomainPolicy.Snapshot> revocationSnapshots(Owner writer, Owner capturedOwner, BrowserDomainPolicy.Session session) {
        workbench(writer, session.collector());
        if (!writer.workspace().equals(capturedOwner.workspace())) throw failure("BROWSER_DOMAIN_FORBIDDEN");
        return () -> {
            State state = existing(capturedOwner, session);
            if (state == null) throw failure("BROWSER_DOMAIN_SESSION_REVOKED");
            synchronized (state) {
                if (state.revoked || state.expiresAt <= clock.millis()) {
                    var rules = store.read(new BrowserDomainPolicy.Partition(capturedOwner.workspace(), session.collector()));
                    return new BrowserDomainPolicy.Snapshot(new BrowserDomainPolicy.Epoch(state.id, rules.revision(), state.revision), List.of());
                }
                return snapshot(capturedOwner, session, state);
            }
        };
    }

    /** Deny-only cleanup for a confirmed no-policy-change receipt, including when request credentials were revoked meanwhile. */
    public void discardUnapplied(Owner owner, BrowserDomainPolicy.Session session, String origin, BrowserDomainPolicy.Epoch expected) {
        State state = existing(owner, session);
        if (state == null || expected == null) return;
        synchronized (state) {
            if (state.id.equals(expected.bindingId()) && state.revision == expected.session()
                    && state.choices.remove(BrowserDomainOrigin.canonical(origin)) != null) state.revision++;
        }
    }

    public void retainPending(Owner owner, BrowserDomainPolicy.Session session, java.util.Set<String> activeRequests) {
        State state = state(owner, session);
        synchronized (state) {
            check(owner, session, state);
            state.pending.keySet().removeIf(id -> !activeRequests.contains(id));
        }
    }

    public List<BrowserDomainPolicy.Pending> pending(Owner owner, BrowserDomainPolicy.Session session) {
        return pendingState(owner, session).pending();
    }

    public BrowserDomainPolicy.PendingState pendingState(Owner owner, BrowserDomainPolicy.Session session) {
        State state = state(owner, session);
        synchronized (state) {
            check(owner, session, state);
            var rules = store.read(new BrowserDomainPolicy.Partition(owner.workspace(), session.collector()));
            check(owner, session, state);
            state.pending.values().removeIf(value -> rules.origins().containsKey(value.origin()));
            return new BrowserDomainPolicy.PendingState(rules.revision(), List.copyOf(state.pending.values()));
        }
    }

    public BrowserDomainPolicy.Result decide(Owner owner, BrowserDomainPolicy.Session session,
                                            String requestId, BrowserDomainPolicy.Decision decision) {
        State state = state(owner, session);
        synchronized (state) {
            check(owner, session, state);
            if (requestId == null || !requestId.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}") || decision == null) {
                throw failure("BROWSER_DOMAIN_PENDING_INVALID");
            }
            var rules = store.read(new BrowserDomainPolicy.Partition(owner.workspace(), session.collector()));
            check(owner, session, state);
            state.pending.values().removeIf(value -> rules.origins().containsKey(value.origin()));
            var pending = state.pending.get(requestId);
            if (pending == null) throw failure("BROWSER_DOMAIN_PENDING_INVALID");
            if (!state.choices.containsKey(pending.origin()) && state.choices.size() >= BrowserDomainPolicyStore.RULE_LIMIT) {
                throw failure("BROWSER_DOMAIN_POLICY_LIMIT");
            }
            state.pending.remove(requestId);
            state.choices.put(pending.origin(), decision);
            state.revision++;
            return evaluate(owner, session, state, pending.origin(), pending.navigation(), false, Long.MAX_VALUE);
        }
    }

    public BrowserDomainPolicy.Rules rules(Owner owner, String collector) {
        return store.read(workbench(owner, collector));
    }

    public BrowserDomainPolicy.Rules putRule(Owner owner, String collector, long expectedRevision,
                                           String origin, BrowserDomainPolicy.Decision decision) {
        var partition = workbench(owner, collector);
        String canonical = BrowserDomainOrigin.canonical(origin);
        if (decision == null) throw failure("BROWSER_DOMAIN_POLICY_INVALID");
        var current = store.read(partition);
        if (current.revision() != expectedRevision) throw failure("BROWSER_DOMAIN_POLICY_CONFLICT");
        var origins = new TreeMap<>(current.origins());
        origins.put(canonical, decision);
        return store.replace(partition, expectedRevision, origins, owner.principal(), clock.millis());
    }

    public BrowserDomainPolicy.Rules removeRule(Owner owner, String collector, long expectedRevision, String origin) {
        var partition = workbench(owner, collector);
        String canonical = BrowserDomainOrigin.canonical(origin);
        var current = store.read(partition);
        if (current.revision() != expectedRevision) throw failure("BROWSER_DOMAIN_POLICY_CONFLICT");
        var origins = new TreeMap<>(current.origins());
        origins.remove(canonical);
        return store.replace(partition, expectedRevision, origins, owner.principal(), clock.millis());
    }

    /** Freshness check for document navigation; it is neither a resource-network permit nor a bearer grant. */
    public boolean revalidate(Owner owner, BrowserDomainPolicy.Session session, String origin, BrowserDomainPolicy.Epoch epoch) {
        if (epoch == null) return false;
        try {
            String canonical = BrowserDomainOrigin.canonical(origin);
            State state = state(owner, session);
            synchronized (state) {
                check(owner, session, state);
                var result = evaluate(owner, session, state, canonical, BrowserDomainPolicy.Navigation.TOP, false, Long.MAX_VALUE);
                return result.outcome() == BrowserDomainPolicy.Outcome.ALLOW && epoch.equals(result.epoch());
            }
        } catch (BrowserDomainPolicy.PolicyException | IllegalArgumentException exception) {
            return false;
        }
    }

    /** Trusted lifecycle notification; a tombstone also fences an already-authorized request that has not registered yet. */
    public void revokeSession(Owner owner, BrowserDomainPolicy.Session session) {
        binding(owner, session);
        if (session.expiresAt() <= clock.millis()) return;
        State state = acquire(owner, session);
        synchronized (state) {
            state.revoked = true;
            state.revision++;
            state.pending.clear();
            state.choices.clear();
        }
    }

    private BrowserDomainPolicy.Result evaluate(Owner owner, BrowserDomainPolicy.Session session, State state,
            String origin, BrowserDomainPolicy.Navigation navigation, boolean enqueue, long intentExpiresAt) {
        var capability = egress.inspect(owner, session, origin);
        var rules = store.read(new BrowserDomainPolicy.Partition(owner.workspace(), session.collector()));
        check(owner, session, state);
        var epoch = new BrowserDomainPolicy.Epoch(state.id, rules.revision(), state.revision);
        if (capability == BrowserDomainPolicy.Capability.HARD_DENY) return denied("BROWSER_DOMAIN_NETWORK_DENY", epoch);
        if (capability != BrowserDomainPolicy.Capability.VERIFIED) return denied("BROWSER_DOMAIN_EGRESS_UNVERIFIED", epoch);
        if (rules.origins().get(origin) == DENY) return denied("BROWSER_DOMAIN_PERMANENT_DENY", epoch);
        if (state.choices.get(origin) == DENY) return denied("BROWSER_DOMAIN_SESSION_DENY", epoch);
        if (state.choices.get(origin) == ALLOW) return new BrowserDomainPolicy.Result(BrowserDomainPolicy.Outcome.ALLOW,
                "BROWSER_DOMAIN_SESSION_ALLOW", epoch, null);
        if (origin.equals(state.initialOrigin)) return new BrowserDomainPolicy.Result(BrowserDomainPolicy.Outcome.ALLOW,
                "BROWSER_DOMAIN_INITIAL_TARGET_ALLOW", epoch, null);
        if (rules.origins().get(origin) == ALLOW) return new BrowserDomainPolicy.Result(BrowserDomainPolicy.Outcome.ALLOW,
                "BROWSER_DOMAIN_PERMANENT_ALLOW", epoch, null);
        if (!enqueue) return denied("BROWSER_DOMAIN_APPROVAL_REQUIRED", epoch);
        var pending = state.pending.values().stream().filter(value -> value.origin().equals(origin)).findFirst().orElse(null);
        if (pending == null) {
            if (state.pending.size() >= PENDING_LIMIT) throw failure("BROWSER_DOMAIN_PENDING_LIMIT");
            pending = new BrowserDomainPolicy.Pending(UUID.randomUUID().toString(), origin, navigation,
                    Math.min(intentExpiresAt, Math.min(session.expiresAt(), clock.millis() + PENDING_MILLIS)));
            state.pending.put(pending.requestId(), pending);
        } else if (intentExpiresAt < pending.expiresAt()) {
            pending = new BrowserDomainPolicy.Pending(pending.requestId(), pending.origin(), pending.navigation(), intentExpiresAt);
            state.pending.put(pending.requestId(), pending);
        }
        return new BrowserDomainPolicy.Result(BrowserDomainPolicy.Outcome.PENDING, "BROWSER_DOMAIN_APPROVAL_REQUIRED", epoch, pending);
    }

    private static BrowserDomainPolicy.Result denied(String code, BrowserDomainPolicy.Epoch epoch) {
        return new BrowserDomainPolicy.Result(BrowserDomainPolicy.Outcome.DENY, code, epoch, null);
    }

    private BrowserDomainPolicy.Snapshot snapshot(Owner owner, BrowserDomainPolicy.Session session, State state) {
        var rules = store.read(new BrowserDomainPolicy.Partition(owner.workspace(), session.collector()));
        var allowed = new java.util.TreeSet<String>();
        if (state.initialOrigin != null) allowed.add(state.initialOrigin);
        rules.origins().forEach((origin, decision) -> { if (decision == ALLOW) allowed.add(origin); });
        state.choices.forEach((origin, decision) -> { if (decision == ALLOW) allowed.add(origin); });
        allowed.removeIf(origin -> rules.origins().get(origin) == DENY || state.choices.get(origin) == DENY);
        if (allowed.size() > BrowserDomainPolicyStore.RULE_LIMIT) throw failure("BROWSER_DOMAIN_POLICY_LIMIT");
        return new BrowserDomainPolicy.Snapshot(new BrowserDomainPolicy.Epoch(state.id, rules.revision(), state.revision), List.copyOf(allowed));
    }

    private BrowserDomainPolicy.Partition workbench(Owner owner, String collector) {
        if (owner == null || !MAIN_COLLECTOR_NODE.equals(collector)) throw failure("BROWSER_DOMAIN_COLLECTOR_FORBIDDEN");
        permissions.requireWorkbenchAccess(owner, collector);
        return new BrowserDomainPolicy.Partition(owner.workspace(), collector);
    }

    private State state(Owner owner, BrowserDomainPolicy.Session session) {
        binding(owner, session);
        permissions.requireSession(owner, session);
        if (session.expiresAt() <= clock.millis()) throw failure("BROWSER_DOMAIN_SESSION_EXPIRED");
        return acquire(owner, session);
    }

    private State acquire(Owner owner, BrowserDomainPolicy.Session session) {
        var key = new Key(owner, session.runId(), session.scope(), session.contextId(), session.collector());
        synchronized (sessions) {
            sessions.values().removeIf(value -> value.expiresAt <= clock.millis());
            var current = sessions.get(key);
            if (current == null) {
                if (sessions.size() >= SESSION_LIMIT) throw failure("BROWSER_DOMAIN_SESSION_LIMIT");
                current = new State(session.expiresAt());
                sessions.put(key, current);
            }
            if (current.expiresAt != session.expiresAt()) throw failure("BROWSER_DOMAIN_BINDING_INVALID");
            return current;
        }
    }

    private State existing(Owner owner, BrowserDomainPolicy.Session session) {
        var key = new Key(owner, session.runId(), session.scope(), session.contextId(), session.collector());
        synchronized (sessions) { return sessions.get(key); }
    }

    private void check(Owner owner, BrowserDomainPolicy.Session session, State state) {
        permissions.requireSession(owner, session);
        if (state.revoked) throw failure("BROWSER_DOMAIN_SESSION_REVOKED");
        if (state.expiresAt <= clock.millis()) throw failure("BROWSER_DOMAIN_SESSION_EXPIRED");
        state.pending.values().removeIf(value -> value.expiresAt() <= clock.millis());
    }

    private static void binding(Owner owner, BrowserDomainPolicy.Session session) {
        if (owner == null || session == null) throw failure("BROWSER_DOMAIN_BINDING_INVALID");
        if (!MAIN_COLLECTOR_NODE.equals(session.collector())) throw failure("BROWSER_DOMAIN_COLLECTOR_FORBIDDEN");
    }

    private record Key(Owner owner, String runId, String scope, String contextId, String collector) {
        @Override public String toString() { return "DomainBinding[redacted]"; }
    }

    private static final class State {
        private final String id = UUID.randomUUID().toString();
        private final long expiresAt;
        private final Map<String, BrowserDomainPolicy.Pending> pending = new LinkedHashMap<>();
        private final Map<String, BrowserDomainPolicy.Decision> choices = new HashMap<>();
        private long revision;
        private boolean revoked;
        private String initialOrigin;

        private State(long expiresAt) { this.expiresAt = expiresAt; }
    }
}
