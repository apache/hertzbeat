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

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import org.apache.hertzbeat.collector.runtime.browser.BrowserPageCommand;
import org.apache.hertzbeat.collector.runtime.browser.BrowserPageReply;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDirectRecordingIdentity;
import org.springframework.stereotype.Service;

/** A document can be transferred without releasing the private executor lease or continuing the workflow. */
@Service
public class InspectionRecordingRuntime {
    private static final Gson JSON = new Gson();
    private final InspectionRecordingStore store;
    private final InspectionBrowserFlows flows;
    private final Object[] locks = new Object[32];
    private final Map<String, Binding> bindings = new HashMap<>();

    public InspectionRecordingRuntime(InspectionRecordingStore store, InspectionBrowserFlows flows) {
        this.store = store;
        this.flows = flows;
        Arrays.setAll(locks, index -> new Object());
    }

    /** Resolves only the current server binding under the document writer fence. */
    public <T> T withDomainSession(InspectionRecordingStore.Owner owner, String id, String client,
            java.util.function.Function<InspectionBrowserFlows.DomainAccess, T> action) {
        return locked(id, () -> {
            InspectionRecordingDraft.uuid(client);
            var current = store.document(owner, id, client);
            var recording = InspectionRecordingStore.content(current).getAsJsonObject("recording");
            var binding = currentBinding(id, recording);
            // Only this seam takes the document fence. Domain permission callbacks check the already-resolved lease.
            return action.apply(flows.domain(binding.run, binding.scope, owner, binding.executorClient));
        });
    }

    /** Polls and raw input share the document writer fence, without a checkpoint or an input replay cache. */
    public BrowserPageReply page(InspectionRecordingStore.Owner owner, String id, String client, String scope, BrowserPageCommand command) {
        return locked(id, () -> {
            var recording = InspectionRecordingStore.content(store.document(owner, id, client)).getAsJsonObject("recording");
            if (!BrowserDirectRecordingIdentity.TARGET.equals(scope) || !scope.equals(InspectionRecordingDraft.text(recording, "scope"))) {
                throw error("RECORDING_SCOPE_CONFLICT");
            }
            if (!recording.has("direct") || !"started".equals(InspectionRecordingDraft.text(recording.getAsJsonObject("direct"), "state"))) {
                throw new InspectionBrowserFlows.WorkspaceException(410, "WORKSPACE_CLOSED");
            }
            if (command.picksAssertion() && !InspectionRecordingDraft.canReviewAssertion(recording)) {
                throw error("RECORDING_DRAFT_CONFLICT");
            }
            var binding = currentBinding(id, recording);
            flows.requireNamespaceOwner(binding.run, scope, owner);
            return flows.domain(binding.run, scope, owner, binding.executorClient).page(id, command);
        });
    }

    private Binding currentBinding(String id, JsonObject recording) {
        Binding binding;
        synchronized (bindings) { binding = bindings.get(id); }
        if (binding == null || binding.pending != null
                || !binding.run.equals(InspectionRecordingDraft.text(recording, "runId"))
                || !binding.scope.equals(InspectionRecordingDraft.text(recording, "scope"))) {
            throw new InspectionBrowserFlows.WorkspaceException(410, "BROWSER_DOMAIN_SESSION_CLOSED");
        }
        return binding;
    }

    public InspectionRecordingStore.View claim(InspectionRecordingStore.Owner owner, String id, int revision, String client) {
        return locked(id, () -> {
            InspectionRecordingDraft.uuid(client);
            var current = checkpoint(owner, id);
            InspectionRecordingStore.revision(current, revision);
            if (current.editorSessionId().equals(client)) return store.claim(owner, id, revision, client);
            var recording = InspectionRecordingStore.content(current).getAsJsonObject("recording");
            String scope = InspectionRecordingDraft.text(recording, "scope");
            Binding binding;
            synchronized (bindings) { binding = bindings.get(id); }
            String run = InspectionRecordingDraft.text(recording, "runId");
            var replacement = new Binding(run, scope);
            boolean capturing = "recording".equals(InspectionRecordingDraft.text(recording, "phase"));
            boolean owned = flows.namespace(run, scope);
            if (owned) flows.requireNamespaceOwner(run, scope, owner);
            var handoff = owned && capturing && binding != null && BrowserDirectRecordingIdentity.TARGET.equals(scope)
                    ? flows.reattachRecording(id, run, scope, owner, binding.executorClient, replacement.executorClient,
                            reply -> checkpointHandoff(owner, current, reply)) : null;
            int claimRevision = handoff == null ? revision : handoff.revision();
            if (handoff != null && handoff.writer() != null) {
                InspectionRecordingStore.View claimed;
                try { claimed = store.claim(owner, id, claimRevision, client); }
                catch (RuntimeException writeFailed) {
                    // Retire the new input generation if the document writer could not be committed.
                    try { handoff.writer().failClosed(); }
                    catch (RuntimeException cleanupFailed) { writeFailed.addSuppressed(cleanupFailed); }
                    throw writeFailed;
                }
                synchronized (bindings) { bindings.put(id, replacement); }
                return claimed;
            }
            BrowserWorkspaceReply reply = scope.isEmpty() ? new BrowserWorkspaceReply(null, List.of())
                    : flows.prepareDocumentClaim(run, scope, owner.principal(),
                            binding == null ? null : binding.executorClient, replacement.executorClient, capturing);
            if (reply.error() != null) {
                if (!reply.steps().isEmpty() || reply.recordingAuthentication() != null) {
                    var confirmed = binding == null ? replacement : binding;
                    String action = "WORKSPACE_BUSY".equals(reply.error()) || "WORKSPACE_BUSY".equals(reply.recordingError()) ? "stop" : "transfer";
                    confirmed.pending = new Pending(UUID.randomUUID().toString(), action, reply, false);
                    synchronized (bindings) { bindings.put(id, confirmed); }
                    reconcile(owner, id, current.editorSessionId(), confirmed);
                }
                throw new InspectionBrowserFlows.WorkspaceException(409, reply.error());
            }
            if (!scope.isEmpty()) {
                if (capturing) replacement.pending = new Pending(UUID.randomUUID().toString(), "transfer", reply, false);
                synchronized (bindings) { bindings.put(id, replacement); }
            }
            var confirmed = capturing ? JSON.toJsonTree(reply.steps()).getAsJsonArray() : null;
            var claimed = reply.recordingAuthentication() == null ? store.claim(owner, id, claimRevision, client, confirmed)
                    : store.claim(owner, id, claimRevision, client, confirmed, capturing ? reply.recordingAuthentication() : null);
            replacement.pending = null;
            if (scope.isEmpty() || !flows.workspaces(run).contains(scope)) resetBinding(id);
            return claimed;
        });
    }

    private int checkpointHandoff(InspectionRecordingStore.Owner owner, InspectionEditorCheckpointStore.Checkpoint current,
            BrowserWorkspaceReply reply) {
        if (reply.steps().isEmpty() && reply.recordingAuthentication() == null) return current.revision();
        return store.update(owner, current.id(), current.editorSessionId(), current.revision(), recording -> {
            if (!reply.steps().isEmpty()) recording.add("captureSteps", JSON.toJsonTree(reply.steps()));
            InspectionRecordingAuthentication.capture(recording, reply);
        }).revision();
    }

    public InspectionRecordingStore.View edit(InspectionRecordingStore.Owner owner, String id, InspectionRecordingStore.Edit write) {
        return locked(id, () -> {
            checkpoint(owner, id);
            return store.edit(owner, id, write);
        });
    }

    public InspectionRecordingStore.View assertion(InspectionRecordingStore.Owner owner, String id, InspectionRecordingStore.Assertion write) {
        return locked(id, () -> {
            checkpoint(owner, id);
            return store.assertion(owner, id, write);
        });
    }

    public InspectionRecordingStore.View ready(InspectionRecordingStore.Owner owner, String id, int revision, String client) {
        return locked(id, () -> {
            checkpoint(owner, id);
            return store.ready(owner, id, revision, client);
        });
    }

    public InspectionRecordingStore.View reopen(InspectionRecordingStore.Owner owner, String id, int revision, String client) {
        return locked(id, () -> {
            checkpoint(owner, id);
            return store.reopen(owner, id, revision, client);
        });
    }

    public InspectionRecordingStore.View acknowledge(InspectionRecordingStore.Owner owner, String id, String returnId, String checkpointId) {
        return locked(id, () -> {
            checkpoint(owner, id);
            return store.acknowledge(owner, id, returnId, checkpointId);
        });
    }

    public InspectionRecordingStore.View interrupt(InspectionRecordingStore.Owner owner, String id, int revision, String client) {
        return locked(id, () -> {
            var current = store.document(owner, id, client);
            InspectionRecordingStore.revision(current, revision);
            var recording = InspectionRecordingStore.content(current).getAsJsonObject("recording");
            var phase = InspectionRecordingDraft.text(recording, "phase");
            var direct = recording.getAsJsonObject("direct");
            boolean closed = direct != null && "closed".equals(InspectionRecordingDraft.text(direct, "state"));
            if (Set.of("returned", "imported").contains(phase) || closed && Set.of("idle", "review").contains(phase)) {
                return InspectionRecordingStore.view(current);
            }
            reconcileExisting(owner, id, client);
            Binding binding;
            synchronized (bindings) { binding = bindings.get(id); }
            if (binding != null) {
                try {
                    var stop = new BrowserWorkspaceCommand(UUID.randomUUID().toString(), "stop", null);
                    var reply = flows.namespace(binding.run, binding.scope) ? flows.workspaceOwned(binding.run, binding.scope, owner, binding.executorClient, stop)
                            : flows.workspace(binding.run, binding.scope, owner.principal(), binding.executorClient, stop);
                    if (!reply.steps().isEmpty()) store.update(owner, id, client,
                            value -> {
                                value.add("captureSteps", JSON.toJsonTree(reply.steps()));
                                InspectionRecordingAuthentication.capture(value, reply);
                            });
                }
                catch (InspectionBrowserFlows.WorkspaceException unavailable) { /* A closed scope still retains its reviewed draft. */ }
            }
            interrupt(owner, id, client, "WORKSPACE_RECORDING_INCOMPLETE");
            return store.get(owner, id);
        });
    }

    public List<String> scopes(InspectionRecordingStore.Owner owner, String id) {
        var draft = checkpoint(owner, id);
        var recording = InspectionRecordingStore.content(draft).getAsJsonObject("recording");
        return flows.recordingWorkspaces(InspectionRecordingDraft.text(recording, "runId"), draft.id(), owner);
    }

    public Result command(InspectionRecordingStore.Owner owner, String id, String client, String scope, BrowserWorkspaceCommand command) {
        return locked(id, () -> dispatch(owner, id, client, scope, command));
    }

    private Result dispatch(InspectionRecordingStore.Owner owner, String id, String client, String scope, BrowserWorkspaceCommand command) {
        var draft = store.document(owner, id, client);
        if (reconcileExisting(owner, id, client)) draft = store.document(owner, id, client);
        JsonObject recording = InspectionRecordingStore.content(draft).getAsJsonObject("recording");
        String run = InspectionRecordingDraft.text(recording, "runId");
        String phase = InspectionRecordingDraft.text(recording, "phase");
        if (scope == null || !scope.matches("[A-Za-z0-9:_-]{1,200}")) throw error("INVALID_RECORDING_SCOPE");
        String previousScope = InspectionRecordingDraft.text(recording, "scope");
        if (!previousScope.isEmpty() && !previousScope.equals(scope)) throw error("RECORDING_SCOPE_CONFLICT");
        if (Set.of("returned", "imported").contains(phase) && Set.of("record", "stop", "captureOrigin").contains(command.action())
                || "recording".equals(phase) && Set.of("release", "resume").contains(command.action())) throw error("RECORDING_DRAFT_CONFLICT");
        if ("captureOrigin".equals(command.action()) && !"recording".equals(phase)) throw error("RECORDING_DRAFT_CONFLICT");
        if ("record".equals(command.action()) && Boolean.TRUE.equals(command.originAware())) {
            // A new origin-bound capture must not make a retained legacy draft uneditable on cancellation.
            for (var step : recording.getAsJsonArray("steps")) {
                if (org.apache.hertzbeat.collector.runtime.browser.BrowserSemanticSteps.parse(step.getAsJsonObject(), true).sourceOrigin() == null) {
                    throw error("RECORDING_LEGACY_DRAFT_CONFLICT");
                }
            }
        }
        if ("record".equals(command.action()) && recording.has("authentication")) {
            throw error("RECORDING_AUTHENTICATION_RESTART_REQUIRED");
        }
        Binding binding = binding(id, run, scope);
        reconcile(owner, id, client, binding);
        if (flows.namespace(run, scope)) flows.requireNamespaceOwner(run, scope, owner);
        byte[] fingerprint = fingerprint(command);
        if (command.id().equals(binding.lastId)) {
            if (!MessageDigest.isEqual(fingerprint, binding.fingerprint)) throw error("RECORDING_COMMAND_CONFLICT");
            if (!flows.workspaces(run).contains(scope)) {
                if ("recording".equals(phase)) interrupt(owner, id, client, "WORKSPACE_CLOSED");
                throw new InspectionBrowserFlows.WorkspaceException(410, "WORKSPACE_CLOSED");
            }
            return new Result(binding.reply, store.get(owner, id));
        }
        BrowserWorkspaceReply reply;
        try {
            reply = flows.namespace(run, scope) ? flows.workspaceOwned(run, scope, owner, binding.executorClient, command)
                    : flows.workspace(run, scope, owner.principal(), binding.executorClient, command);
        }
        catch (InspectionBrowserFlows.WorkspaceException unavailable) {
            if ("recording".equals(phase) && unavailable.status() != 409) interrupt(owner, id, client, unavailable.getMessage());
            throw unavailable;
        }
        binding.lastId = command.id();
        binding.fingerprint = fingerprint;
        binding.reply = reply;
        binding.pending = new Pending(command.id(), command.action(), reply, Boolean.TRUE.equals(command.originAware()));
        reconcile(owner, id, client, binding);
        return new Result(reply, store.get(owner, id));
    }

    private void reconcile(InspectionRecordingStore.Owner owner, String id, String client, Binding binding) {
        Pending pending = binding.pending;
        if (pending == null) return;
        store.update(owner, id, client, recording -> {
            if (pending.id.equals(recording.has("lastCommandId") ? recording.get("lastCommandId").getAsString() : "")) return;
            if (pending.reply.error() == null && "take".equals(pending.action)) recording.addProperty("scope", binding.scope);
            apply(recording, pending);
            recording.addProperty("lastCommandId", pending.id);
        });
        binding.pending = null;
    }

    private static void apply(JsonObject recording, Pending pending) {
        if ("transfer".equals(pending.action)) {
            InspectionRecordingAuthentication.capture(recording, pending.reply);
            if (!pending.reply.steps().isEmpty()) recording.add("captureSteps", JSON.toJsonTree(pending.reply.steps()));
            recording.addProperty("phase", "interrupted");
            recording.addProperty("errorCode", pending.reply.error() == null ? "WORKSPACE_RECORDING_INCOMPLETE" : pending.reply.error());
            return;
        }
        String phase = InspectionRecordingDraft.text(recording, "phase");
        if (Set.of("record", "frame", "stop", "captureOrigin").contains(pending.action)) InspectionRecordingAuthentication.capture(recording, pending.reply);
        String failure = pending.reply.recordingError() == null ? pending.reply.error() : pending.reply.recordingError();
        if ("recording".equals(phase) && "WORKSPACE_BUSY".equals(failure) && !pending.reply.steps().isEmpty()) {
            recording.add("captureSteps", JSON.toJsonTree(pending.reply.steps()));
        }
        if ("recording".equals(phase) && failure != null && !Set.of("WORKSPACE_BUSY", "WORKSPACE_STALE_FRAME").contains(failure)
                && !("captureOrigin".equals(pending.action) && Set.of("WORKSPACE_COMMAND_REJECTED", "INVALID_WORKSPACE_COMMAND").contains(failure))) {
            recording.addProperty("phase", "interrupted");
            recording.addProperty("errorCode", failure);
        } else if (failure == null && "record".equals(pending.action)) {
            if (pending.originAware) recording.addProperty("originAware", true);
            recording.addProperty("phase", "recording");
            recording.add("captureSteps", new JsonArray());
            recording.remove("errorCode");
        } else if (failure == null && "stop".equals(pending.action) && "recording".equals(phase)) {
            recording.add("steps", JSON.toJsonTree(pending.reply.steps()));
            recording.add("captureSteps", new JsonArray());
            recording.addProperty("phase", pending.reply.steps().isEmpty() ? "idle" : "review");
        } else if (failure == null && Set.of("frame", "captureOrigin").contains(pending.action) && "recording".equals(phase)) {
            recording.add("captureSteps", JSON.toJsonTree(pending.reply.steps()));
        }
    }

    private void interrupt(InspectionRecordingStore.Owner owner, String id, String client, String code) {
        store.update(owner, id, client, recording -> {
            recording.addProperty("phase", "interrupted");
            recording.addProperty("errorCode", code);
        });
    }

    private Binding binding(String id, String run, String scope) {
        synchronized (bindings) {
            var existing = bindings.get(id);
            if (existing != null) {
                if (!existing.run.equals(run) || !existing.scope.equals(scope)) throw error("RECORDING_SCOPE_CONFLICT");
                return existing;
            }
            bindings.entrySet().removeIf(entry -> entry.getValue().pending == null
                    && !flows.workspaces(entry.getValue().run).contains(entry.getValue().scope));
            if (bindings.size() >= 8) throw error("RECORDING_RUNTIME_LIMIT");
            var created = new Binding(run, scope);
            bindings.put(id, created);
            return created;
        }
    }

    private <T> T locked(String id, Supplier<T> action) {
        InspectionRecordingDraft.uuid(id);
        synchronized (locks[Math.floorMod(id.hashCode(), locks.length)]) { return action.get(); }
    }

    <T> T exclusive(String id, Supplier<T> action) { return locked(id, action); }

    /** Keeps source provenance inspection atomic with normal record close/reopen/edit operations. */
    public <T> T authorizationSource(InspectionRecordingStore.Owner owner, String id, java.util.function.Function<JsonObject, T> action) {
        return locked(id, () -> action.apply(store.authorizationContent(owner, id)));
    }

    InspectionEditorCheckpointStore.Checkpoint checkpoint(InspectionRecordingStore.Owner owner, String id) {
        return locked(id, () -> {
            var current = store.internal(owner, id);
            return reconcileExisting(owner, id, current.editorSessionId()) ? store.internal(owner, id) : current;
        });
    }

    private boolean reconcileExisting(InspectionRecordingStore.Owner owner, String id, String client) {
        Binding binding;
        synchronized (bindings) { binding = bindings.get(id); }
        if (binding == null || binding.pending == null) return false;
        reconcile(owner, id, client, binding);
        return true;
    }

    void resetBinding(String id) { synchronized (bindings) { bindings.remove(id); } }

    private static byte[] fingerprint(BrowserWorkspaceCommand command) {
        try { return MessageDigest.getInstance("SHA-256").digest(JSON.toJson(command).getBytes(StandardCharsets.UTF_8)); }
        catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException("RECORDING_COMMAND_UNAVAILABLE"); }
    }

    /** Only this transient response includes an image; it is never written into a checkpoint. */
    public record Result(BrowserWorkspaceReply reply, InspectionRecordingStore.View draft) {
        @Override public String toString() { return "RecordingCommandResult[redacted]"; }
    }

    private record Pending(String id, String action, BrowserWorkspaceReply reply, boolean originAware) { }

    private static final class Binding {
        private final String executorClient = UUID.randomUUID().toString();
        private final String run;
        private final String scope;
        private String lastId;
        private byte[] fingerprint;
        private BrowserWorkspaceReply reply;
        private Pending pending;

        private Binding(String run, String scope) {
            this.run = run;
            this.scope = scope;
        }
    }
}
