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

import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;
import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply;
import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows.WorkspaceException;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;

/** Actual Collector private-pipe transport; all legacy and unacknowledged scopes remain UNVERIFIED. */
public final class BrowserDomainRuntimeTransport implements BrowserDomainTransport {
    private final Map<String, Entry> entries = new ConcurrentHashMap<>();

    @Override public void register(BrowserDomainChannel handle, BrowserDomainPolicy.Snapshot candidate) {
        if (!handle.namespace()) return;
        var session = handle.capturedSession();
        entries.put(session.contextId(), new Entry(handle, candidate));
        // Registration can run under a workspace writer fence. Never acquire another workspace's native lock here.
        entries.entrySet().removeIf(value -> value.getValue().handle.capturedSession().expiresAt() <= System.currentTimeMillis());
        if (entries.size() > 4096) {
            entries.remove(session.contextId());
            handle.failClosed();
            throw BrowserDomainPolicy.failure("BROWSER_TARGET_LIMIT");
        }
    }

    @Override public List<BrowserDomainChannel> active(Owner writer, String collector) {
        prune();
        return entries.values().stream().filter(entry -> writer.workspace().equals(entry.handle.capturedOwner().workspace())
                && collector.equals(entry.handle.capturedSession().collector())).map(entry -> entry.handle).toList();
    }

    @Override public BrowserDomainPolicy.Capability capability(Owner owner, BrowserDomainPolicy.Session session) {
        Entry entry = entries.get(session.contextId());
        if (entry == null || !owner.equals(entry.handle.capturedOwner()) || !session.equals(entry.handle.capturedSession())) {
            return BrowserDomainPolicy.Capability.UNVERIFIED;
        }
        try { entry.handle.checkNative(); }
        catch (RuntimeException retired) { return BrowserDomainPolicy.Capability.UNVERIFIED; }
        return entry.verified ? BrowserDomainPolicy.Capability.VERIFIED : BrowserDomainPolicy.Capability.UNVERIFIED;
    }

    /** This path never takes an Entry lock: policy callbacks cannot invert native-entry and domain-state locks. */
    @Override public BrowserDomainPolicy.Capability inspect(Owner owner, BrowserDomainPolicy.Session session, String origin) {
        return capability(owner, session);
    }

    @Override public List<NavigationIntent> navigationIntents(BrowserDomainChannel handle) {
        if (!handle.namespace()) return List.of();
        var reply = observeTargets(handle);
        if (BrowserTargetPolicy.PROTOCOL.equals(reply.capability().mode())) throw BrowserDomainPolicy.failure("BROWSER_TARGET_MANAGED_SCOPE_REQUIRED");
        return reply.intents().stream().map(intent -> new NavigationIntent(intent.intentId(), BrowserDomainOrigin.canonical(intent.origin()),
                intent.navigation() == null ? BrowserDomainPolicy.Navigation.RESOURCE : BrowserDomainPolicy.Navigation.valueOf(intent.navigation()),
                intent.expiresAt())).toList();
    }

    @Override public BrowserDomainReply observeTargets(BrowserDomainChannel handle) {
        if (!handle.namespace()) throw BrowserDomainPolicy.failure("BROWSER_DOMAIN_EGRESS_UNVERIFIED");
        Entry entry = entry(handle);
        synchronized (entry) {
            try {
                var reply = handle.observe();
                verify(reply, entry);
                var intents = reply.intents().stream().map(intent -> new NavigationIntent(intent.intentId(),
                        BrowserDomainOrigin.canonical(intent.origin()), intent.navigation() == null ? BrowserDomainPolicy.Navigation.RESOURCE
                                : BrowserDomainPolicy.Navigation.valueOf(intent.navigation()), intent.expiresAt())).toList();
                entry.intents = intents.stream().collect(java.util.stream.Collectors.toUnmodifiableMap(NavigationIntent::intentId, value -> value));
                return reply;
            } catch (WorkspaceException retired) {
                throw retired;
            } catch (RuntimeException unconfirmed) {
                handle.failClosed();
                throw closedFailure(unconfirmed);
            }
        }
    }

    @Override public Applied apply(BrowserDomainChannel handle, Supplier<BrowserDomainPolicy.Snapshot> supplier, String intentId) {
        return apply(handle, supplier, intentId, intentId == null ? null : "ALLOW");
    }

    @Override public Applied apply(BrowserDomainChannel handle, Supplier<BrowserDomainPolicy.Snapshot> supplier, String intentId, String intentDecision) {
        Entry entry = entry(handle);
        synchronized (entry) {
            // A fresh authoritative snapshot is obtained after prior native mutations, not from HTTP or a transport cache.
            var snapshot = supplier.get();
            handle.check();
            if (!entry.verified) throw BrowserDomainPolicy.failure("BROWSER_DOMAIN_EGRESS_UNVERIFIED");
            if (intentId == null && snapshot.equals(entry.snapshot)) return new Applied("APPLIED", snapshot);
            try {
                var observed = intentId == null ? null : entry.intents.get(intentId);
                if (intentId != null && observed == null) return new Applied("STALE_INTENT", snapshot);
                String continuation = snapshot.targetPolicy() != null ? intentId
                        : observed != null && snapshot.allowlist().contains(observed.origin()) ? intentId : null;
                var reply = handle.apply(snapshot, continuation, false, continuation == null ? null : intentDecision);
                verify(reply, entry);
                if ("STALE_INTENT".equals(reply.status())) return new Applied("STALE_INTENT", snapshot);
                if (!"APPLIED".equals(reply.status()) && !"SYNCED".equals(reply.status())) throw BrowserDomainPolicy.failure("BROWSER_DOMAIN_APPLY_UNCONFIRMED");
                entry.snapshot = snapshot;
                if (intentId != null) entry.intents = entry.intents.entrySet().stream().filter(value -> !intentId.equals(value.getKey()))
                        .collect(java.util.stream.Collectors.toUnmodifiableMap(Map.Entry::getKey, Map.Entry::getValue));
                return new Applied(reply.status(), snapshot);
            } catch (RuntimeException unconfirmed) {
                handle.failClosed();
                throw closedFailure(unconfirmed);
            }
        }
    }

    @Override public String restrict(BrowserDomainChannel captured, Supplier<BrowserDomainPolicy.Snapshot> supplier) {
        Entry entry = entries.get(captured.capturedSession().contextId());
        if (entry == null) return "RETIRED";
        synchronized (entry) {
            try {
                captured.checkNative();
                var current = supplier.get();
                // This internal operation can only remove previous permissions; it never acts as the other owner's session.
                var previous = entry.snapshot == null ? List.<String>of() : entry.snapshot.allowlist();
                var intersection = previous.stream().filter(current.allowlist()::contains).toList();
                var target = restrictTargets(entry.snapshot == null ? null : entry.snapshot.targetPolicy(), current.targetPolicy());
                var previousDocuments = entry.snapshot == null ? List.<BrowserTargetPolicy.Grant>of() : entry.snapshot.documentGrants();
                var documents = current.documentGrants().stream().filter(previousDocuments::contains).toList();
                var denials = new java.util.LinkedHashSet<>(current.denials());
                if (entry.snapshot != null) denials.addAll(entry.snapshot.denials());
                if (denials.size() > BrowserTargetPolicy.DENIAL_LIMIT) throw BrowserDomainPolicy.failure("BROWSER_TARGET_LIMIT");
                var restricted = new BrowserDomainPolicy.Snapshot(current.epoch(), intersection, target, documents, List.copyOf(denials));
                if (restricted.equals(entry.snapshot)) return "APPLIED";
                var receipt = captured.apply(restricted, null, true);
                verify(receipt, entry);
                if (!"APPLIED".equals(receipt.status())) throw BrowserDomainPolicy.failure("BROWSER_DOMAIN_APPLY_UNCONFIRMED");
                entry.snapshot = restricted;
                return "APPLIED";
            } catch (RuntimeException unconfirmed) {
                return captured.failClosed() ? "CLOSED" : "UNCONFIRMED";
            }
        }
    }

    private static BrowserTargetPolicy restrictTargets(BrowserTargetPolicy previous, BrowserTargetPolicy current) {
        if (current == null) return null;
        var grants = new java.util.ArrayList<BrowserTargetPolicy.Grant>();
        if (previous != null) {
            for (var candidate : current.grants()) {
                var prior = previous.grants().stream().filter(value -> value.origin().equals(candidate.origin())).findFirst().orElse(null);
                if (prior == null || prior.privateNetwork() != candidate.privateNetwork()) continue;
                var addresses = candidate.addresses().stream().filter(prior.addresses()::contains).toList();
                if (!addresses.isEmpty()) grants.add(new BrowserTargetPolicy.Grant(candidate.origin(), addresses,
                        prior.privateNetwork() && candidate.privateNetwork()));
            }
        }
        return new BrowserTargetPolicy(BrowserTargetPolicy.PROTOCOL, current.binding(), grants, current.realmFingerprint());
    }

    private Entry entry(BrowserDomainChannel handle) {
        return entries.computeIfAbsent(handle.capturedSession().contextId(), ignored -> new Entry(handle, null));
    }

    private static void verify(BrowserDomainReply reply, Entry entry) {
        if (!"VERIFIED".equals(reply.capability().status())) throw BrowserDomainPolicy.failure("BROWSER_DOMAIN_EGRESS_UNVERIFIED");
        entry.verified = true;
    }

    private static RuntimeException closedFailure(RuntimeException failure) {
        return BrowserDomainPolicy.failure(failure.getMessage() != null && java.util.Set.of("BROWSER_TARGET_AUTHORIZATION_REQUIRED", "BROWSER_TARGET_HARD_DENY", "BROWSER_TARGET_DNS_UNRESOLVED",
                "BROWSER_TARGET_LIMIT", "BROWSER_TARGET_WEBSOCKET_UNSUPPORTED", "BROWSER_TARGET_POLICY_CONFLICT", "BROWSER_TARGET_REALM_CHANGED").contains(failure.getMessage())
                ? failure.getMessage() : "BROWSER_DOMAIN_APPLY_UNCONFIRMED");
    }

    private void prune() {
        entries.entrySet().removeIf(item -> {
            try {
                item.getValue().handle.checkNative();
                return false;
            }
            catch (RuntimeException retired) { return true; }
        });
    }

    private static final class Entry {
        private final BrowserDomainChannel handle;
        private BrowserDomainPolicy.Snapshot snapshot;
        private volatile boolean verified;
        private Map<String, NavigationIntent> intents = Map.of();

        private Entry(BrowserDomainChannel handle, BrowserDomainPolicy.Snapshot snapshot) {
            this.handle = handle;
            this.snapshot = snapshot;
        }
    }
}
