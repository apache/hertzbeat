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
import com.google.gson.JsonParser;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import org.springframework.stereotype.Service;
import org.apache.hertzbeat.collector.runtime.browser.BrowserSemanticSteps;

/** Revisioned recording drafts reuse private checkpoints; public views never reveal document/control identities. */
@Service
public class InspectionRecordingStore {
    private final InspectionEditorCheckpointStore checkpoints;
    private InspectionWorkflowStore workflows;
    private org.apache.hertzbeat.manager.credential.BrowserSessionStore browserSessions;
    private org.apache.hertzbeat.manager.credential.ManagedCredentialService managedCredentials;

    public InspectionRecordingStore(InspectionEditorCheckpointStore checkpoints) { this.checkpoints = checkpoints; }

    @org.springframework.beans.factory.annotation.Autowired
    public void setWorkflows(InspectionWorkflowStore workflows) { this.workflows = workflows; }

    @org.springframework.beans.factory.annotation.Autowired
    public void setBrowserSessions(org.apache.hertzbeat.manager.credential.BrowserSessionStore sessions) { browserSessions = sessions; }

    @org.springframework.beans.factory.annotation.Autowired
    public void setManagedCredentials(org.apache.hertzbeat.manager.credential.ManagedCredentialService credentials) {
        managedCredentials = credentials;
    }

    /** Explicitly links metadata only. Credential creation and target authorization remain separate operations. */
    public View attachCredential(Owner owner, String id, Credential write) {
        if (write == null) throw error("INVALID_RECORDING_CREDENTIAL");
        InspectionRecordingDraft.uuid(write.clientId());
        var current = document(owner, id, write.clientId());
        revision(current, write.expectedRevision());
        var content = content(current);
        var recording = content.getAsJsonObject("recording");
        var auth = recording.getAsJsonObject("authentication");
        boolean live = InspectionRecordingAuthentication.liveDirect(recording);
        if (!live && (!Set.of("idle", "review", "interrupted").contains(string(recording, "phase")) || auth == null)
                || auth != null && (!Set.of("pending", "complete").contains(string(auth, "state"))
                || auth.has("sessionId") || auth.has("credentialRef"))) throw error("RECORDING_AUTHENTICATION_REQUIRED");
        var linked = new JsonObject();
        linked.addProperty("state", "configured");
        linked.addProperty("afterStep", auth == null ? recording.getAsJsonArray("captureSteps").size()
                : InspectionRecordingAuthentication.integer(auth, "afterStep"));
        if (auth != null && auth.has("actions")) linked.add("actions", auth.get("actions").deepCopy());
        linked.addProperty("credentialRef", write.credentialRef());
        linked.addProperty("credentialBindingRef", write.credentialBindingRef() == null ? "" : write.credentialBindingRef());
        linked.addProperty("readyText", write.readyText());
        linked.addProperty("loginMode", write.loginMode());
        linked.addProperty("usernameLabel", write.usernameLabel() == null ? "" : write.usernameLabel());
        linked.addProperty("passwordLabel", write.passwordLabel() == null ? "" : write.passwordLabel());
        linked.addProperty("submitLabel", write.submitLabel() == null ? "" : write.submitLabel());
        recording.add("authentication", linked);
        if (!live) recording.addProperty("phase", "review");
        InspectionRecordingAuthentication.authorize(content, browserSessions, managedCredentials);
        return view(save(owner, current, write.clientId(), content));
    }

    /** Metadata-only credential association request. */
    public record Credential(String clientId, int expectedRevision, String credentialRef, String credentialBindingRef,
                             String readyText, String loginMode, String usernameLabel, String passwordLabel, String submitLabel) { }

    public View create(Owner owner, Create write) {
        if (write == null) throw error("INVALID_RECORDING_DRAFT");
        InspectionRecordingDraft.uuid(write.runId());
        var source = checkpoints.get(owner.principal(), write.sourceCheckpointId());
        if (source.revision() != write.sourceRevision()) throw error("RECORDING_DRAFT_CONFLICT");
        JsonObject content = InspectionWorkflowStore.object(source.editorJson());
        var recording = new JsonObject();
        recording.addProperty("sourceCheckpointId", source.id());
        recording.addProperty("sourceRevision", source.revision());
        recording.addProperty("runId", write.runId());
        recording.addProperty("scope", "");
        recording.addProperty("phase", "idle");
        recording.addProperty("targetNodeId", "");
        recording.add("steps", new com.google.gson.JsonArray());
        recording.add("captureSteps", new com.google.gson.JsonArray());
        content.add("recording", recording);
        return view(checkpoints.save(namespace(owner), new InspectionEditorCheckpointStore.Write(null, 0, null,
                write.requestId(), source.workflowId(), source.baseDraftVersion(), content.toString(), write.requestId())));
    }

    public View get(Owner owner, String id) { return view(internal(owner, id)); }

    /** Server-only provenance read; caller holds the recording runtime lock. */
    public JsonObject authorizationContent(Owner owner, String id) { return content(internal(owner, id)); }

    View createDirect(Owner owner, Create write, String editorJson, String target, String collector) {
        JsonObject content = InspectionWorkflowStore.object(editorJson);
        var recording = new JsonObject();
        recording.addProperty("sourceCheckpointId", write.sourceCheckpointId());
        recording.addProperty("sourceRevision", 1);
        recording.addProperty("runId", write.runId());
        recording.addProperty("scope", "");
        recording.addProperty("phase", "idle");
        recording.addProperty("targetNodeId", "");
        recording.add("steps", new com.google.gson.JsonArray());
        recording.add("captureSteps", new com.google.gson.JsonArray());
        var direct = new JsonObject();
        direct.addProperty("targetUrl", target);
        direct.addProperty("collectorIdentity", collector);
        direct.addProperty("state", "new");
        recording.add("direct", direct);
        content.add("recording", recording);
        return view(checkpoints.createForRecording(namespace(owner), new InspectionEditorCheckpointStore.Write(null, 0, null,
                write.requestId(), null, 0, content.toString(), write.requestId())));
    }

    public View claim(Owner owner, String id, int expectedRevision, String clientId) {
        return claim(owner, id, expectedRevision, clientId, null);
    }

    // Bind the live document writer in the same revision that moves the browser into startup.
    void beginDirect(Owner owner, String id, String expectedWriter, String writer, long deadline) {
        var current = document(owner, id, expectedWriter);
        update(owner, current, writer, recording -> {
            var direct = recording.getAsJsonObject("direct");
            direct.addProperty("state", "starting");
            direct.addProperty("provenanceComplete", false);
            direct.addProperty("expiresAt", deadline);
        });
    }

    View claim(Owner owner, String id, int expectedRevision, String clientId, com.google.gson.JsonArray confirmed) {
        return claim(owner, id, expectedRevision, clientId, confirmed, null);
    }

    View claim(Owner owner, String id, int expectedRevision, String clientId, com.google.gson.JsonArray confirmed,
               org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply.RecordingAuthentication authentication) {
        InspectionRecordingDraft.uuid(clientId);
        var current = internal(owner, id);
        revision(current, expectedRevision);
        var content = content(current);
        if (confirmed != null) {
            var recording = content.getAsJsonObject("recording");
            if (!confirmed.isEmpty()) recording.add("captureSteps", confirmed.deepCopy());
            InspectionRecordingAuthentication.capture(recording,
                    new org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply(null, java.util.List.of(), null,
                            null, null, null, null, authentication));
            recording.addProperty("phase", "interrupted");
            recording.addProperty("errorCode", "WORKSPACE_RECORDING_INCOMPLETE");
        }
        return view(save(owner, current, clientId, content));
    }

    public View edit(Owner owner, String id, Edit write) {
        var current = document(owner, id, write.clientId());
        revision(current, write.expectedRevision());
        JsonObject content = content(current);
        JsonObject recording = content.getAsJsonObject("recording");
        String phase = InspectionRecordingDraft.text(recording, "phase");
        if ("imported".equals(phase)) {
            throw error("RECORDING_DRAFT_CONFLICT");
        }
        if (!InspectionRecordingDraft.text(recording, "scope").equals(write.scope()) && !recording.getAsJsonArray("steps").isEmpty()) {
            throw error("RECORDING_SCOPE_CONFLICT");
        }
        var steps = JsonParser.parseString(write.stepsJson()).getAsJsonArray();
        boolean profileOnly = Set.of("recording", "returned").contains(phase);
        if (profileOnly && (write.replayProfileValue() == null || !steps.equals(recording.get("steps"))
                || !InspectionRecordingDraft.text(recording, "targetNodeId").equals(write.targetNodeId())
                || !InspectionRecordingDraft.text(recording, "scope").equals(write.scope()))) {
            throw error("RECORDING_DRAFT_CONFLICT");
        }
        if (write.replayProfileValue() != null && !recording.has("sourceReplayProfile")) {
            String original = InspectionReplayProfile.read(content);
            recording.addProperty("sourceReplayProfile", original == null ? "strict" : original);
        }
        InspectionReplayProfile.edit(content, write.replayProfileValue());
        if ("returned".equals(phase)) {
            recording.remove("returnId");
            recording.addProperty("phase", "review");
        }
        if (!profileOnly) editSteps(recording, write, steps);
        var saved = view(save(owner, current, write.clientId(), content));
        if (write.replayProfileValue() != null) {
            org.slf4j.LoggerFactory.getLogger(InspectionRecordingStore.class).info(
                    "Recording replay profile explicitly updated: recordingId={}, revision={}, profile={}",
                    id, saved.revision(), write.replayProfileValue());
        }
        return saved;
    }

    private static void editSteps(JsonObject recording, Edit write, com.google.gson.JsonArray steps) {
        InspectionRecordingDraft.steps(steps);
        if (recording.has("originAware") && recording.get("originAware").getAsBoolean()) {
            for (var step : steps) {
                if (BrowserSemanticSteps.parse(step.getAsJsonObject(), true).sourceOrigin() == null) {
                    throw error("BROWSER_REPLAY_UNSUPPORTED");
                }
            }
        }
        InspectionRecordingAuthentication.preservePrefix(recording, steps);
        recording.add("steps", steps);
        if (!InspectionRecordingDraft.text(recording, "targetNodeId").equals(write.targetNodeId())) {
            recording.remove("reviewAssertion");
        }
        recording.addProperty("targetNodeId", write.targetNodeId());
        recording.addProperty("scope", write.scope());
        recording.addProperty("phase", steps.isEmpty() && !InspectionRecordingAuthentication.loginOnly(recording) ? "idle" : "review");
        recording.remove("errorCode");
    }

    public View assertion(Owner owner, String id, Assertion write) {
        var current = document(owner, id, write.clientId());
        revision(current, write.expectedRevision());
        var content = content(current);
        var recording = content.getAsJsonObject("recording");
        if (!InspectionRecordingDraft.canReviewAssertion(recording)) throw error("RECORDING_DRAFT_CONFLICT");
        if (checkNode(content.getAsJsonObject("canvas"), write.targetNodeId()) == null) throw error("RECORDING_TARGET_REQUIRED");
        if (write.assertion() == null || !write.assertion().isObject() || write.assertion().size() > 3) {
            throw new IllegalArgumentException("INVALID_RECORDING_ASSERTION");
        }
        var assertion = JsonParser.parseString(write.assertion().toString()).getAsJsonObject();
        InspectionRecordingDraft.assertion(assertion);
        recording.addProperty("targetNodeId", write.targetNodeId());
        recording.add("reviewAssertion", assertion);
        return view(save(owner, current, write.clientId(), content));
    }

    private static JsonObject checkNode(JsonObject canvas, String id) {
        if (id == null || id.isBlank() || id.length() > 128) return null;
        JsonObject found = null;
        for (var item : canvas.getAsJsonArray("nodes")) {
            var node = item.getAsJsonObject();
            if (string(node, "id").equals(id)) {
                if (found != null || !"naturalCheck".equals(string(node, "type"))) return null;
                found = node;
            }
        }
        return found;
    }

    public View ready(Owner owner, String id, int expectedRevision, String clientId) {
        var current = document(owner, id, clientId);
        JsonObject content = content(current);
        JsonObject recording = content.getAsJsonObject("recording");
        requireReplaySupported(recording, content);
        if (recording.has("authentication")) InspectionRecordingAuthentication.authorize(content, browserSessions, managedCredentials);
        if ("returned".equals(InspectionRecordingDraft.text(recording, "phase"))) return view(current);
        revision(current, expectedRevision);
        String phase = InspectionRecordingDraft.text(recording, "phase");
        boolean returnable = recording.getAsJsonArray("steps").isEmpty()
                ? Set.of("idle", "review").contains(phase) && InspectionRecordingAuthentication.loginOnly(recording)
                : "review".equals(phase);
        if (!returnable) throw error("RECORDING_DRAFT_CONFLICT");
        String target = InspectionRecordingDraft.text(recording, "targetNodeId");
        if (checkNode(content.getAsJsonObject("canvas"), target) == null) throw error("RECORDING_TARGET_REQUIRED");
        recording.addProperty("returnId", UUID.randomUUID().toString());
        recording.addProperty("phase", "returned");
        return view(save(owner, current, clientId, content));
    }

    private static void requireReplaySupported(JsonObject recording, JsonObject targetContent) {
        String initialOrigin = recordingTargetOrigin(targetContent);
        String profile = InspectionReplayProfile.read(targetContent);
        for (var step : recording.getAsJsonArray("steps")) {
            var parsed = BrowserSemanticSteps.parse(step.getAsJsonObject(), true);
            if (!BrowserSemanticSteps.replaySupported(parsed, initialOrigin, profile)
                    || recording.has("originAware") && recording.get("originAware").getAsBoolean() && parsed.sourceOrigin() == null) {
                throw error("BROWSER_REPLAY_UNSUPPORTED");
            }
        }
    }

    private static String recordingTargetOrigin(JsonObject content) {
        try {
            String origin = null;
            boolean found = false;
            for (var item : content.getAsJsonObject("canvas").getAsJsonArray("nodes")) {
                var node = item.getAsJsonObject();
                if (!"openPage".equals(InspectionRecordingDraft.text(node, "type"))) continue;
                if (found) return null;
                found = true;
                origin = org.apache.hertzbeat.collector.runtime.browser.BrowserRecordingOrigin.fromTargetUrl(
                        string(node.getAsJsonObject("data"), "targetUrl"));
            }
            return origin;
        } catch (RuntimeException invalid) { return null; }
    }

    public View reopen(Owner owner, String id, int expectedRevision, String clientId) {
        var current = document(owner, id, clientId);
        revision(current, expectedRevision);
        JsonObject content = content(current);
        var recording = content.getAsJsonObject("recording");
        if (!"returned".equals(InspectionRecordingDraft.text(recording, "phase"))) throw error("RECORDING_DRAFT_CONFLICT");
        recording.remove("returnId");
        recording.addProperty("phase", "review");
        return view(save(owner, current, clientId, content));
    }

    public View acknowledge(Owner owner, String id, String returnId, String checkpointId) {
        return workflows == null ? acknowledgeLocked(owner, id, returnId, checkpointId)
                : workflows.exclusive(() -> acknowledgeLocked(owner, id, returnId, checkpointId));
    }

    private View acknowledgeLocked(Owner owner, String id, String returnId, String checkpointId) {
        var current = internal(owner, id);
        JsonObject content = content(current);
        var recording = content.getAsJsonObject("recording");
        if (!returnId.equals(recording.has("returnId") ? recording.get("returnId").getAsString() : "")) throw error("RECORDING_DRAFT_CONFLICT");
        if ("imported".equals(recording.get("phase").getAsString())) {
            if (!checkpointId.equals(recording.get("importedCheckpointId").getAsString())) throw error("RECORDING_DRAFT_CONFLICT");
            return view(current);
        }
        if (workflows != null && current.workflowId() != null && workflows.draft(current.workflowId()).draftVersion() != current.baseDraftVersion()) {
            throw error("RECORDING_DRAFT_CONFLICT");
        }
        if (!"returned".equals(recording.get("phase").getAsString())) throw error("RECORDING_DRAFT_CONFLICT");
        requireReplaySupported(recording, content);
        var imported = checkpoints.get(owner.principal(), checkpointId);
        if (!java.util.Objects.equals(imported.workflowId(), current.workflowId()) || imported.baseDraftVersion() != current.baseDraftVersion()) {
            throw error("RECORDING_DRAFT_CONFLICT");
        }
        var importedContent = content(imported);
        if (!java.util.Objects.equals(InspectionReplayProfile.read(content), InspectionReplayProfile.read(importedContent))) {
            throw error("RECORDING_DRAFT_CONFLICT");
        }
        requireReplaySupported(recording, importedContent);
        var canvas = importedContent.getAsJsonObject("canvas");
        boolean found = false;
        for (var item : canvas.getAsJsonArray("nodes")) {
            var node = item.getAsJsonObject();
            found |= ("recording-" + returnId).equals(InspectionRecordingDraft.text(node, "id"))
                    && "stepGroup".equals(InspectionRecordingDraft.text(node, "type"))
                    && matchingOperations(recording, node);
        }
        if (!found && !InspectionRecordingAuthentication.loginOnly(recording)) throw error("RECORDING_DRAFT_CONFLICT");
        if (recording.has("reviewAssertion")) {
            String target = InspectionRecordingDraft.text(recording, "targetNodeId");
            if (!matchesAssertion(checkNode(canvas, target), recording.getAsJsonObject("reviewAssertion"))
                    || found && !edge(canvas, "recording-" + returnId, target)) throw error("RECORDING_DRAFT_CONFLICT");
        }
        if (recording.has("authentication")) {
            InspectionRecordingAuthentication.authorize(content, browserSessions, managedCredentials);
            verifyAuthenticationImport(importedContent, recording, content, returnId);
        }
        recording.addProperty("phase", "imported");
        recording.addProperty("importedCheckpointId", checkpointId);
        return view(save(owner, current, current.editorSessionId(), content));
    }

    private static boolean matchesAssertion(JsonObject node, JsonObject expected) {
        if (node == null || !node.has("data") || !node.get("data").isJsonObject()) return false;
        var data = node.getAsJsonObject("data");
        String type = InspectionRecordingDraft.text(expected, "type");
        String mode = data.has("assertionMode") ? string(data, "assertionMode") : "assert";
        String field = "assert".equals(type) ? "prompt" : type;
        if (!type.equals(mode) || !string(data, field).strip().equals(InspectionRecordingDraft.text(expected, "target").strip())) return false;
        if (!"assertRequest".equals(type)) return true;
        if (expected.has("value")) return expected.get("value").equals(data.get("assertRequestStatus"));
        return !data.has("assertRequestStatus") || new com.google.gson.JsonPrimitive("").equals(data.get("assertRequestStatus"));
    }

    private static boolean matchingOperations(JsonObject recording, JsonObject node) {
        var operations = new com.google.gson.JsonArray();
        for (var item : InspectionRecordingAuthentication.importedSteps(recording)) {
            var operation = item.getAsJsonObject().deepCopy();
            operation.add("kind", operation.remove("type"));
            operations.add(operation);
        }
        return node.has("data") && node.getAsJsonObject("data").has("operations")
                && operations.equals(node.getAsJsonObject("data").get("operations"));
    }

    private static void verifyAuthenticationImport(JsonObject imported, JsonObject recording,
            JsonObject original, String returnId) {
        var canvas = imported.getAsJsonObject("canvas");
        JsonObject open = null;
        JsonObject login = null;
        int groups = 0;
        String group = "recording-" + returnId;
        for (var item : canvas.getAsJsonArray("nodes")) {
            var node = item.getAsJsonObject();
            String type = InspectionRecordingDraft.text(node, "type");
            if ("openPage".equals(type)) {
                if (open != null) throw error("RECORDING_DRAFT_CONFLICT");
                open = node;
            }
            if ("signIn".equals(type)) {
                if (login != null) throw error("RECORDING_DRAFT_CONFLICT");
                login = node;
            }
            if (group.equals(InspectionRecordingDraft.text(node, "id"))) groups++;
        }
        boolean loginOnly = InspectionRecordingAuthentication.loginOnly(recording);
        if (open == null || login == null || groups != (loginOnly ? 0 : 1)
                || !org.apache.hertzbeat.manager.credential.ManagedCredentialService.origin(InspectionRecordingAuthentication.target(original))
                .equals(org.apache.hertzbeat.manager.credential.ManagedCredentialService.origin(InspectionRecordingAuthentication.target(imported)))) throw error("RECORDING_DRAFT_CONFLICT");
        var data = login.getAsJsonObject("data");
        var auth = recording.getAsJsonObject("authentication");
        if (data == null || !string(auth, "readyText").equals(string(data, "readyText"))) throw error("RECORDING_DRAFT_CONFLICT");
        if (auth.has("credentialRef")) {
            if (!string(data, "sessionRef").isBlank()) throw error("RECORDING_DRAFT_CONFLICT");
            for (String field : Set.of("credentialRef", "credentialBindingRef", "loginMode", "usernameLabel", "passwordLabel", "submitLabel")) {
                if (!string(auth, field).equals(string(data, field))) throw error("RECORDING_DRAFT_CONFLICT");
            }
        } else if (!string(auth, "sessionId").equals(string(data, "sessionRef"))
                || !string(data, "credentialRef").isBlank() || !string(data, "credentialBindingRef").isBlank()) throw error("RECORDING_DRAFT_CONFLICT");
        String openId = InspectionRecordingDraft.text(open, "id");
        String loginId = InspectionRecordingDraft.text(login, "id");
        String check = InspectionRecordingDraft.text(recording, "targetNodeId");
        boolean checkExists = false;
        for (var item : canvas.getAsJsonArray("nodes")) {
            var node = item.getAsJsonObject();
            if (check.equals(string(node, "id")) && "naturalCheck".equals(string(node, "type"))) checkExists = true;
        }
        if (!checkExists || !edge(canvas, openId, loginId)
                || (loginOnly ? !reachable(canvas, loginId, check)
                : !reachable(canvas, loginId, group) || !edge(canvas, group, check))) throw error("RECORDING_DRAFT_CONFLICT");
        for (var item : canvas.getAsJsonArray("edges")) {
            var value = item.getAsJsonObject();
            if (loginId.equals(string(value, "targetNodeID")) && !openId.equals(string(value, "sourceNodeID"))) {
                throw error("RECORDING_DRAFT_CONFLICT");
            }
        }
    }

    private static boolean edge(JsonObject canvas, String from, String to) {
        for (var item : canvas.getAsJsonArray("edges")) {
            var value = item.getAsJsonObject();
            if (from.equals(string(value, "sourceNodeID")) && to.equals(string(value, "targetNodeID"))) return true;
        }
        return false;
    }

    private static boolean reachable(JsonObject canvas, String from, String to) {
        var pending = new java.util.ArrayDeque<String>();
        var visited = new java.util.HashSet<String>();
        pending.add(from);
        while (!pending.isEmpty()) {
            String node = pending.removeFirst();
            if (node.equals(to)) return true;
            if (!visited.add(node)) continue;
            for (var item : canvas.getAsJsonArray("edges")) {
                var value = item.getAsJsonObject();
                if (node.equals(string(value, "sourceNodeID"))) pending.add(string(value, "targetNodeID"));
            }
        }
        return false;
    }

    private static String string(JsonObject value, String key) {
        return value.has(key) && value.get(key).isJsonPrimitive() && value.getAsJsonPrimitive(key).isString()
                ? value.get(key).getAsString() : "";
    }

    View update(Owner owner, String id, String clientId, Consumer<JsonObject> mutate) {
        var current = document(owner, id, clientId);
        return update(owner, current, clientId, mutate);
    }

    private View update(Owner owner, InspectionEditorCheckpointStore.Checkpoint current, String clientId, Consumer<JsonObject> mutate) {
        JsonObject content = content(current);
        mutate.accept(content.getAsJsonObject("recording"));
        if (content.toString().equals(current.editorJson())) return view(current);
        return view(save(owner, current, clientId, content));
    }

    View update(Owner owner, String id, String clientId, int expectedRevision, Consumer<JsonObject> mutate) {
        var current = document(owner, id, clientId);
        revision(current, expectedRevision);
        return update(owner, current, clientId, mutate);
    }

    InspectionEditorCheckpointStore.Checkpoint document(Owner owner, String id, String clientId) {
        InspectionRecordingDraft.uuid(clientId);
        var current = internal(owner, id);
        if (!current.editorSessionId().equals(clientId)) throw error("RECORDING_DOCUMENT_CONFLICT");
        return current;
    }

    InspectionEditorCheckpointStore.Checkpoint internal(Owner owner, String id) {
        var value = checkpoints.get(namespace(owner), id);
        if (!content(value).has("recording")) throw error("RECORDING_DRAFT_NOT_FOUND");
        return value;
    }

    private InspectionEditorCheckpointStore.Checkpoint save(Owner owner, InspectionEditorCheckpointStore.Checkpoint current,
                                                            String clientId, JsonObject content) {
        return checkpoints.save(namespace(owner), new InspectionEditorCheckpointStore.Write(current.id(), current.revision(),
                current.editorSessionId(), clientId, current.workflowId(), current.baseDraftVersion(), content.toString(), null));
    }

    static JsonObject content(InspectionEditorCheckpointStore.Checkpoint value) {
        return InspectionWorkflowStore.object(value.editorJson());
    }

    static void revision(InspectionEditorCheckpointStore.Checkpoint value, int expected) {
        if (value.revision() != expected) throw error("RECORDING_DRAFT_CONFLICT");
    }

    static View view(InspectionEditorCheckpointStore.Checkpoint value) {
        return view(value, false);
    }

    static View view(InspectionEditorCheckpointStore.Checkpoint value, boolean initialClaim) {
        var content = content(value);
        var direct = content.getAsJsonObject("recording").getAsJsonObject("direct");
        String editorJson = value.editorJson();
        boolean privateFields = direct != null && direct.has("restarts");
        if (privateFields) direct.remove("restarts");
        if (direct != null) {
            for (String field : java.util.List.of("provenanceComplete", "provenanceRunId")) {
                if (direct.has(field)) {
                    direct.remove(field);
                    privateFields = true;
                }
            }
        }
        var authentication = content.getAsJsonObject("recording").getAsJsonObject("authentication");
        if (authentication != null && authentication.has("sessionFingerprint")) {
            authentication.remove("sessionFingerprint");
            privateFields = true;
        }
        if (initialClaim) direct.addProperty("initialClaim", true);
        if (privateFields || initialClaim) editorJson = content.toString();
        return new View(value.id(), value.revision(), value.workflowId(), value.baseDraftVersion(), editorJson, value.updatedAt());
    }

    static String namespace(Owner owner) {
        try {
            return "recording:" + HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest((owner.principal().length() + ":" + owner.principal() + owner.workspace().length() + ":" + owner.workspace())
                            .getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException("RECORDING_OWNER_UNAVAILABLE");
        }
    }

    /** Identity comes from the authenticated request, never the client body. */
    public record Owner(String principal, String workspace) {
        public Owner {
            if (principal == null || principal.isBlank() || principal.length() > 256 || workspace != null && workspace.length() > 256) {
                throw error("INSPECTION_ADMIN_REQUIRED");
            }
            workspace = workspace == null ? "" : workspace;
        }

        @Override public String toString() { return "RecordingOwner[redacted]"; }
    }

    /** Stashes a source checkpoint and live scope reference without opening a browser or executing a workflow. */
    public record Create(String sourceCheckpointId, int sourceRevision, String runId, String requestId) { }

    /** A single final expectation on an existing check in this recording's source canvas. */
    public record Assertion(String clientId, int expectedRevision, String targetNodeId, tools.jackson.databind.JsonNode assertion) {
        @Override public String toString() { return "RecordingAssertion[redacted]"; }
    }

    /** Only supported ordinary steps travel here; authentication input belongs to the transient executor command. */
    public record Edit(int expectedRevision, String clientId, String stepsJson, String targetNodeId, String scope,
                       tools.jackson.databind.JsonNode replayProfile) {
        public Edit(int expectedRevision, String clientId, String stepsJson, String targetNodeId, String scope) {
            this(expectedRevision, clientId, stepsJson, targetNodeId, scope, (tools.jackson.databind.JsonNode) null);
        }

        public Edit(int expectedRevision, String clientId, String stepsJson, String targetNodeId, String scope, String replayProfile) {
            this(expectedRevision, clientId, stepsJson, targetNodeId, scope,
                    replayProfile == null ? null : tools.jackson.databind.node.StringNode.valueOf(replayProfile));
        }

        String replayProfileValue() {
            if (replayProfile == null) return null;
            if (!replayProfile.isTextual()) throw new IllegalArgumentException("INVALID_REPLAY_PROFILE");
            String value = replayProfile.textValue();
            if (!"strict".equals(value)) org.apache.hertzbeat.collector.runtime.browser.BrowserReplayProfile.require(value);
            return value;
        }

        @Override public String toString() { return "RecordingEdit[redacted]"; }
    }

    /** Public content omits private checkpoint writers, executor leases and restart receipts. */
    public record View(String id, int revision, String workflowId, int baseDraftVersion, String editorJson, long updatedAt) {
        @Override public String toString() { return "RecordingDraft[id=" + id + ", revision=" + revision + "]"; }
    }
}
