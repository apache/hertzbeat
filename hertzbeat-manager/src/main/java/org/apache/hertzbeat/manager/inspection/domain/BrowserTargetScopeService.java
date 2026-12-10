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

import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.failure;

import java.time.Clock;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply;
import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;

/** Scoped authority retains purpose-specific pins and never promotes observations into permissions. */
public final class BrowserTargetScopeService {
    private static final int SESSION_LIMIT = 1024;
    private static final int PENDING_LIMIT = 32;
    private final BrowserTargetPolicyStore store;
    private final BrowserDomainPolicyStore legacy;
    private final Clock clock;
    private final Map<String, State> scopes = new HashMap<>();

    public BrowserTargetScopeService(BrowserTargetPolicyStore store, Clock clock) {
        this(store, null, clock);
    }

    public BrowserTargetScopeService(BrowserTargetPolicyStore store, BrowserDomainPolicyStore legacy, Clock clock) {
        this.store = Objects.requireNonNull(store);
        this.legacy = legacy;
        this.clock = Objects.requireNonNull(clock);
    }

    /** Admission is created by Manager entry points, separately from executable graph JSON. */
    @com.fasterxml.jackson.annotation.JsonIgnoreType
    public record Admission(Owner owner, String rootFlowId, String targetId, String collectorZone, String source,
                            String executionMode, boolean persistable, String realmFingerprint, List<BrowserTargetPolicyStore.Requirement> requirements) {
        public Admission(Owner owner, String rootFlowId, String targetId, String collectorZone, String source,
                String executionMode, boolean persistable, String realmFingerprint) {
            this(owner, rootFlowId, targetId, collectorZone, source, executionMode, persistable, realmFingerprint, List.of());
        }

        public Admission {
            if (owner == null || source == null || !Set.of("EXPLICIT_USER_START", "REVIEWED_FLOW").contains(source)
                    || executionMode == null || !Set.of("INTERACTIVE", "UNATTENDED").contains(executionMode)
                    || "REVIEWED_FLOW".equals(source) && (realmFingerprint == null || !persistable)) throw BrowserTargetPolicy.invalid();
            new BrowserTargetPolicy.Binding(owner.principal(), owner.workspace(), rootFlowId, targetId, collectorZone,
                    "00000000-0000-0000-0000-000000000000", "0", 1);
            if (realmFingerprint != null && !realmFingerprint.matches("[a-f0-9]{64}")) throw BrowserTargetPolicy.invalid();
            requirements = List.copyOf(requirements);
            if (requirements.size() > 128) throw failure("BROWSER_TARGET_LIMIT");
        }

        @Override public String toString() { return "BrowserTargetAdmission[redacted]"; }
    }

    /** Only the selected scope and the selected persistence action are granted. */
    public enum Choice { SESSION_ALLOW, ALWAYS_ALLOW, DENY_RUN, DENY_ALWAYS }

    /** The public identifier points at an immutable server-observed native request. */
    public record Request(String requestId, String targetId, BrowserDomainReply.Intent intent, long expiresAt, boolean canPersist) {
        @Override public String toString() { return "BrowserTargetRequest[redacted]"; }
    }

    /** Native confirmation is still required before this candidate decision is reported as applied. */
    public record Decision(BrowserDomainPolicy.Snapshot snapshot, String intentId, String intentDecision,
                           BrowserDomainPolicy.Outcome outcome, String code, long policyRevision, Request request, Choice choice) { }

    public BrowserDomainPolicy.Snapshot prepare(Admission admission, BrowserDomainPolicy.Session session, String origin) {
        return prepare(admission, session, origin, null);
    }

    /** Only an explicit Manager-owned recording reference may collect a sealed source snapshot. */
    public BrowserDomainPolicy.Snapshot prepare(Admission admission, BrowserDomainPolicy.Session session, String origin, String metadataRoot) {
        if (metadataRoot != null && (!BrowserDirectRecordingIdentity.direct(admission)
                || !metadataRoot.matches("recording:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"))) {
            throw failure("BROWSER_TARGET_RECORDING_PROVENANCE_REQUIRED");
        }
        String canonical = BrowserTargetPolicy.canonicalOrigin(origin);
        if (!admission.collectorZone().equals(session.collector()) || session.expiresAt() <= clock.millis()) {
            throw failure("BROWSER_TARGET_BINDING_INVALID");
        }
        synchronized (scopes) {
            scopes.values().removeIf(value -> value.session.expiresAt() <= clock.millis());
            if (scopes.containsKey(session.contextId())) throw failure("BROWSER_TARGET_BINDING_INVALID");
            if (scopes.size() >= SESSION_LIMIT) throw failure("BROWSER_TARGET_SESSION_LIMIT");
            var state = new State(admission, session, canonical, metadataRoot);
            scopes.put(session.contextId(), state);
            synchronized (state) {
                try { return snapshot(state); }
                catch (RuntimeException rejected) {
                    scopes.remove(session.contextId());
                    throw rejected;
                }
            }
        }
    }

    public void acknowledge(Owner owner, BrowserDomainPolicy.Session session, BrowserTargetPolicy.RootReceipt root,
                            BrowserDomainReply.Capability capability) {
        State state = state(owner, session);
        synchronized (state) {
            requireCurrent(state, session);
            try {
                if (state.generation != null) {
                    if (!state.generation.equals(capability.generation()) || !state.realm.equals(capability.networkPolicyFingerprint())) {
                        state.revoked = true;
                        throw failure("BROWSER_TARGET_REALM_CHANGED");
                    }
                    return;
                }
                if (root == null || !state.origin.equals(root.origin()) || !BrowserTargetPolicy.PROTOCOL.equals(capability.mode())
                        || !"VERIFIED".equals(capability.status())) throw failure("BROWSER_TARGET_EGRESS_UNVERIFIED");
                if (state.realm != null && !state.realm.equals(capability.networkPolicyFingerprint())) {
                    state.revoked = true;
                    throw failure("BROWSER_TARGET_REALM_CHANGED");
                }
                state.realm = capability.networkPolicyFingerprint();
                state.generation = capability.generation();
                var observed = new BrowserTargetPolicy.Observation(root.origin(), "DOCUMENT", "TOP", "document", root.addresses(), root.port(),
                        root.addressSetFingerprint(), state.generation, clock.millis(), session.expiresAt(), root.privateNetwork());
                var rootRule = rawRule(state, observed);
                if (legacyDeny(state, observed.origin()) || rootRule != null && rootRule.decision() == BrowserDomainPolicy.Decision.DENY) {
                    state.revoked = true;
                    throw failure("BROWSER_TARGET_PERSISTENT_DENY");
                }
                if ("EXPLICIT_USER_START".equals(state.admission.source())) {
                    state.choices.put(key(observed), grant(observed));
                } else if (!allows(rule(state, observed), observed)) {
                    state.revoked = true;
                    throw failure("BROWSER_TARGET_AUTHORIZATION_REQUIRED");
                }
                var metadata = List.of(new BrowserTargetPolicyStore.Observed(state.admission.targetId(), observed));
                store.observe(subject(state), metadata, clock.millis());
                collectRecording(state, metadata);
            } catch (RuntimeException failure) {
                state.revoked = true;
                throw failure;
            }
        }
    }

    public boolean contains(Owner owner, BrowserDomainPolicy.Session session) {
        synchronized (scopes) {
            var state = scopes.get(session.contextId());
            return state != null && state.admission.owner().equals(owner) && state.session.equals(session);
        }
    }

    public BrowserTargetPolicyStore.Subject subject(Owner owner, BrowserDomainPolicy.Session session) {
        State state = state(owner, session);
        synchronized (state) { return subject(state); }
    }

    public Admission admission(Owner owner, BrowserDomainPolicy.Session session) { return state(owner, session).admission; }

    public boolean ready(Owner owner, BrowserDomainPolicy.Session session) {
        State state = state(owner, session);
        synchronized (state) { return state.generation != null; }
    }

    /** Only the private lifecycle calls this after its exact native reset acknowledgement. */
    public BrowserDomainPolicy.Snapshot adopt(Owner owner, BrowserDomainPolicy.Session previous, BrowserDomainPolicy.Session next,
                                              BrowserTargetPolicy.RootReceipt recordingRoot) {
        synchronized (scopes) {
            State state = state(owner, previous);
            synchronized (state) {
                if (!previous.runId().equals(next.runId()) || !previous.scope().equals(next.scope())
                        || !previous.collector().equals(next.collector()) || previous.expiresAt() != next.expiresAt()
                        || scopes.containsKey(next.contextId()) || scopes.size() >= SESSION_LIMIT) throw failure("BROWSER_TARGET_BINDING_INVALID");
                // Only the starting document of this live recording may keep its original, still-authorized address pins.
                String rootKey = "DOCUMENT\n" + state.origin;
                var root = recordingRoot != null && state.metadataRoot != null && "EXPLICIT_USER_START".equals(state.admission.source())
                        && state.origin.equals(recordingRoot.origin()) && !state.persistentChoices.contains(rootKey)
                        ? new BrowserTargetPolicy.Grant(state.origin, recordingRoot.addresses(), recordingRoot.privateNetwork()) : null;
                boolean keepRoot = root != null && root.equals(state.choices.get(rootKey)) && snapshot(state).documentGrants().contains(root);
                state.choices.clear();
                if (keepRoot) state.choices.put(rootKey, root);
                state.persistentChoices.clear();
                state.pending.clear();
                state.session = next;
                state.epoch = UUID.randomUUID().toString();
                state.revision++;
                // The old key deliberately remains a tombstone until the original root expiry.
                scopes.put(next.contextId(), state);
                return snapshot(state);
            }
        }
    }

    public BrowserDomainPolicy.Snapshot snapshot(Owner owner, BrowserDomainPolicy.Session session) {
        State state = state(owner, session);
        synchronized (state) { return snapshot(state); }
    }

    /** Checks the active native root and its document grant before discovery and again before releasing values. */
    public void withCredentialFill(Owner owner, BrowserDomainPolicy.Session session, String origin,
                                   java.util.function.Consumer<Runnable> fill) {
        String root = BrowserTargetPolicy.canonicalOrigin(origin);
        State state = state(owner, session);
        synchronized (state) {
            Runnable requireAllowed = () -> {
                requireCurrent(state, session);
                if (state.generation == null || !BrowserDirectRecordingIdentity.direct(state.admission)
                        || !"INTERACTIVE".equals(state.admission.executionMode()) || !state.origin.equals(root)
                        || snapshot(state).documentGrants().stream().noneMatch(grant -> root.equals(grant.origin()))) {
                    throw failure("BROWSER_TARGET_EGRESS_UNVERIFIED");
                }
            };
            requireAllowed.run();
            fill.accept(requireAllowed);
        }
    }

    public List<Request> pending(Owner owner, BrowserDomainPolicy.Session session) {
        State state = state(owner, session);
        synchronized (state) {
            state.pending.values().removeIf(value -> value.expiresAt() <= clock.millis());
            return List.copyOf(state.pending.values());
        }
    }

    /** Returns already-reviewed automatic decisions for the transport to acknowledge without another prompt. */
    public List<Decision> observe(Owner owner, BrowserDomainPolicy.Session session, List<BrowserDomainReply.Intent> intents,
                                 List<BrowserTargetPolicy.Observation> observations) {
        State state = state(owner, session);
        synchronized (state) {
            requireCurrent(state, session);
            try {
                if (intents == null || intents.size() > PENDING_LIMIT || observations == null || observations.size() > 128 || state.realm == null) {
                    throw failure("BROWSER_TARGET_OBSERVATION_INVALID");
                }
                var metadata = new TreeMap<String, BrowserTargetPolicyStore.Observed>();
                for (var observation : observations) {
                    checkObservation(state, observation);
                    var observed = new BrowserTargetPolicyStore.Observed(state.admission.targetId(), observation);
                    metadata.put(observed.key(), observed);
                }
                var active = new HashSet<String>();
                for (var intent : intents) {
                    if (intent.target() == null) throw failure("BROWSER_TARGET_OBSERVATION_INVALID");
                    checkObservation(state, intent.target());
                    if ("APPROVABLE".equals(intent.eligibility())) {
                        var observed = new BrowserTargetPolicyStore.Observed(state.admission.targetId(), intent.target());
                        metadata.put(observed.key(), observed);
                    }
                    active.add(key(intent.target()) + "\n" + intent.target().addressSetFingerprint());
                }
                if (!metadata.isEmpty()) {
                    try {
                        store.observe(subject(state), List.copyOf(metadata.values()), clock.millis());
                        collectRecording(state, List.copyOf(metadata.values()));
                    } catch (RuntimeException failure) {
                        state.revoked = true;
                        throw failure;
                    }
                }
                state.pending.entrySet().removeIf(value -> !active.contains(value.getKey()) || value.getValue().expiresAt() <= clock.millis());
                active.clear();
                var automatic = new ArrayList<Decision>();
                for (var intent : intents) {
                    var observed = intent.target();
                    if (observed == null) throw failure("BROWSER_TARGET_OBSERVATION_INVALID");
                    checkObservation(state, observed);
                    if (intent.expiresAt() <= clock.millis()) continue;
                    String identity = key(observed);
                    var rule = rule(state, observed);
                    if (state.denied.contains(identity) || legacyDeny(state, observed.origin())
                            || rule != null && rule.decision() == BrowserDomainPolicy.Decision.DENY) {
                        automatic.add(decision(state, new Request(UUID.randomUUID().toString(), state.admission.targetId(), intent,
                                intent.expiresAt(), persistable(state, observed)), Choice.DENY_RUN));
                        continue;
                    }
                    var current = state.choices.get(identity);
                    boolean choiceAllowed = matches(current, observed) && (!state.persistentChoices.contains(identity) || allows(rawRule(state, observed), observed));
                    if ("APPROVABLE".equals(intent.eligibility()) && (choiceAllowed || allows(rule, observed))) {
                        automatic.add(decision(state, new Request(UUID.randomUUID().toString(), state.admission.targetId(), intent,
                                intent.expiresAt(), persistable(state, observed)), Choice.SESSION_ALLOW));
                        continue;
                    }
                    String pendingKey = identity + "\n" + observed.addressSetFingerprint();
                    active.add(pendingKey);
                    var previous = state.pending.get(pendingKey);
                    long expires = Math.min(session.expiresAt(), intent.expiresAt());
                    if (previous == null || previous.expiresAt() <= clock.millis()) {
                        if (state.pending.size() >= PENDING_LIMIT) throw failure("BROWSER_TARGET_PENDING_LIMIT");
                        state.pending.put(pendingKey, new Request(UUID.randomUUID().toString(), state.admission.targetId(), intent, expires,
                                persistable(state, observed)));
                    } else {
                        state.pending.put(pendingKey, new Request(previous.requestId(), previous.targetId(), intent,
                                Math.min(previous.expiresAt(), expires), previous.canPersist()));
                    }
                }
                state.pending.keySet().removeIf(value -> !active.contains(value));
                return List.copyOf(automatic);
            } catch (RuntimeException failure) {
                state.revoked = true;
                throw failure;
            }
        }
    }

    public Decision decide(Owner owner, BrowserDomainPolicy.Session session, String requestId, Choice choice, String expectedRevision) {
        State state = state(owner, session);
        synchronized (state) {
            BrowserTargetPolicy.decimal(expectedRevision);
            var stored = store.read(subject(state));
            if (stored.revision() != Long.parseLong(expectedRevision)) throw failure("BROWSER_TARGET_POLICY_CONFLICT");
            var request = state.pending.values().stream().filter(value -> value.requestId().equals(requestId)).findFirst()
                    .orElseThrow(() -> failure("BROWSER_TARGET_INTENT_STALE"));
            if (request.expiresAt() <= clock.millis()) throw failure("BROWSER_TARGET_INTENT_EXPIRED");
            boolean allow = choice == Choice.SESSION_ALLOW || choice == Choice.ALWAYS_ALLOW;
            if (choice == null || allow && !"APPROVABLE".equals(request.intent().eligibility())) throw failure("BROWSER_TARGET_HARD_DENY");
            var observation = request.intent().target();
            if (allow && (legacyDeny(state, observation.origin()) || directDenial(state, observation) != null || stored.rules().stream().anyMatch(rule -> current(rule)
                    && rule.targetId().equals(state.admission.targetId()) && rule.origin().equals(observation.origin())
                    && rule.kind().equals(observation.kind()) && rule.decision() == BrowserDomainPolicy.Decision.DENY))) {
                throw failure("BROWSER_TARGET_PERSISTENT_DENY");
            }
            List<BrowserTargetPolicyStore.Rule> replacementRules = null;
            if (choice == Choice.ALWAYS_ALLOW || choice == Choice.DENY_ALWAYS) {
                if (!persistable(state, observation)) throw failure("BROWSER_TARGET_SAVED_FLOW_REQUIRED");
                var replacement = new TreeMap<String, BrowserTargetPolicyStore.Rule>();
                stored.rules().forEach(value -> replacement.put(value.key(), value));
                var rule = new BrowserTargetPolicyStore.Rule(state.admission.targetId(), observation.origin(), observation.kind(),
                        allow ? BrowserDomainPolicy.Decision.ALLOW : BrowserDomainPolicy.Decision.DENY,
                        observation.addresses(), observation.privateNetwork(), 0);
                replacement.put(rule.key(), rule);
                replacementRules = List.copyOf(replacement.values());
            }
            var previousChoices = new TreeMap<>(state.choices);
            var previousPersistentChoices = new HashSet<>(state.persistentChoices);
            var previousDenials = new HashSet<>(state.denied);
            try {
                if (choice == Choice.SESSION_ALLOW) {
                    state.choices.put(key(observation), grant(observation));
                    state.persistentChoices.remove(key(observation));
                } else if (choice == Choice.ALWAYS_ALLOW) {
                    state.choices.put(key(observation), grant(observation));
                    state.persistentChoices.add(key(observation));
                }
                else {
                    if (!state.denied.contains(key(observation)) && state.denied.size() >= BrowserTargetPolicyStore.RULE_LIMIT) {
                        throw failure("BROWSER_TARGET_LIMIT");
                    }
                    state.denied.add(key(observation));
                    state.choices.remove(key(observation));
                    state.persistentChoices.remove(key(observation));
                }
                state.revision++;
                var candidate = replacementRules == null ? stored : new BrowserTargetPolicyStore.Stored(stored.revision() + 1,
                        replacementRules, stored.observationsRevision(), stored.observations());
                var snapshot = snapshot(state, candidate);
                if (replacementRules != null) store.replace(subject(state), stored.revision(), replacementRules, owner.principal(), clock.millis());
                state.pending.values().removeIf(value -> value.requestId().equals(requestId));
                return new Decision(snapshot, request.intent().intentId(), allow ? "ALLOW" : "DENY",
                        allow ? BrowserDomainPolicy.Outcome.ALLOW : BrowserDomainPolicy.Outcome.DENY,
                        allow ? "BROWSER_TARGET_ALLOW" : "BROWSER_TARGET_DENY", snapshot.epoch().permanent(), request, choice);
            } catch (RuntimeException rejected) {
                state.choices.clear();
                state.choices.putAll(previousChoices);
                state.denied.clear();
                state.denied.addAll(previousDenials);
                state.persistentChoices.clear();
                state.persistentChoices.addAll(previousPersistentChoices);
                state.revision++;
                throw rejected;
            }
        }
    }

    /** A stale native receipt cannot leave a candidate session grant behind. */
    public void discard(Owner owner, BrowserDomainPolicy.Session session, Decision decision) {
        State state = state(owner, session);
        synchronized (state) {
            if (decision.outcome() == BrowserDomainPolicy.Outcome.ALLOW) {
                state.choices.remove(key(decision.request().intent().target()));
                state.persistentChoices.remove(key(decision.request().intent().target()));
                state.revision++;
            }
        }
    }

    public void revoke(Owner owner, BrowserDomainPolicy.Session session) {
        State state;
        synchronized (scopes) { state = scopes.get(session.contextId()); }
        if (state == null || !state.admission.owner().equals(owner) || !state.session.equals(session)) return;
        synchronized (state) {
            state.revoked = true;
            state.choices.clear();
            state.persistentChoices.clear();
            state.pending.clear();
            state.revision++;
        }
    }

    private Decision decision(State state, Request request, Choice choice) {
        boolean allow = choice == Choice.SESSION_ALLOW || choice == Choice.ALWAYS_ALLOW;
        var snapshot = snapshot(state);
        return new Decision(snapshot, request.intent().intentId(), allow ? "ALLOW" : "DENY",
                allow ? BrowserDomainPolicy.Outcome.ALLOW : BrowserDomainPolicy.Outcome.DENY,
                allow ? "BROWSER_TARGET_ALLOW" : "BROWSER_TARGET_DENY", snapshot.epoch().permanent(), request, choice);
    }

    private BrowserDomainPolicy.Snapshot snapshot(State state) {
        var stored = state.realm == null ? new BrowserTargetPolicyStore.Stored(0, List.of(), 0, List.of()) : store.read(subject(state));
        return snapshot(state, stored);
    }

    private BrowserDomainPolicy.Snapshot snapshot(State state, BrowserTargetPolicyStore.Stored stored) {
        var permissions = new TreeMap<String, BrowserTargetPolicy.Grant>();
        var denialKeys = new java.util.TreeSet<>(state.denied);
        if ((state.realm == null || BrowserDirectRecordingIdentity.direct(state.admission))
                && "EXPLICIT_USER_START".equals(state.admission.source())) {
            // Direct recording keeps the denial floor after realm ACK; ALLOW remains realm-bound.
            for (var subject : store.subjects(state.admission.owner(), state.admission.rootFlowId(), state.admission.collectorZone())) {
                store.read(subject).rules().stream().filter(rule -> rule.targetId().equals(state.admission.targetId()) && current(rule)
                        && rule.decision() == BrowserDomainPolicy.Decision.DENY).forEach(rule -> denialKeys.add(rule.kind() + "\n" + rule.origin()));
            }
        }
        for (var rule : stored.rules()) {
            if (rule.targetId().equals(state.admission.targetId()) && rule.decision() == BrowserDomainPolicy.Decision.ALLOW && current(rule) && reviewed(state, rule)) {
                permissions.put(rule.kind() + "\n" + rule.origin(), new BrowserTargetPolicy.Grant(rule.origin(), rule.addresses(), rule.privateNetwork()));
            }
        }
        state.choices.forEach((identity, grant) -> {
            if (!state.persistentChoices.contains(identity) || stored.rules().stream().anyMatch(rule -> rule.targetId().equals(state.admission.targetId())
                    && rule.kind().equals(identity.substring(0, identity.indexOf('\n'))) && rule.origin().equals(grant.origin())
                    && rule.decision() == BrowserDomainPolicy.Decision.ALLOW && current(rule) && rule.addresses().equals(grant.addresses())
                    && rule.privateNetwork() == grant.privateNetwork())) permissions.put(identity, grant);
        });
        stored.rules().stream().filter(rule -> rule.targetId().equals(state.admission.targetId())
                && rule.decision() == BrowserDomainPolicy.Decision.DENY && current(rule)).forEach(rule -> denialKeys.add(rule.kind() + "\n" + rule.origin()));
        if (legacy != null) {
            legacy.read(new BrowserDomainPolicy.Partition(state.admission.owner().workspace(), state.admission.collectorZone())).origins()
                    .forEach((origin, decision) -> {
                        if (decision == BrowserDomainPolicy.Decision.DENY) {
                            String canonical = BrowserTargetPolicy.canonicalOrigin(origin);
                            denialKeys.add("DOCUMENT\n" + canonical);
                            denialKeys.add("PRIVATE_RESOURCE\n" + canonical);
                        }
                    });
        }
        permissions.keySet().removeIf(denialKeys::contains);
        var documents = permissions.entrySet().stream().filter(value -> value.getKey().startsWith("DOCUMENT\n")).map(Map.Entry::getValue).toList();
        var allowlist = new java.util.TreeSet<String>();
        documents.forEach(value -> allowlist.add(value.origin()));
        if (state.generation == null && "EXPLICIT_USER_START".equals(state.admission.source())) {
            if (legacyDeny(state, state.origin) || denialKeys.contains("DOCUMENT\n" + state.origin)) throw failure("BROWSER_TARGET_PERSISTENT_DENY");
            allowlist.add(state.origin);
        }
        if (state.generation == null && "REVIEWED_FLOW".equals(state.admission.source()) && !allowlist.contains(state.origin)) {
            throw failure("BROWSER_TARGET_AUTHORIZATION_REQUIRED");
        }
        var combined = new TreeMap<String, BrowserTargetPolicy.Grant>();
        for (var permission : permissions.values()) {
            var previous = combined.get(permission.origin());
            if (previous == null) combined.put(permission.origin(), permission);
            else {
                if (!previous.addresses().equals(permission.addresses()) || previous.privateNetwork() != permission.privateNetwork()) {
                    throw failure("BROWSER_TARGET_POLICY_CONFLICT");
                }
            }
        }
        var binding = new BrowserTargetPolicy.Binding(state.admission.owner().principal(), state.admission.owner().workspace(), state.admission.rootFlowId(),
                state.admission.targetId(), state.admission.collectorZone(), state.physicalContext, Long.toString(state.revision), state.session.expiresAt());
        if (combined.size() > BrowserTargetPolicy.GRANT_LIMIT || documents.size() > BrowserTargetPolicy.GRANT_LIMIT
                || denialKeys.size() > BrowserTargetPolicy.DENIAL_LIMIT) throw failure("BROWSER_TARGET_LIMIT");
        var policy = new BrowserTargetPolicy(BrowserTargetPolicy.PROTOCOL, binding, List.copyOf(combined.values()), state.realm);
        var denials = denialKeys.stream().map(value -> {
            int separator = value.indexOf('\n');
            return new BrowserTargetPolicy.Denial(value.substring(separator + 1), value.substring(0, separator));
        }).toList();
        return new BrowserDomainPolicy.Snapshot(new BrowserDomainPolicy.Epoch(state.epoch, stored.revision(), state.revision),
                List.copyOf(allowlist), policy, documents, denials);
    }

    private BrowserTargetPolicyStore.Rule rule(State state, BrowserTargetPolicy.Observation observation) {
        var rule = rawRule(state, observation);
        return rule != null && (rule.decision() == BrowserDomainPolicy.Decision.DENY || reviewed(state, rule)) ? rule : null;
    }

    private BrowserTargetPolicyStore.Rule rawRule(State state, BrowserTargetPolicy.Observation observation) {
        var denied = directDenial(state, observation);
        if (denied != null) return denied;
        return store.read(subject(state)).rules().stream().filter(value -> value.targetId().equals(state.admission.targetId())
                && value.kind().equals(observation.kind()) && value.origin().equals(observation.origin()) && current(value)).findFirst().orElse(null);
    }

    private BrowserTargetPolicyStore.Rule directDenial(State state, BrowserTargetPolicy.Observation observation) {
        if (!BrowserDirectRecordingIdentity.direct(state.admission)) return null;
        for (var subject : store.subjects(state.admission.owner(), state.admission.rootFlowId(), state.admission.collectorZone())) {
            var denied = store.read(subject).rules().stream().filter(rule -> current(rule)
                    && rule.targetId().equals(state.admission.targetId()) && rule.kind().equals(observation.kind())
                    && rule.origin().equals(observation.origin()) && rule.decision() == BrowserDomainPolicy.Decision.DENY)
                    .findFirst();
            if (denied.isPresent()) return denied.get();
        }
        return null;
    }

    private static boolean reviewed(State state, BrowserTargetPolicyStore.Rule rule) {
        return !"REVIEWED_FLOW".equals(state.admission.source()) || state.admission.requirements().contains(BrowserTargetPolicyStore.requirement(rule));
    }

    private boolean current(BrowserTargetPolicyStore.Rule rule) { return rule.expiresAt() == 0 || rule.expiresAt() > clock.millis(); }

    private boolean legacyDeny(State state, String origin) {
        return legacy != null && legacy.read(new BrowserDomainPolicy.Partition(state.admission.owner().workspace(), state.admission.collectorZone()))
                .origins().get(BrowserDomainOrigin.canonical(origin)) == BrowserDomainPolicy.Decision.DENY;
    }

    private static boolean allows(BrowserTargetPolicyStore.Rule rule, BrowserTargetPolicy.Observation observation) {
        return rule != null && rule.decision() == BrowserDomainPolicy.Decision.ALLOW
                && rule.addresses().equals(observation.addresses()) && rule.privateNetwork() == observation.privateNetwork();
    }

    private static boolean matches(BrowserTargetPolicy.Grant grant, BrowserTargetPolicy.Observation observation) {
        return grant != null && grant.addresses().equals(observation.addresses()) && grant.privateNetwork() == observation.privateNetwork();
    }

    private static BrowserTargetPolicy.Grant grant(BrowserTargetPolicy.Observation observation) {
        return new BrowserTargetPolicy.Grant(observation.origin(), observation.addresses(), observation.privateNetwork());
    }

    private static boolean persistable(State state, BrowserTargetPolicy.Observation observation) {
        return state.admission.persistable() && (!BrowserDirectRecordingIdentity.direct(state.admission)
                || "DOCUMENT".equals(observation.kind()));
    }

    private static String key(BrowserTargetPolicy.Observation observation) { return observation.kind() + "\n" + observation.origin(); }

    private static void checkObservation(State state, BrowserTargetPolicy.Observation observation) {
        if (!state.generation.equals(observation.generation()) || observation.expiresAt() > state.session.expiresAt()) {
            throw failure("BROWSER_TARGET_OBSERVATION_INVALID");
        }
    }

    private static BrowserTargetPolicyStore.Subject subject(State state) {
        if (state.realm == null) throw failure("BROWSER_TARGET_EGRESS_UNVERIFIED");
        return new BrowserTargetPolicyStore.Subject(state.admission.owner(), state.admission.rootFlowId(), state.admission.collectorZone(), state.realm);
    }

    private State state(Owner owner, BrowserDomainPolicy.Session session) {
        State state;
        synchronized (scopes) { state = scopes.get(session.contextId()); }
        if (state == null || !state.admission.owner().equals(owner) || !state.session.equals(session)) throw failure("BROWSER_TARGET_FORBIDDEN");
        if (state.revoked || session.expiresAt() <= clock.millis()) throw failure("BROWSER_TARGET_SESSION_EXPIRED");
        return state;
    }

    /** Seals only the confirmed observations of this physical scope, never shared-origin history. */
    public void sealRecording(Owner owner, BrowserDomainPolicy.Session session, String metadataRoot) {
        State state = state(owner, session);
        synchronized (state) {
            requireCurrent(state, session);
            if (state.metadataRoot == null || !state.metadataRoot.equals(metadataRoot) || state.generation == null
                    || state.recordingObservations.isEmpty()) throw failure("BROWSER_TARGET_RECORDING_PROVENANCE_INCOMPLETE");
            state.revoked = true;
            store.observe(new BrowserTargetPolicyStore.Subject(owner, metadataRoot, state.admission.collectorZone(), state.realm),
                    List.copyOf(state.recordingObservations.values()), clock.millis());
        }
    }

    private void requireCurrent(State state, BrowserDomainPolicy.Session session) {
        if (state.revoked || !state.session.equals(session) || session.expiresAt() <= clock.millis()) throw failure("BROWSER_TARGET_SESSION_EXPIRED");
    }

    private static void collectRecording(State state, List<BrowserTargetPolicyStore.Observed> observations) {
        if (state.metadataRoot == null) return;
        for (var observation : observations) state.recordingObservations.put(observation.key(), observation);
        if (state.recordingObservations.size() > 128) throw failure("BROWSER_TARGET_LIMIT");
    }

    private static final class State {
        private final Admission admission;
        private final String metadataRoot;
        private final Map<String, BrowserTargetPolicyStore.Observed> recordingObservations = new TreeMap<>();
        private volatile BrowserDomainPolicy.Session session;
        private final String physicalContext;
        private final String origin;
        private String epoch = UUID.randomUUID().toString();
        private final Map<String, BrowserTargetPolicy.Grant> choices = new TreeMap<>();
        private final Set<String> persistentChoices = new HashSet<>();
        private final Set<String> denied = new HashSet<>();
        private final Map<String, Request> pending = new TreeMap<>();
        private String realm;
        private String generation;
        private long revision;
        private volatile boolean revoked;

        private State(Admission admission, BrowserDomainPolicy.Session session, String origin, String metadataRoot) {
            this.metadataRoot = metadataRoot;
            this.admission = admission;
            this.session = session;
            this.physicalContext = session.contextId();
            this.origin = origin;
            this.realm = admission.realmFingerprint();
        }
    }
}
