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

import java.util.function.BiFunction;
import java.util.Map;
import java.util.HashMap;
import java.util.concurrent.ConcurrentHashMap;
import org.apache.hertzbeat.manager.controller.BrowserDomainPolicyHttp;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingRuntime;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Connects public document writers to private runtime policy bindings without exposing executor identities. */
@Service
public class BrowserDomainApprovals {
    private final InspectionRecordingRuntime runtime;
    private final BrowserDomainHttpAccess access;
    private final BrowserDomainPolicyService policy;
    private final BrowserDomainTransport transport;
    private BrowserTargetScopeService targets;
    private org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows flows;
    private BrowserRunAuthorization runs;
    private org.apache.hertzbeat.manager.credential.BrowserSessionOperators operators;

    @org.springframework.beans.factory.annotation.Autowired
    public void setOperators(org.apache.hertzbeat.manager.credential.BrowserSessionOperators operators) { this.operators = operators; }

    private final Map<String, Map<String, BrowserDomainTransport.NavigationIntent>> pendingIntents = new ConcurrentHashMap<>();

    public BrowserDomainApprovals(InspectionRecordingRuntime runtime, BrowserDomainHttpAccess access,
            BrowserDomainPolicyService policy, BrowserDomainTransport transport) {
        this.runtime = runtime;
        this.access = access;
        this.policy = policy;
        this.transport = transport;
    }

    @org.springframework.beans.factory.annotation.Autowired
    public void setTargets(BrowserTargetScopeService targets) { this.targets = targets; }

    @org.springframework.beans.factory.annotation.Autowired
    public void setRuns(org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows flows, BrowserRunAuthorization runs) {
        this.flows = flows;
        this.runs = runs;
    }

    public BrowserDomainPolicyHttp.PendingView runPending(String run, String scope) {
        Owner owner = access.owner();
        runs.requireOwner(owner, run);
        var handle = flows.runDomain(run, scope, owner);
        return access.within(handle, () -> {
            observeTargets(handle);
            return targetPending(owner, handle.capturedSession());
        });
    }

    public BrowserDomainPolicyHttp.DecisionView runDecision(String run, String scope, String requestId, BrowserDomainPolicyHttp.DecisionInput input) {
        Owner owner = access.owner();
        runs.requireOwner(owner, run);
        var handle = flows.runDomain(run, scope, owner);
        return access.within(handle, () -> {
            observeTargets(handle);
            return targetDecision(handle, input, requestId);
        });
    }

    public BrowserDomainPolicyHttp.PendingView operatorPending(String id) {
        Owner owner = access.owner();
        var handle = operators.domain(owner, id);
        return access.within(handle, () -> {
            observeTargets(handle);
            return targetPending(owner, handle.capturedSession());
        });
    }

    public BrowserDomainPolicyHttp.DecisionView operatorDecision(String id, String requestId, BrowserDomainPolicyHttp.DecisionInput input) {
        Owner owner = access.owner();
        var handle = operators.domain(owner, id);
        return access.within(handle, () -> {
            observeTargets(handle);
            return targetDecision(handle, input, requestId);
        });
    }

    public BrowserDomainPolicyHttp.PendingView pending(String recordingId, String documentClient) {
        return session(recordingId, documentClient, (owner, session) -> {
            if (targets != null && targets.contains(owner, session)) return targetPending(owner, session);
            var capability = capability(owner, session);
            var current = policy.pendingState(owner, session);
            String status = capability != BrowserDomainPolicy.Capability.VERIFIED ? "UNSUPPORTED"
                    : current.pending().isEmpty() ? "WAITING" : "READY";
            String code = capability == BrowserDomainPolicy.Capability.HARD_DENY ? "BROWSER_DOMAIN_NETWORK_DENY"
                    : capability != BrowserDomainPolicy.Capability.VERIFIED ? "BROWSER_DOMAIN_EGRESS_UNVERIFIED"
                    : current.pending().isEmpty() ? "BROWSER_DOMAIN_WAITING" : "BROWSER_DOMAIN_APPROVAL_REQUIRED";
            return new BrowserDomainPolicyHttp.PendingView(status, capability, code, session.expiresAt(), current.policyRevision(),
                    current.pending().stream().map(value -> new BrowserDomainPolicyHttp.RequestView(
                            value.requestId(), value.origin(), value.navigation(), value.expiresAt())).toList());
        });
    }

    public BrowserDomainPolicyHttp.DecisionView decide(String recordingId, String documentClient, String requestId,
            BrowserDomainPolicy.Decision decision) {
        return decide(recordingId, documentClient, requestId, new BrowserDomainPolicyHttp.DecisionInput(decision));
    }

    public BrowserDomainPolicyHttp.DecisionView decide(String recordingId, String documentClient, String requestId,
            BrowserDomainPolicyHttp.DecisionInput input) {
        return session(recordingId, documentClient, requestId, (owner, session) -> {
            if (targets != null && targets.contains(owner, session)) {
                return targetDecision(access.currentBinding(owner, session), input, requestId);
            }
            if (input.choice() == BrowserTargetScopeService.Choice.ALWAYS_ALLOW || input.choice() == BrowserTargetScopeService.Choice.DENY_ALWAYS) {
                throw BrowserDomainPolicy.failure("BROWSER_TARGET_MANAGED_SCOPE_REQUIRED");
            }
            var decision = input.choice() == BrowserTargetScopeService.Choice.SESSION_ALLOW
                    ? BrowserDomainPolicy.Decision.ALLOW : BrowserDomainPolicy.Decision.DENY;
            var capability = capability(owner, session);
            if (capability != BrowserDomainPolicy.Capability.VERIFIED) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, capability == BrowserDomainPolicy.Capability.HARD_DENY
                        ? "BROWSER_DOMAIN_NETWORK_DENY" : "BROWSER_DOMAIN_EGRESS_UNVERIFIED");
            }
            var handle = access.currentBinding(owner, session);
            var observed = pendingIntents.getOrDefault(session.contextId(), Map.of()).get(requestId);
            if (observed == null) throw BrowserDomainPolicy.failure("BROWSER_DOMAIN_INTENT_STALE");
            if (observed.expiresAt() <= System.currentTimeMillis()) throw BrowserDomainPolicy.failure("BROWSER_DOMAIN_INTENT_EXPIRED");
            var result = policy.decide(owner, session, requestId, decision);
            try {
                var receipt = transport.apply(handle, () -> policy.snapshot(owner, session),
                        result.outcome() == BrowserDomainPolicy.Outcome.ALLOW ? observed.intentId() : null);
                if ("STALE_INTENT".equals(receipt.status())) {
                    policy.discardUnapplied(owner, session, observed.origin(), result.epoch());
                    throw BrowserDomainPolicy.failure("BROWSER_DOMAIN_INTENT_STALE");
                }
                boolean allowed = receipt.snapshot().allowlist().contains(observed.origin());
                String code = !allowed && result.outcome() == BrowserDomainPolicy.Outcome.ALLOW ? "BROWSER_DOMAIN_PERMANENT_DENY"
                        : "SYNCED".equals(receipt.status()) ? "BROWSER_DOMAIN_POLICY_SYNCED" : result.code();
                return new BrowserDomainPolicyHttp.DecisionView(allowed ? BrowserDomainPolicy.Outcome.ALLOW : BrowserDomainPolicy.Outcome.DENY, code);
            } catch (RuntimeException unconfirmed) {
                policy.discardUnapplied(owner, session, observed.origin(), result.epoch());
                throw unconfirmed;
            }
        });
    }

    public BrowserDomainPolicy.Rules rules(String collector) { return policy.rules(access.owner(), collector); }

    /** Future-policy revocation is acknowledged by every live affected scope before the API reports success. */
    public void synchronizeTargets(Owner owner, String flow) {
        RuntimeException failure = null;
        for (var handle : transport.active(owner, org.apache.hertzbeat.common.constants.CommonConstants.MAIN_COLLECTOR_NODE)) {
            if (!owner.equals(handle.capturedOwner())) continue;
            try {
                var session = handle.capturedSession();
                if (targets == null || !targets.contains(owner, session)
                        || !targets.admission(owner, session).rootFlowId().equals(flow)) continue;
                if (!java.util.Set.of("APPLIED", "CLOSED", "RETIRED").contains(transport.restrict(handle, () -> targets.snapshot(owner, session)))) {
                    throw BrowserDomainPolicy.failure("BROWSER_TARGET_POLICY_SYNC_UNCONFIRMED");
                }
            } catch (RuntimeException unconfirmed) {
                try {
                    handle.failClosed();
                } catch (RuntimeException closeFailure) {
                    unconfirmed.addSuppressed(closeFailure);
                }
                if (failure == null) failure = BrowserDomainPolicy.failure("BROWSER_TARGET_POLICY_SYNC_UNCONFIRMED");
                failure.addSuppressed(unconfirmed);
            }
        }
        if (failure != null) throw failure;
    }

    public BrowserDomainPolicy.Rules put(String collector, BrowserDomainPolicyHttp.RuleWrite input) {
        Owner owner = access.owner();
        var saved = policy.putRule(owner, collector, input.expectedRevision(), input.origin(), input.decision());
        synchronizeRestrictions(owner, collector);
        return saved;
    }

    public BrowserDomainPolicy.Rules remove(String collector, BrowserDomainPolicyHttp.RuleDelete input) {
        Owner owner = access.owner();
        var saved = policy.removeRule(owner, collector, input.expectedRevision(), input.origin());
        synchronizeRestrictions(owner, collector);
        return saved;
    }

    private <T> T session(String id, String client, BiFunction<Owner, BrowserDomainPolicy.Session, T> action) {
        return session(id, client, null, action);
    }

    private <T> T session(String id, String client, String deciding, BiFunction<Owner, BrowserDomainPolicy.Session, T> action) {
        Owner owner = access.owner();
        if (client == null || !client.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "BROWSER_DOMAIN_CLIENT_INVALID");
        }
        return runtime.withDomainSession(owner, id, client, handle -> access.within(handle, () -> {
            handle.check();
            var session = handle.session();
            if (targets != null && targets.contains(owner, session)) {
                observeTargets(handle);
                return action.apply(owner, session);
            }
            var priorDecision = deciding == null ? null : pendingIntents.getOrDefault(session.contextId(), Map.of()).get(deciding);
            if (priorDecision != null && priorDecision.expiresAt() <= System.currentTimeMillis()) {
                throw BrowserDomainPolicy.failure("BROWSER_DOMAIN_INTENT_EXPIRED");
            }
            long now = System.currentTimeMillis();
            pendingIntents.values().removeIf(values -> values.values().stream().allMatch(intent -> intent.expiresAt() <= now));
            if (handle.namespace()) policy.adopt(owner, session, handle.initialOrigin());
            // This is a retained private collector snapshot; neither origins nor intent identities come from HTTP.
            var intents = transport.navigationIntents(handle);
            if (intents == null || intents.size() > 32) throw new IllegalStateException("BROWSER_DOMAIN_TRANSPORT_INVALID");
            if (capability(owner, session) == BrowserDomainPolicy.Capability.VERIFIED) {
                transport.apply(handle, () -> policy.snapshot(owner, session), null);
                var previous = pendingIntents.getOrDefault(session.contextId(), Map.of());
                var next = new HashMap<String, BrowserDomainTransport.NavigationIntent>();
                var activeIds = intents.stream().map(BrowserDomainTransport.NavigationIntent::intentId).collect(java.util.stream.Collectors.toSet());
                for (var intent : intents) {
                    if (intent.expiresAt() <= System.currentTimeMillis()) continue;
                    String origin = BrowserDomainOrigin.canonical(intent.origin());
                    BrowserDomainPolicy.Result result;
                    try { result = policy.request(owner, session, origin, intent.kind(), intent.expiresAt()); }
                    catch (BrowserDomainPolicy.PolicyException expired) {
                        if ("BROWSER_DOMAIN_INTENT_EXPIRED".equals(expired.getMessage())) continue;
                        throw expired;
                    }
                    if (result.pending() != null) {
                        String publicId = result.pending().requestId();
                        var prior = previous.get(publicId);
                        next.putIfAbsent(publicId, prior != null && activeIds.contains(prior.intentId()) ? prior : intent);
                    } else if (result.outcome() == BrowserDomainPolicy.Outcome.ALLOW) {
                        transport.apply(handle, () -> policy.snapshot(owner, session), intent.intentId());
                    }
                }
                policy.retainPending(owner, session, next.keySet());
                if (next.isEmpty()) pendingIntents.remove(session.contextId());
                else pendingIntents.put(session.contextId(), Map.copyOf(next));
            }
            return action.apply(owner, session);
        }));
    }

    private BrowserDomainPolicyHttp.PendingView targetPending(Owner owner, BrowserDomainPolicy.Session session) {
        var current = targets.pending(owner, session);
        var admission = targets.admission(owner, session);
        var snapshot = targets.snapshot(owner, session);
        return new BrowserDomainPolicyHttp.PendingView(current.isEmpty() ? "WAITING" : "READY",
                targets.ready(owner, session) ? BrowserDomainPolicy.Capability.VERIFIED : BrowserDomainPolicy.Capability.UNVERIFIED,
                current.isEmpty() ? "BROWSER_DOMAIN_WAITING" : "BROWSER_TARGET_AUTHORIZATION_REQUIRED", session.expiresAt(),
                Long.toString(snapshot.epoch().permanent()), current.stream().map(request -> {
                    var observed = request.intent().target();
                    return new BrowserDomainPolicyHttp.RequestView(request.requestId(), request.targetId(), observed.origin(), observed.kind(),
                            observed.navigation(), observed.resourceType(), observed.addresses(), observed.port(), observed.addressSetFingerprint(),
                            admission.collectorZone(), request.intent().eligibility(), request.expiresAt(), request.canPersist());
                }).toList());
    }

    private void observeTargets(BrowserDomainChannel handle) {
        try {
            if (!targets.ready(handle.capturedOwner(), handle.capturedSession())) {
                var root = handle.rootAdmission();
                if (root == null) return;
                targets.acknowledge(handle.capturedOwner(), handle.capturedSession(), root, handle.capability());
            }
            var reply = transport.observeTargets(handle);
            if (!org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy.PROTOCOL.equals(reply.capability().mode())
                    || !"VERIFIED".equals(reply.capability().status())) throw BrowserDomainPolicy.failure("BROWSER_TARGET_EGRESS_UNVERIFIED");
            var owner = handle.capturedOwner();
            var session = handle.capturedSession();
            var automatic = targets.observe(owner, session, reply.intents(), reply.observations());
            transport.apply(handle, () -> targets.snapshot(owner, session), null, null);
            for (var decision : automatic) {
                transport.apply(handle, () -> targets.snapshot(owner, session), decision.intentId(), decision.intentDecision());
            }
        } catch (RuntimeException unconfirmed) {
            handle.failClosed();
            throw unconfirmed;
        }
    }

    private BrowserDomainPolicyHttp.DecisionView targetDecision(BrowserDomainChannel handle,
            BrowserDomainPolicyHttp.DecisionInput input, String requestId) {
        var owner = handle.capturedOwner();
        var session = handle.capturedSession();
        String revision = input.expectedPolicyRevision() == null ? Long.toString(targets.snapshot(owner, session).epoch().permanent())
                : input.expectedPolicyRevision();
        var candidate = targets.decide(owner, session, requestId, input.choice(), revision);
        try {
            var receipt = transport.apply(handle, () -> targets.snapshot(owner, session), candidate.intentId(), candidate.intentDecision());
            if ("STALE_INTENT".equals(receipt.status())) {
                throw BrowserDomainPolicy.failure("BROWSER_TARGET_INTENT_STALE");
            }
            var observed = candidate.request().intent().target();
            boolean denied = receipt.snapshot().denials().stream().anyMatch(value -> value.origin().equals(observed.origin()) && value.kind().equals(observed.kind()));
            var outcome = denied ? BrowserDomainPolicy.Outcome.DENY : candidate.outcome();
            return new BrowserDomainPolicyHttp.DecisionView(outcome, denied && candidate.outcome() == BrowserDomainPolicy.Outcome.ALLOW
                    ? "BROWSER_TARGET_PERSISTENT_DENY" : candidate.code(),
                    Long.toString(receipt.snapshot().epoch().permanent()), receipt.status());
        } catch (RuntimeException unconfirmed) {
            try { targets.discard(owner, session, candidate); }
            catch (RuntimeException cleanup) { unconfirmed.addSuppressed(cleanup); }
            if (!"BROWSER_TARGET_INTENT_STALE".equals(unconfirmed.getMessage())) handle.failClosed();
            throw unconfirmed;
        }
    }

    private void synchronizeRestrictions(Owner writer, String collector) {
        var calls = new java.util.ArrayList<java.util.concurrent.Callable<String>>();
        for (var handle : transport.active(writer, collector)) {
            var snapshots = targets != null && targets.contains(handle.capturedOwner(), handle.capturedSession())
                    ? (java.util.function.Supplier<BrowserDomainPolicy.Snapshot>) () -> targets.snapshot(handle.capturedOwner(), handle.capturedSession())
                    : policy.revocationSnapshots(writer, handle.capturedOwner(), handle.capturedSession());
            calls.add(() -> transport.restrict(handle, snapshots));
        }
        try (var pool = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
            for (var result : pool.invokeAll(calls)) {
                if ("UNCONFIRMED".equals(result.get())) throw new ResponseStatusException(
                        HttpStatus.SERVICE_UNAVAILABLE, "BROWSER_DOMAIN_POLICY_SYNC_PENDING");
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "BROWSER_DOMAIN_POLICY_SYNC_PENDING");
        } catch (java.util.concurrent.ExecutionException unconfirmed) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "BROWSER_DOMAIN_POLICY_SYNC_PENDING");
        }
    }

    private BrowserDomainPolicy.Capability capability(Owner owner, BrowserDomainPolicy.Session session) {
        var value = transport.capability(owner, session);
        return value == null ? BrowserDomainPolicy.Capability.UNVERIFIED : value;
    }
}
