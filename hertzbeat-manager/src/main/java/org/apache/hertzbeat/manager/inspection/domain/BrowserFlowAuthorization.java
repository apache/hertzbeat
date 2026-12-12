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

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import java.net.URI;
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
import org.apache.hertzbeat.alert.util.CryptoUtils;
import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.manager.inspection.InspectionPublicVariables;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** Immutable owner-bound reviews turn trusted observations into exact future policy only after a second explicit action. */
@Service
public final class BrowserFlowAuthorization {
    private static final Gson JSON = new Gson();
    private static final long REVIEW_TTL = 300_000;
    private static final int RECEIPT_LIMIT = 128;
    private final BrowserTargetPolicyStore store;
    private final InspectionWorkflowStore workflows;
    private final InspectionRecordingStore recordings;
    private final Clock clock;
    private final String zone;
    private org.apache.hertzbeat.manager.inspection.InspectionRecordingRuntime recordingRuntime;

    @Autowired
    public void setRecordingRuntime(org.apache.hertzbeat.manager.inspection.InspectionRecordingRuntime runtime) { recordingRuntime = runtime; }

    private final Map<String, FrozenReview> reviews = new HashMap<>();
    private final Map<String, FrozenStart> starts = new HashMap<>();
    private final Map<String, Commit> commits = new HashMap<>();

    @Autowired
    public BrowserFlowAuthorization(BrowserTargetPolicyStore store, InspectionWorkflowStore workflows, InspectionRecordingStore recordings) {
        this(store, workflows, recordings, Clock.systemUTC(), CommonConstants.MAIN_COLLECTOR_NODE);
    }

    public BrowserFlowAuthorization(BrowserTargetPolicyStore store, InspectionWorkflowStore workflows, InspectionRecordingStore recordings,
                                    Clock clock, String zone) {
        this.store = store;
        this.workflows = workflows;
        this.recordings = recordings;
        this.clock = clock;
        this.zone = zone;
    }

    /** Target identity comes from compiled action IDs, never from imported authorization flags. */
    public record Root(String targetId, String origin, String executorZone) { }

    /** Safe origin-only future-policy review row. */
    public record Entry(String requestId, String targetId, String origin, String kind, String navigation, String resourceType,
                        List<String> addresses, int port, String addressSetFingerprint, String executorZone, String eligibility,
                        long expiresAt, boolean canPersist, String authorization) { }

    /** This receipt binds the complete entries, metadata revision, realm and exact draft version. */
    public record Review(String reviewId, int draftVersion, String snapshotHash, String policyRevision, long expiresAt, List<Entry> entries) { }

    /** Persistence choices have no client-supplied origin, address or ownership field. */
    public record Selection(String requestId, BrowserTargetScopeService.Choice choice) { }

    /** Retry-safe atomic batch outcome. */
    public record Authorized(String policyRevision, String status, boolean authorized) { }

    /** Server-extracted root summary for one explicit start action. */
    public record StartReview(String reviewId, String snapshotHash, long expiresAt, List<Root> roots) { }

    public synchronized Review review(Owner owner, String flow, int expectedVersion, String sourceRecordingId) {
        expire();
        var draft = workflows.draft(flow);
        if (draft.draftVersion() != expectedVersion) throw failure("BROWSER_TARGET_REVIEW_STALE");
        var definition = InspectionWorkflowStore.object(draft.definitionJson());
        var roots = roots(flow, definition, new JsonObject());
        if (sourceRecordingId != null) copyRecordingMetadata(owner, sourceRecordingId, flow, roots);
        var subjects = store.subjects(owner, flow, zone);
        var subject = subjects.isEmpty() ? null : subjects.getFirst();
        var stored = subject == null ? new BrowserTargetPolicyStore.Stored(0, List.of(), 0, List.of()) : store.read(subject);
        var entries = entries(subject, roots, stored);
        long expires = clock.millis() + REVIEW_TTL;
        String id = UUID.randomUUID().toString();
        String hash = hash(List.of(draft.definitionJson(), draft.draftVersion(), subject == null ? "" : subject.realmFingerprint(),
                stored.revision(), stored.observationsRevision(), entries));
        var result = new Review(id, draft.draftVersion(), hash, Long.toString(stored.revision()), expires, entries);
        if (reviews.size() >= RECEIPT_LIMIT) throw failure("BROWSER_TARGET_LIMIT");
        reviews.put(id, new FrozenReview(owner, flow, draft.definitionJson(), subject, stored, result));
        return result;
    }

    public Authorized authorize(Owner owner, String flow, String requestId, String reviewId, String expectedRevision, List<Selection> decisions) {
        return workflows.exclusive(() -> authorizeLocked(owner, flow, requestId, reviewId, expectedRevision, decisions));
    }

    private synchronized Authorized authorizeLocked(Owner owner, String flow, String requestId, String reviewId, String expectedRevision,
                                             List<Selection> decisions) {
        expire();
        text(requestId);
        BrowserTargetPolicy.decimal(expectedRevision);
        if (decisions == null || decisions.size() > BrowserTargetPolicyStore.RULE_LIMIT) throw failure("BROWSER_TARGET_LIMIT");
        String requestHash = hash(List.of(flow, reviewId, expectedRevision, decisions));
        String clientKey = hash(List.of(owner.principal(), owner.workspace(), requestId));
        var replay = commits.get(clientKey);
        if (replay != null) {
            if (!replay.requestHash().equals(requestHash)) throw failure("BROWSER_TARGET_POLICY_CONFLICT");
            return replay.result();
        }
        var frozen = reviews.get(reviewId);
        if (frozen == null || !frozen.owner().equals(owner) || !frozen.flow().equals(flow)
                || frozen.review().expiresAt() <= clock.millis()) throw failure("BROWSER_TARGET_REVIEW_STALE");
        return commit(frozen, owner, requestHash, clientKey, expectedRevision, decisions);
    }

    private Authorized commit(FrozenReview frozen, Owner owner, String requestHash, String clientKey, String expectedRevision, List<Selection> decisions) {
        var draft = workflows.draft(frozen.flow());
        if (draft.draftVersion() != frozen.review().draftVersion() || !draft.definitionJson().equals(frozen.definition()) || frozen.subject() == null) {
            throw failure("BROWSER_TARGET_REVIEW_STALE");
        }
        var current = store.read(frozen.subject());
        var realms = store.subjects(owner, frozen.flow(), zone);
        if (realms.isEmpty() || !realms.getFirst().equals(frozen.subject())) throw failure("BROWSER_TARGET_REVIEW_STALE");
        if (!Long.toString(current.revision()).equals(expectedRevision) || !current.equals(frozen.stored())) throw failure("BROWSER_TARGET_REVIEW_STALE");
        var replacement = new TreeMap<String, BrowserTargetPolicyStore.Rule>();
        current.rules().forEach(value -> replacement.put(value.key(), value));
        var ids = new HashSet<String>();
        for (var selection : decisions) {
            if (selection == null || !ids.add(selection.requestId()) || selection.choice() == null
                    || !Set.of(BrowserTargetScopeService.Choice.ALWAYS_ALLOW, BrowserTargetScopeService.Choice.DENY_ALWAYS).contains(selection.choice())) {
                throw failure("BROWSER_TARGET_POLICY_INVALID");
            }
            var entry = frozen.review().entries().stream().filter(value -> value.requestId().equals(selection.requestId())).findFirst()
                    .orElseThrow(() -> failure("BROWSER_TARGET_REVIEW_STALE"));
            if (!entry.canPersist() || "PUBLIC_RESOURCE".equals(entry.kind())) throw failure("BROWSER_TARGET_POLICY_INVALID");
            boolean allow = selection.choice() == BrowserTargetScopeService.Choice.ALWAYS_ALLOW;
            if (allow && !"APPROVABLE".equals(entry.eligibility())) throw failure("BROWSER_TARGET_AUTHORIZATION_REQUIRED");
            var observed = current.observations().stream().filter(value -> value.targetId().equals(entry.targetId())
                    && value.observation().kind().equals(entry.kind()) && value.observation().origin().equals(entry.origin())).findFirst().orElse(null);
            if (observed == null) throw failure("BROWSER_TARGET_REVIEW_STALE");
            var observation = observed.observation();
            var rule = new BrowserTargetPolicyStore.Rule(entry.targetId(), entry.origin(), entry.kind(), allow ? BrowserDomainPolicy.Decision.ALLOW
                    : BrowserDomainPolicy.Decision.DENY, entry.addresses(), observation.privateNetwork(), 0);
            replacement.put(rule.key(), rule);
        }
        if (commits.size() >= RECEIPT_LIMIT) throw failure("BROWSER_TARGET_LIMIT");
        var roots = roots(frozen.flow(), InspectionWorkflowStore.object(frozen.definition()), new JsonObject());
        var targetIds = roots.stream().map(Root::targetId).collect(java.util.stream.Collectors.toSet());
        var requirements = BrowserTargetPolicyStore.requirements(current.observations(), targetIds);
        var definitions = new TreeMap<String, BrowserTargetPolicyStore.DefinitionReceipt>();
        current.receipts().forEach(value -> definitions.put(value.key(), value));
        if (permitted(requirements, List.copyOf(replacement.values()), roots)) {
            var receipt = new BrowserTargetPolicyStore.DefinitionReceipt(frozen.review().draftVersion(), hash(InspectionWorkflowStore.object(frozen.definition())),
                    BrowserTargetPolicyStore.requirementsFingerprint(requirements), requirements);
            definitions.put(receipt.key(), receipt);
        }
        var saved = store.replace(frozen.subject(), current.revision(), current.observationsRevision(), List.copyOf(replacement.values()),
                List.copyOf(definitions.values()), owner.principal(), clock.millis());
        var result = new Authorized(Long.toString(saved.revision()), "APPLIED", authorized(owner, frozen.flow(), InspectionWorkflowStore.object(frozen.definition()), new JsonObject()));
        commits.put(clientKey, new Commit(requestHash, result, frozen.review().expiresAt()));
        return result;
    }

    public synchronized Authorized revoke(Owner owner, String flow, String ruleId, String expectedRevision) {
        BrowserTargetPolicy.decimal(expectedRevision);
        var subject = reviewedSubject(owner, flow);
        var stored = store.read(subject);
        if (!Long.toString(stored.revision()).equals(expectedRevision)) throw failure("BROWSER_TARGET_POLICY_CONFLICT");
        var replacement = stored.rules().stream().filter(value -> !ruleId(subject, value.key()).equals(ruleId)).toList();
        if (replacement.size() == stored.rules().size()) throw failure("BROWSER_TARGET_RULE_NOT_FOUND");
        var saved = store.replace(subject, stored.revision(), replacement, owner.principal(), clock.millis());
        return new Authorized(Long.toString(saved.revision()), "APPLIED", false);
    }

    public boolean authorized(Owner owner, String flow, JsonObject definition, JsonObject inputs) {
        var roots = roots(flow, definition, inputs);
        if (roots.isEmpty()) return true;
        var subjects = store.subjects(owner, flow, zone);
        if (subjects.isEmpty() || !subjects.getFirst().equals(store.reviewedSubject(owner, flow, zone))) return false;
        var stored = store.read(subjects.getFirst());
        return receipt(stored, workflows.draft(flow).draftVersion(), definition, roots, true) != null;
    }

    /** Published v1 retains its own immutable receipt when a v2 editor revision is later reviewed. */
    public List<BrowserTargetPolicyStore.Requirement> reviewedRequirements(Owner owner, InspectionWorkflowStore.Published version, JsonObject inputs) {
        var snapshot = InspectionWorkflowStore.object(version.snapshotJson());
        var definition = snapshot.getAsJsonObject("definitions").getAsJsonObject(version.reference());
        var roots = roots(version.workflowId(), definition, inputs);
        if (roots.isEmpty()) return List.of();
        var subject = reviewedSubject(owner, version.workflowId());
        var receipt = receipt(store.read(subject), workflows.publishedDraftVersion(version.reference()), definition, roots, false);
        if (receipt == null) throw failure("BROWSER_TARGET_AUTHORIZATION_REQUIRED");
        return receipt.requirements();
    }

    private BrowserTargetPolicyStore.DefinitionReceipt receipt(BrowserTargetPolicyStore.Stored stored, int draftVersion,
            JsonObject definition, List<Root> roots, boolean currentDependencies) {
        String definitionHash = hash(definition);
        var targets = roots.stream().map(Root::targetId).collect(java.util.stream.Collectors.toSet());
        String dependencies = BrowserTargetPolicyStore.requirementsFingerprint(BrowserTargetPolicyStore.requirements(stored.observations(), targets));
        return stored.receipts().stream().filter(value -> value.draftVersion() == draftVersion && value.definitionHash().equals(definitionHash)
                && (!currentDependencies || value.dependencyFingerprint().equals(dependencies)) && permitted(value.requirements(), stored.rules(), roots))
                .findFirst().orElse(null);
    }

    private boolean permitted(List<BrowserTargetPolicyStore.Requirement> requirements, List<BrowserTargetPolicyStore.Rule> rules, List<Root> roots) {
        if (roots.stream().anyMatch(root -> requirements.stream().noneMatch(value -> value.targetId().equals(root.targetId())
                && value.kind().equals("DOCUMENT") && value.origin().equals(root.origin())))) return false;
        return requirements.stream().allMatch(value -> rules.stream().anyMatch(rule -> rule.decision() == BrowserDomainPolicy.Decision.ALLOW
                && (rule.expiresAt() == 0 || rule.expiresAt() > clock.millis()) && BrowserTargetPolicyStore.requirement(rule).equals(value)));
    }

    public BrowserTargetPolicyStore.Subject reviewedSubject(Owner owner, String flow) {
        var subjects = store.subjects(owner, flow, zone);
        if (subjects.isEmpty()) throw failure("BROWSER_TARGET_AUTHORIZATION_REQUIRED");
        if (!subjects.getFirst().equals(store.reviewedSubject(owner, flow, zone))) throw failure("BROWSER_TARGET_REALM_CHANGED");
        return subjects.getFirst();
    }

    public void requireAuthorized(Owner owner, String flow, JsonObject definition, JsonObject inputs) {
        if (!authorized(owner, flow, definition, inputs)) throw failure("BROWSER_TARGET_AUTHORIZATION_REQUIRED");
    }

    public synchronized StartReview startReview(Owner owner, String flow, int expectedVersion, JsonObject definition, JsonObject inputs) {
        expire();
        if (flow != null && workflows.draft(flow).draftVersion() != expectedVersion || flow == null && expectedVersion != 0) {
            throw failure("BROWSER_TARGET_REVIEW_STALE");
        }
        var roots = roots(flow, definition, inputs);
        String fingerprint = hash(List.of(flow == null ? "" : flow, expectedVersion, definition, inputs));
        var result = new StartReview(UUID.randomUUID().toString(), fingerprint, clock.millis() + REVIEW_TTL, roots);
        if (starts.size() >= RECEIPT_LIMIT) throw failure("BROWSER_TARGET_LIMIT");
        starts.put(result.reviewId(), new FrozenStart(owner, result));
        return result;
    }

    public synchronized List<Root> requireExplicitStart(Owner owner, String flow, int version, JsonObject definition, JsonObject inputs, String reviewId) {
        var roots = roots(flow, definition, inputs);
        if (roots.size() <= 1) return roots;
        var frozen = starts.get(reviewId);
        String fingerprint = hash(List.of(flow == null ? "" : flow, version, definition, inputs));
        if (frozen == null || !frozen.owner().equals(owner) || frozen.review().expiresAt() <= clock.millis()
                || !frozen.review().snapshotHash().equals(fingerprint) || !frozen.review().roots().equals(roots)) throw failure("BROWSER_TARGET_REVIEW_STALE");
        return roots;
    }

    public List<Root> roots(String flow, JsonObject definition, JsonObject inputs) {
        var result = new ArrayList<Root>();
        collectRoots(flow, flow, definition, inputs, new HashSet<>(), result);
        if (result.size() > BrowserTargetPolicy.GRANT_LIMIT) throw failure("BROWSER_TARGET_LIMIT");
        return List.copyOf(result);
    }

    private void collectRoots(String rootFlow, String currentFlow, JsonObject definition, JsonObject inputs, Set<String> visited, List<Root> result) {
        if (definition == null || !definition.has("graph")) throw failure("BROWSER_TARGET_ROOT_INVALID");
        for (var item : definition.getAsJsonObject("graph").getAsJsonArray("nodes")) {
            var node = item.getAsJsonObject();
            var data = node.getAsJsonObject("data");
            String type = text(data, "type");
            if ("hb.action".equals(type) && "browserOpen".equals(text(data, "action"))) {
                String url;
                try { url = InspectionPublicVariables.expand(text(data.getAsJsonObject("parameters"), "url"), inputs, 2048); }
                catch (IllegalArgumentException unresolved) { throw failure("BROWSER_TARGET_ROOT_UNRESOLVED"); }
                String target = targetId(rootFlow, currentFlow, text(node, "id"));
                var root = new Root(target, origin(url), zone);
                if (result.contains(root)) continue;
                if (result.stream().anyMatch(value -> value.targetId().equals(target))) throw failure("BROWSER_TARGET_ROOT_INVALID");
                result.add(root);
            } else if ("hb.call".equals(type) || "hb.foreach".equals(type)) {
                String reference = text(data, "workflowRef");
                if (visited.size() >= 8 || !visited.add(reference)) throw failure("BROWSER_TARGET_ROOT_INVALID");
                var child = InspectionWorkflowStore.object(workflows.version(reference).snapshotJson());
                collectRoots(rootFlow, reference.split("@", 2)[0], child.getAsJsonObject("definitions").getAsJsonObject(reference),
                        new JsonObject(), visited, result);
                visited.remove(reference);
            }
        }
    }

    public static String targetId(String rootFlow, String workflowRef, String nodeId) {
        String child = workflowRef == null ? rootFlow : workflowRef.split("@", 2)[0];
        return Objects.equals(rootFlow, child) || rootFlow == null ? nodeId : child + "/" + nodeId;
    }

    private List<Entry> entries(BrowserTargetPolicyStore.Subject subject, List<Root> roots, BrowserTargetPolicyStore.Stored stored) {
        var metadata = new TreeMap<String, BrowserTargetPolicyStore.Observed>();
        var targetIds = roots.stream().map(Root::targetId).collect(java.util.stream.Collectors.toSet());
        stored.observations().stream().filter(value -> targetIds.contains(value.targetId())).forEach(value -> metadata.put(value.key(), value));
        var result = new ArrayList<Entry>();
        for (var value : metadata.values()) {
            var observation = value.observation();
            var rule = stored.rules().stream().filter(candidate -> candidate.targetId().equals(value.targetId())
                    && candidate.origin().equals(observation.origin()) && candidate.kind().equals(observation.kind())
                    && (candidate.expiresAt() == 0 || candidate.expiresAt() > clock.millis())).findFirst().orElse(null);
            String authorization = "PUBLIC_RESOURCE".equals(observation.kind()) ? "AUTO_PUBLIC" : rule == null ? "REVIEW_REQUIRED"
                    : rule.decision() == BrowserDomainPolicy.Decision.DENY ? "DENIED" : rule.addresses().equals(observation.addresses())
                    && rule.privateNetwork() == observation.privateNetwork() ? "APPROVED" : "REVIEW_REQUIRED";
            result.add(new Entry(ruleId(subject, value.key()), value.targetId(), observation.origin(), observation.kind(), observation.navigation(),
                    observation.resourceType(), observation.addresses(), observation.port(), observation.addressSetFingerprint(), zone,
                    observation.addresses().isEmpty() ? "UNRESOLVED" : "APPROVABLE", clock.millis() + REVIEW_TTL,
                    !"PUBLIC_RESOURCE".equals(observation.kind()), authorization));
        }
        for (var root : roots) {
            if (result.stream().noneMatch(value -> value.targetId().equals(root.targetId()) && "DOCUMENT".equals(value.kind()) && value.origin().equals(root.origin()))) {
                result.add(new Entry(UUID.randomUUID().toString(), root.targetId(), root.origin(), "DOCUMENT", "TOP", "document", List.of(),
                        URI.create(root.origin()).getPort(), BrowserTargetPolicy.fingerprint(List.of()), zone, "UNRESOLVED", clock.millis() + REVIEW_TTL, false, "REVIEW_REQUIRED"));
            }
        }
        if (result.size() > BrowserTargetPolicyStore.OBSERVATION_LIMIT) throw failure("BROWSER_TARGET_LIMIT");
        return List.copyOf(result);
    }

    private void copyRecordingMetadata(Owner owner, String recordingId, String flow, List<Root> roots) {
        if (recordings == null) throw failure("BROWSER_TARGET_RECORDING_NOT_FOUND");
        if (recordingRuntime == null) throw failure("BROWSER_TARGET_RECORDING_PROVENANCE_REQUIRED");
        recordingRuntime.authorizationSource(owner, recordingId, content -> {
            copyRecordingMetadataLocked(owner, recordingId, flow, roots, content);
            return null;
        });
    }

    private void copyRecordingMetadataLocked(Owner owner, String recordingId, String flow, List<Root> roots, JsonObject content) {
        var state = content.has("recording") && content.get("recording").isJsonObject() ? content.getAsJsonObject("recording") : null;
        var direct = state != null && state.has("direct") && state.get("direct").isJsonObject() ? state.getAsJsonObject("direct") : null;
        if (direct != null) {
            if (!direct.has("provenanceComplete")) throw failure("BROWSER_TARGET_RECORDING_PROVENANCE_REQUIRED");
            if (!direct.get("provenanceComplete").isJsonPrimitive() || !direct.getAsJsonPrimitive("provenanceComplete").isBoolean()
                    || !direct.get("provenanceComplete").getAsBoolean() || !"closed".equals(text(direct, "state"))
                    || !text(state, "runId").equals(text(direct, "provenanceRunId"))
                    || !Set.of("returned", "imported").contains(text(state, "phase"))) {
                throw failure("BROWSER_TARGET_RECORDING_PROVENANCE_INCOMPLETE");
            }
        }
        var subjects = store.subjects(owner, "recording:" + recordingId, zone);
        if (subjects.isEmpty()) throw failure("BROWSER_TARGET_RECORDING_PROVENANCE_REQUIRED");
        if (subjects.size() != 1) throw failure("BROWSER_TARGET_RECORDING_REALM_AMBIGUOUS");
        var source = subjects.getFirst();
        var observations = store.read(source).observations();
        var rootOrigins = observations.stream().filter(value -> "DOCUMENT".equals(value.observation().kind())
                && "TOP".equals(value.observation().navigation())).map(value -> value.observation().origin()).collect(java.util.stream.Collectors.toSet());
        var matching = roots.stream().filter(value -> rootOrigins.contains(value.origin())).toList();
        if (matching.size() != 1) throw failure("BROWSER_TARGET_REVIEW_STALE");
        String target = matching.getFirst().targetId();
        store.observe(new BrowserTargetPolicyStore.Subject(owner, flow, zone, source.realmFingerprint()), observations.stream()
                .map(value -> new BrowserTargetPolicyStore.Observed(target, value.observation())).toList(), clock.millis());
    }

    private synchronized void expire() {
        reviews.values().removeIf(value -> value.review().expiresAt() <= clock.millis());
        starts.values().removeIf(value -> value.review().expiresAt() <= clock.millis());
        commits.values().removeIf(value -> value.expiresAt() <= clock.millis());
    }

    public static String origin(String value) {
        try {
            var uri = URI.create(value);
            if (uri.getRawUserInfo() != null || uri.getHost() == null) throw new IllegalArgumentException();
            return BrowserTargetPolicy.originFromUrl(value);
        } catch (RuntimeException invalid) { throw failure("BROWSER_TARGET_ROOT_INVALID"); }
    }

    private static String text(JsonObject object, String field) {
        return object != null && object.has(field) && object.get(field).isJsonPrimitive() ? object.get(field).getAsString() : "";
    }

    private static void text(String value) {
        if (value == null || !value.matches("[A-Za-z0-9_-]{1,200}")) throw failure("BROWSER_TARGET_POLICY_INVALID");
    }

    private static String hash(Object value) { return CryptoUtils.sha256Hex(JSON.toJson(value)); }

    private static String ruleId(BrowserTargetPolicyStore.Subject subject, String key) {
        var identity = List.of("target-rule-v1", subject.owner().principal(), subject.owner().workspace(), subject.rootFlowId(),
                subject.collectorZone(), subject.realmFingerprint(), key);
        return UUID.nameUUIDFromBytes(JSON.toJson(identity).getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
    }

    private record FrozenReview(Owner owner, String flow, String definition, BrowserTargetPolicyStore.Subject subject,
                                BrowserTargetPolicyStore.Stored stored, Review review) { }

    private record FrozenStart(Owner owner, StartReview review) { }

    private record Commit(String requestHash, Authorized result, long expiresAt) { }
}
