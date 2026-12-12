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

package org.apache.hertzbeat.manager.inspection;

import static org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore.error;

import com.google.gson.JsonObject;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import org.apache.hertzbeat.alert.util.CryptoUtils;
import org.apache.hertzbeat.collector.runtime.browser.BrowserSemanticSteps;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties;
import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** Independent, model-free recording sessions use the same private Collector browser and ownership boundary. */
@Service
public class InspectionDirectRecording {
    private static final org.slf4j.Logger LOG = org.slf4j.LoggerFactory.getLogger(InspectionDirectRecording.class);
    private static final String SCOPE = "direct-recording";
    private final InspectionEditorCheckpointStore checkpoints;
    private final InspectionRecordingStore recordings;
    private final InspectionRecordingRuntime runtime;
    private final InspectionBrowserFlows flows;
    private final BrowserInspectionRuntimeGateway gateway;
    private final BrowserRuntimeProperties properties;
    private final Object[] locks = new Object[32];
    private final Map<String, Active> active = new HashMap<>();
    private final AtomicBoolean stopping = new AtomicBoolean();

    public InspectionDirectRecording(InspectionEditorCheckpointStore checkpoints, InspectionRecordingStore recordings,
            InspectionRecordingRuntime runtime, InspectionBrowserFlows flows, BrowserInspectionRuntimeGateway gateway) {
        this(checkpoints, recordings, runtime, flows, gateway, new BrowserRuntimeProperties());
    }

    @Autowired
    public InspectionDirectRecording(InspectionEditorCheckpointStore checkpoints, InspectionRecordingStore recordings,
            InspectionRecordingRuntime runtime, InspectionBrowserFlows flows, BrowserInspectionRuntimeGateway gateway,
            BrowserRuntimeProperties properties) {
        this.checkpoints = checkpoints;
        this.recordings = recordings;
        this.runtime = runtime;
        this.flows = flows;
        this.gateway = gateway;
        this.properties = properties;
        Arrays.setAll(locks, index -> new Object());
    }

    public List<Executor> executors() {
        var probe = gateway.recordingExecutorProbe();
        return List.of(new Executor(probe.collectorIdentity(), probe.ready(), probe.reasonCode()));
    }

    public InspectionRecordingStore.View start(InspectionRecordingStore.Owner owner, Start input) {
        if (stopping.get()) throw error("DIRECT_RECORDING_UNAVAILABLE");
        validate(input);
        String sourceRequest = identity(owner, "source", input.requestId());
        String run = identity(owner, "browser", input.requestId());
        synchronized (locks[Math.floorMod(run.hashCode(), locks.length)]) {
            var source = checkpoints.createForRecording(owner.principal(), new InspectionEditorCheckpointStore.Write(
                    null, 0, null, sourceRequest, null, 0, input.editorJson(), sourceRequest));
            var draft = recordings.createDirect(owner, new InspectionRecordingStore.Create(source.id(), 1, run, input.requestId()),
                    input.editorJson(), input.targetUrl(), input.collectorIdentity());
            return runtime.exclusive(draft.id(), () -> {
                var current = recordings.internal(owner, draft.id());
                var recording = InspectionRecordingStore.content(current).getAsJsonObject("recording");
                if (!"new".equals(recording.getAsJsonObject("direct").get("state").getAsString())) {
                    return InspectionRecordingStore.view(current);
                }
                String writer = input.clientId() == null ? input.requestId() : input.clientId();
                return openBrowser(owner, draft.id(), writer, run, input.targetUrl(), input.requestId());
            });
        }
    }

    public InspectionRecordingStore.View restart(InspectionRecordingStore.Owner owner, String id, Restart input) {
        if (input == null) throw error("INVALID_DIRECT_RECORDING");
        InspectionRecordingDraft.uuid(input.requestId());
        InspectionRecordingDraft.uuid(input.clientId());
        String fingerprint = CryptoUtils.sha256Hex(input.requestId() + ":" + input.clientId() + ":" + input.expectedRevision());
        return runtime.exclusive(id, () -> {
            runtime.checkpoint(owner, id);
            var current = recordings.document(owner, id, input.clientId());
            var recording = InspectionRecordingStore.content(current).getAsJsonObject("recording");
            if (!recording.has("direct")) throw error("INVALID_DIRECT_RECORDING");
            var direct = recording.getAsJsonObject("direct");
            var receipts = direct.has("restarts") ? direct.getAsJsonArray("restarts") : new com.google.gson.JsonArray();
            for (var item : receipts) {
                var receipt = item.getAsJsonObject();
                if (!input.requestId().equals(receipt.get("requestId").getAsString())) continue;
                if (!fingerprint.equals(receipt.get("fingerprint").getAsString())) throw error("RECORDING_RESTART_REQUEST_CONFLICT");
                return InspectionRecordingStore.view(current);
            }
            InspectionRecordingStore.revision(current, input.expectedRevision());
            if (recording.has("authentication")) throw error("RECORDING_AUTHENTICATION_RESTART_REQUIRED");
            if (Set.of("returned", "imported").contains(InspectionRecordingDraft.text(recording, "phase"))) throw error("RECORDING_DRAFT_CONFLICT");
            if (properties.managedRecordingEgress()
                    && (!recording.getAsJsonArray("steps").isEmpty() || !recording.getAsJsonArray("captureSteps").isEmpty())
                    && (!direct.has("provenanceComplete") || !direct.get("provenanceComplete").getAsBoolean())) {
                throw error("BROWSER_TARGET_RECORDING_RESTART_PROVENANCE_REQUIRED");
            }
            if (receipts.size() >= 64) throw error("RECORDING_RESTART_LIMIT");
            if (stopping.get()) throw error("DIRECT_RECORDING_UNAVAILABLE");
            String oldRun = InspectionRecordingDraft.text(recording, "runId");
            if (flows.workspaces(oldRun).contains(SCOPE)) throw error("DIRECT_RECORDING_ACTIVE");
            if (!flows.closeScope(oldRun, SCOPE)) throw error("DIRECT_RECORDING_CLEANUP_PENDING");
            synchronized (active) { active.remove(oldRun); }
            String run = identity(owner, "browser-restart:" + id, input.requestId());
            var receipt = new JsonObject();
            receipt.addProperty("requestId", input.requestId());
            receipt.addProperty("fingerprint", fingerprint);
            receipt.addProperty("runId", run);
            receipts.add(receipt);
            recordings.update(owner, id, input.clientId(), input.expectedRevision(), value -> {
                value.getAsJsonObject("direct").add("restarts", receipts);
                value.getAsJsonObject("direct").addProperty("state", "starting");
                value.getAsJsonObject("direct").addProperty("provenanceComplete", false);
                value.getAsJsonObject("direct").remove("expiresAt");
                value.addProperty("runId", run);
                value.addProperty("scope", SCOPE);
                value.addProperty("phase", value.getAsJsonArray("steps").isEmpty() ? "idle" : "review");
                value.remove("lastCommandId");
                value.remove("errorCode");
            });
            runtime.resetBinding(id);
            return openBrowser(owner, id, input.clientId(), run, direct.get("targetUrl").getAsString(), null);
        });
    }

    private InspectionRecordingStore.View openBrowser(InspectionRecordingStore.Owner owner, String id, String client,
                                                     String run, String target, String createRequest) {
        if (stopping.get()) throw error("DIRECT_RECORDING_UNAVAILABLE");
        synchronized (active) { active.put(run, new Active(owner, id, true, 0)); }
        long deadline = System.currentTimeMillis() + properties.getDirectRecordingTimeout().toMillis();
        boolean managed = properties.managedRecordingEgress();
        long startupDeadline = Math.min(deadline, System.currentTimeMillis() + (managed ? 60_000 : 30_000));
        String phase = "PREPARE";
        String workerStage = "NONE";
        String resultCode = "NONE";
        try {
            recordings.beginDirect(owner, id, createRequest == null ? client : createRequest, client, deadline);
            flows.reapUnavailable();
            var task = new JsonObject();
            task.addProperty("url", target);
            task.addProperty("manualOnly", true);
            phase = "OPEN";
            var opened = managed ? flows.executeOwned(owner, run, SCOPE, "recording:" + id, task, deadline, startupDeadline, stopping::get)
                    : flows.executeRecording(run, SCOPE, "recording:" + id, "open", task, null, deadline, 30_000, stopping::get);
            workerStage = startupStage(opened.stage());
            resultCode = startupResultCode(opened.failureKind());
            if (!opened.passed()) throw error("DIRECT_RECORDING_START_FAILED");
            phase = "READY";
            workerStage = "NONE";
            resultCode = "NONE";
            long remaining = startupDeadline - System.currentTimeMillis();
            if (remaining < 1000) {
                resultCode = "STARTUP_BUDGET_EXHAUSTED";
                throw error("DIRECT_RECORDING_START_FAILED");
            }
            var ready = flows.executeRecording(run, SCOPE, "recording:" + id, "ready", task, null,
                    deadline, remaining, stopping::get);
            workerStage = startupStage(ready.stage());
            resultCode = startupResultCode(ready.failureKind());
            if (!ready.passed()) throw error("DIRECT_RECORDING_START_FAILED");
            phase = "TAKE";
            workerStage = "NONE";
            resultCode = "NONE";
            var taken = runtime.command(owner, id, client, SCOPE, new BrowserWorkspaceCommand(UUID.randomUUID().toString(), "take", null));
            resultCode = startupResultCode(taken.reply().error());
            if (taken.reply().error() != null) throw error("DIRECT_RECORDING_START_FAILED");
            phase = "FINALIZE";
            var started = update(owner, id, client, "started", null);
            synchronized (active) { active.put(run, new Active(owner, id, false, createRequest == null ? 0 : started.revision())); }
            return started;
        } catch (RuntimeException failure) {
            String exceptionCode = failure instanceof org.springframework.web.server.ResponseStatusException status
                    ? status.getReason() : failure.getMessage();
            LOG.warn("Direct recording startup rejected: phase={}, workerStage={}, resultCode={}, exceptionCode={}",
                    phase, workerStage, resultCode, startupResultCode(exceptionCode));
            boolean cleaned = flows.closeScope(run, SCOPE);
            synchronized (active) {
                if (cleaned) active.remove(run);
                else active.put(run, new Active(owner, id, false, 0));
            }
            return update(owner, id, client, "interrupted", cleaned ? startupCode(failure, managed, resultCode) : "DIRECT_RECORDING_CLEANUP_PENDING");
        }
    }

    // Only fixed literals cross this diagnostic boundary; never include exception text or target data.
    private static String startupStage(String value) {
        if (value == null || value.isEmpty()) return "NONE";
        return Set.of("PRECHECK", "BROWSER_START", "NAVIGATION", "MODEL_CONFIG", "MODEL_REQUEST_BUDGET",
                "STEP", "ASSERTION", "LOGIN", "AGENT_START", "COMPLETE", "TIMEOUT", "CANCELLED",
                "WORKER_START", "RESULT", "UNKNOWN").contains(value) ? value : "OTHER";
    }

    private static String startupResultCode(String value) {
        if (value == null || value.isEmpty()) return "NONE";
        if (value.matches("NAVIGATION_ERR_[A-Z_]{1,64}")) return "PAGE_LOAD_FAILED";
        return Set.of("DIRECT_RECORDING_START_FAILED", "RUNTIME_FAILURE", "RUNTIME_TIMEOUT", "RUNTIME_CANCELLED",
                "RUNTIME_UNAVAILABLE", "RUNTIME_DISABLED", "WORKER_MISSING", "NODE_MISSING", "WORKER_PROTOCOL_ERROR",
                "INVALID_TARGET_URL", "PAGE_LOAD_FAILED", "PAGE_READY_TIMEOUT", "BROWSER_FLOW_INVALID", "BROWSER_SCOPE_BUSY",
                "TARGET_NOT_ALLOWED", "TARGET_RESOLUTION_FAILURE", "TARGET_ADDRESS_FORBIDDEN", "RUNTIME_POLICY_INVALID",
                "NAVIGATION_FAILURE", "BROWSER_FLOW_PROTOCOL_ERROR", "DOMAIN_UNVERIFIED", "DOMAIN_INVALID", "DOMAIN_STALE",
                "DOMAIN_APPLY_FAILED", "BROWSER_EGRESS_REQUIRED", "BROWSER_DOMAIN_EGRESS_UNVERIFIED",
                "BROWSER_DOMAIN_APPLY_UNCONFIRMED", "BROWSER_DOMAIN_STARTUP_TIMEOUT", "BROWSER_DOMAIN_PERMANENT_DENY",
                "BROWSER_DOMAIN_POLICY_CONFLICT", "BROWSER_TARGET_AUTHORIZATION_REQUIRED", "BROWSER_TARGET_HARD_DENY",
                "BROWSER_TARGET_DNS_UNRESOLVED", "BROWSER_TARGET_LIMIT", "BROWSER_TARGET_WEBSOCKET_UNSUPPORTED",
                "BROWSER_TARGET_POLICY_CONFLICT", "BROWSER_TARGET_REALM_CHANGED", "WORKSPACE_UNAVAILABLE",
                "REMOTE_UNAVAILABLE", "SENSITIVE", "BUSY", "ACTION_UNCONFIRMED", "HUMAN_CONTROL_REQUIRED",
                "TRANSPORT_MISMATCH", "MANUAL_ONLY", "INVALID_WORKSPACE_COMMAND").contains(value) ? value : "OTHER";
    }

    private static String startupCode(RuntimeException failure, boolean managed, String resultCode) {
        String code = failure instanceof org.springframework.web.server.ResponseStatusException status ? status.getReason() : failure.getMessage();
        if ("BROWSER_SCOPE_BUSY".equals(code)) return code;
        if (!managed) return "DIRECT_RECORDING_START_FAILED";
        if (BrowserTargetPolicy.isFailureCode(code)) return code;
        if (BrowserTargetPolicy.isFailureCode(resultCode)) return resultCode;
        if ("DIRECT_RECORDING_START_FAILED".equals(code) && Set.of("PAGE_LOAD_FAILED", "NAVIGATION_FAILURE").contains(resultCode)) {
            return "PAGE_LOAD_FAILED";
        }
        return switch (code == null ? "" : code) {
            case "BROWSER_DOMAIN_PERMANENT_DENY" -> "BROWSER_DOMAIN_PERMANENT_DENY";
            case "BROWSER_DOMAIN_POLICY_CONFLICT" -> "BROWSER_DOMAIN_POLICY_CONFLICT";
            case "DOMAIN_UNVERIFIED", "BROWSER_EGRESS_REQUIRED", "BROWSER_DOMAIN_EGRESS_UNVERIFIED" -> "BROWSER_DOMAIN_EGRESS_UNVERIFIED";
            case "DOMAIN_APPLY_FAILED", "DOMAIN_INVALID", "DOMAIN_STALE", "BROWSER_DOMAIN_APPLY_UNCONFIRMED" -> "BROWSER_DOMAIN_APPLY_UNCONFIRMED";
            case "BROWSER_DOMAIN_STARTUP_TIMEOUT" -> "BROWSER_DOMAIN_STARTUP_TIMEOUT";
            default -> "BROWSER_DOMAIN_START_FAILED";
        };
    }

    public InspectionRecordingStore.View get(InspectionRecordingStore.Owner owner, String id) {
        return runtime.exclusive(id, () -> {
            var current = runtime.checkpoint(owner, id);
            var recording = InspectionRecordingStore.content(current).getAsJsonObject("recording");
            if (!recording.has("direct")) return InspectionRecordingStore.view(current);
            String state = recording.getAsJsonObject("direct").get("state").getAsString();
            String run = InspectionRecordingDraft.text(recording, "runId");
            Active opening;
            synchronized (active) { opening = active.get(run); }
            if (opening != null && opening.starting()) return InspectionRecordingStore.view(current);
            String errorCode = recording.has("errorCode") ? recording.get("errorCode").getAsString() : "";
            boolean pending = "DIRECT_RECORDING_CLEANUP_PENDING".equals(errorCode)
                    || "interrupted".equals(state) && "DIRECT_RECORDING_EXPIRED".equals(errorCode);
            boolean expired = expired(recording);
            if ((!Set.of("starting", "started").contains(state) && !pending) || !expired && !flows.workspaces(run).isEmpty()) {
                // Older records identify the bootstrap writer by their original create request.
                boolean initialClaim = "started".equals(state) && (opening == null
                        ? run.equals(identity(owner, "browser", current.editorSessionId())) : opening.firstClaimRevision() == current.revision());
                return InspectionRecordingStore.view(current, initialClaim);
            }
            boolean cleaned = flows.closeScope(run, SCOPE);
            if (cleaned) synchronized (active) { active.remove(run); }
            return recordings.update(owner, id, current.editorSessionId(), value -> {
                value.getAsJsonObject("direct").addProperty("state", cleaned ? "closed" : "interrupted");
                if (expired) {
                    if (!Set.of("returned", "imported").contains(InspectionRecordingDraft.text(value, "phase"))) value.addProperty("phase", "interrupted");
                    value.addProperty("errorCode", "DIRECT_RECORDING_EXPIRED");
                    return;
                }
                if ("recording".equals(InspectionRecordingDraft.text(value, "phase")) || "starting".equals(state)) {
                    value.addProperty("phase", "interrupted");
                    value.addProperty("errorCode", "WORKSPACE_CLOSED");
                }
                if (!cleaned) value.addProperty("errorCode", "DIRECT_RECORDING_CLEANUP_PENDING");
                else if (pending) value.addProperty("errorCode", "WORKSPACE_CLOSED");
            });
        });
    }

    public InspectionRecordingStore.View close(InspectionRecordingStore.Owner owner, String id, String client, int revision) {
        return runtime.exclusive(id, () -> closeLocked(owner, id, client, revision));
    }

    private InspectionRecordingStore.View closeLocked(InspectionRecordingStore.Owner owner, String id, String client, int revision) {
        runtime.checkpoint(owner, id);
        var current = recordings.document(owner, id, client);
        JsonObject recording = InspectionRecordingStore.content(current).getAsJsonObject("recording");
        if (!recording.has("direct")) throw error("INVALID_DIRECT_RECORDING");
        if ("closed".equals(recording.getAsJsonObject("direct").get("state").getAsString())) return InspectionRecordingStore.view(current);
        InspectionRecordingStore.revision(current, revision);
        if (expired(recording)) return get(owner, id);
        String run = InspectionRecordingDraft.text(recording, "runId");
        if ("recording".equals(InspectionRecordingDraft.text(recording, "phase"))) {
            try { runtime.command(owner, id, client, SCOPE, new BrowserWorkspaceCommand(UUID.randomUUID().toString(), "stop", null)); }
            catch (InspectionBrowserFlows.WorkspaceException unavailable) {
                if (!flows.workspaces(run).isEmpty()) throw unavailable;
            }
        }
        boolean sealed = properties.managedRecordingEgress();
        boolean cleaned;
        try { cleaned = sealed ? flows.closeRecordingScope(run, SCOPE, id) : flows.closeScope(run, SCOPE); }
        catch (RuntimeException incomplete) {
            update(owner, id, client, "interrupted", "BROWSER_TARGET_RECORDING_PROVENANCE_INCOMPLETE");
            throw incomplete;
        }
        if (!cleaned) {
            update(owner, id, client, "interrupted", "DIRECT_RECORDING_CLEANUP_PENDING");
            throw error("DIRECT_RECORDING_CLEANUP_PENDING");
        }
        synchronized (active) { active.remove(run); }
        return recordings.update(owner, id, client, value -> {
            value.getAsJsonObject("direct").addProperty("state", "closed");
            value.getAsJsonObject("direct").addProperty("provenanceComplete", sealed);
            value.getAsJsonObject("direct").addProperty("provenanceRunId", run);
            if ("recording".equals(InspectionRecordingDraft.text(value, "phase"))) {
                value.addProperty("phase", "interrupted");
                value.addProperty("errorCode", "WORKSPACE_CLOSED");
            }
        });
    }

    private InspectionRecordingStore.View update(InspectionRecordingStore.Owner owner, String id, String client,
            String state, String failure) {
        return recordings.update(owner, id, client, value -> {
            value.getAsJsonObject("direct").addProperty("state", state);
            if ("closed".equals(state) && "recording".equals(InspectionRecordingDraft.text(value, "phase"))) {
                value.addProperty("phase", "interrupted");
                value.addProperty("errorCode", "WORKSPACE_CLOSED");
            }
            if (failure != null) {
                value.addProperty("phase", "interrupted");
                value.addProperty("errorCode", failure);
            }
        });
    }

    private static boolean expired(JsonObject recording) {
        var direct = recording.getAsJsonObject("direct");
        return direct.has("expiresAt") && direct.get("expiresAt").getAsLong() <= System.currentTimeMillis()
                && (Set.of("starting", "started").contains(direct.get("state").getAsString())
                || recording.has("errorCode") && "DIRECT_RECORDING_EXPIRED".equals(recording.get("errorCode").getAsString()));
    }

    private static String identity(InspectionRecordingStore.Owner owner, String kind, String request) {
        return UUID.nameUUIDFromBytes((InspectionRecordingStore.namespace(owner) + ":" + kind + ":" + request)
                .getBytes(StandardCharsets.UTF_8)).toString();
    }

    private static void validate(Start input) {
        if (input == null) throw error("INVALID_DIRECT_RECORDING");
        InspectionRecordingDraft.uuid(input.requestId());
        if (input.clientId() != null) {
            InspectionRecordingDraft.uuid(input.clientId());
            if (input.clientId().equals(input.requestId())) throw error("INVALID_DIRECT_RECORDING");
        }
        if (!CommonConstants.MAIN_COLLECTOR_NODE.equals(input.collectorIdentity())) throw error("DIRECT_RECORDING_COLLECTOR_UNAVAILABLE");
        if (!BrowserSemanticSteps.validRecordingTarget(input.targetUrl())) throw error("INVALID_DIRECT_RECORDING_TARGET");
        InspectionEditorCheckpointStore.validate(input.editorJson());
        JsonObject editor = InspectionWorkflowStore.object(input.editorJson());
        if (editor.has("recording")) throw error("INVALID_DIRECT_RECORDING");
        int opens = 0;
        for (var item : editor.getAsJsonObject("canvas").getAsJsonArray("nodes")) {
            if (!item.isJsonObject()) throw error("INVALID_DIRECT_RECORDING_SOURCE");
            var node = item.getAsJsonObject();
            if (!"openPage".equals(InspectionRecordingDraft.text(node, "type"))) continue;
            opens++;
            if (!node.has("data") || !node.get("data").isJsonObject()) throw error("INVALID_DIRECT_RECORDING_SOURCE");
            if (!input.targetUrl().equals(InspectionRecordingDraft.text(node.getAsJsonObject("data"), "targetUrl"))) {
                throw error("INVALID_DIRECT_RECORDING_TARGET");
            }
        }
        if (opens != 1) throw error("INVALID_DIRECT_RECORDING_SOURCE");
    }

    @PreDestroy
    public void shutdown() {
        stopping.set(true);
        Map<String, Active> owned;
        synchronized (active) { owned = Map.copyOf(active); }
        for (var entry : owned.entrySet()) {
            boolean released;
            try { released = flows.close(entry.getKey()); }
            catch (RuntimeException unavailable) { released = false; }
            boolean cleaned = released;
            var value = entry.getValue();
            try {
                runtime.exclusive(value.id(), () -> {
                    var current = runtime.checkpoint(value.owner(), value.id());
                    return update(value.owner(), value.id(), current.editorSessionId(), cleaned ? "closed" : "interrupted",
                            cleaned ? null : "DIRECT_RECORDING_CLEANUP_PENDING");
                });
            } catch (RuntimeException unavailable) { /* Other owned scopes still require cleanup if a checkpoint was retired. */ }
        }
        synchronized (active) { active.clear(); }
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay = 5000)
    public void reconcileInactive() {
        if (stopping.get()) return;
        List<Active> owned;
        synchronized (active) { owned = List.copyOf(active.values()); }
        for (var value : owned) {
            if (value.starting()) continue;
            try { get(value.owner(), value.id()); }
            catch (RuntimeException unavailable) { /* A concurrent document retirement must not block another scope. */ }
        }
    }

    private record Active(InspectionRecordingStore.Owner owner, String id, boolean starting, int firstClaimRevision) { }

    /** Only actual Collector readiness is returned; unavailable remote runtimes are never selectable. */
    public record Executor(String collectorIdentity, boolean ready, String reasonCode) { }

    /** A bounded incomplete editor snapshot; no credentials or generated workflow are required. */
    public record Start(String requestId, String targetUrl, String collectorIdentity, String editorJson, String clientId) {
        public Start(String requestId, String targetUrl, String collectorIdentity, String editorJson) {
            this(requestId, targetUrl, collectorIdentity, editorJson, null);
        }

        @Override public String toString() { return "DirectRecordingStart[redacted]"; }
    }

    /** An explicit, idempotent request opens a new browser only after the old owned scope is closed. */
    public record Restart(String requestId, String clientId, int expectedRevision) { }
}
