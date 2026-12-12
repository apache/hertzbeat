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

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.Set;
import org.apache.hertzbeat.collector.runtime.browser.BrowserSemanticSteps;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply;
import org.apache.hertzbeat.manager.credential.BrowserSessionStore;
import org.apache.hertzbeat.manager.credential.ManagedCredentialService;

/** Public recording metadata identifies a boundary and an encrypted profile, never authentication material. */
final class InspectionRecordingAuthentication {
    private static final Set<String> FIELDS = Set.of("state", "afterStep", "actions", "sessionId", "sessionRequestId", "sessionGeneration",
            "sessionName", "readyText", "sessionFingerprint", "credentialRef", "credentialBindingRef", "loginMode",
            "usernameLabel", "passwordLabel", "submitLabel");

    private InspectionRecordingAuthentication() { }

    static void validate(JsonObject recording) {
        if (!recording.has("authentication")) return;
        var value = recording.getAsJsonObject("authentication");
        if (!FIELDS.containsAll(value.keySet()) || !Set.of("pending", "complete", "configured").contains(text(value, "state"))) throw invalid();
        try { BrowserWorkspaceReply.RecordingAuthentication.parseActions(value); }
        catch (RuntimeException rejected) { throw invalid(); }
        int offset = integer(value, "afterStep");
        int count = Math.max(recording.getAsJsonArray("steps").size(), recording.getAsJsonArray("captureSteps").size());
        if (offset < 0 || offset > count) throw invalid();
        if (value.has("credentialRef")) {
            if (!Set.of("state", "afterStep", "actions", "credentialRef", "credentialBindingRef", "readyText", "loginMode",
                    "usernameLabel", "passwordLabel", "submitLabel").containsAll(value.keySet())
                    || !Set.of("complete", "configured").contains(text(value, "state"))
                    || !text(value, "credentialRef").matches("cred:[a-f0-9-]{36}@[1-9][0-9]{0,6}")
                    || !Set.of("ai", "manual").contains(text(value, "loginMode")) || !label(value, "readyText")) throw invalid();
            String binding = text(value, "credentialBindingRef");
            if (!binding.isEmpty() && !binding.matches("grant:[a-f0-9-]{36}")) throw invalid();
            for (String field : Set.of("usernameLabel", "passwordLabel", "submitLabel")) {
                if ("manual".equals(text(value, "loginMode")) ? !label(value, field) : !text(value, field).isEmpty()) throw invalid();
            }
        } else if (value.has("sessionId")) {
            if (!Set.of("state", "afterStep", "actions", "sessionId", "sessionRequestId", "sessionGeneration", "sessionName", "readyText",
                    "sessionFingerprint").containsAll(value.keySet())) throw invalid();
            InspectionRecordingDraft.uuid(text(value, "sessionId"));
            InspectionRecordingDraft.uuid(text(value, "sessionRequestId"));
            if (!"complete".equals(text(value, "state")) || integer(value, "sessionGeneration") < 1
                    || text(value, "sessionName").isBlank() || text(value, "sessionName").length() > 100
                    || text(value, "readyText").isBlank() || text(value, "readyText").length() > 500
                    || BrowserSemanticSteps.containsParameterizedUrl(text(value, "sessionName"))
                    || BrowserSemanticSteps.containsParameterizedUrl(text(value, "readyText"))) throw invalid();
        } else if ("configured".equals(text(value, "state"))
                || value.keySet().stream().anyMatch(key -> !Set.of("state", "afterStep", "actions").contains(key))) throw invalid();
        if (value.has("sessionFingerprint") && !text(value, "sessionFingerprint").matches("[a-f0-9]{64}")) throw invalid();
    }

    private static boolean label(JsonObject value, String field) {
        String label = text(value, field);
        return !label.isBlank() && label.length() <= 500
                && !BrowserSemanticSteps.containsParameterizedUrl(label);
    }

    static void authorize(JsonObject content, BrowserSessionStore sessions, ManagedCredentialService credentials) {
        var recording = content.getAsJsonObject("recording");
        var auth = recording.getAsJsonObject("authentication");
        if (auth == null) return;
        validate(recording);
        if (auth.has("credentialRef")) {
            if (credentials == null || !Set.of("complete", "configured").contains(text(auth, "state")))
                throw error("RECORDING_AUTHENTICATION_REQUIRED");
            try {
                credentials.authorize(text(auth, "credentialRef"), text(auth, "credentialBindingRef"), target(content));
            } catch (ManagedCredentialService.CredentialException rejected) {
                throw error(rejected.getMessage());
            }
        } else session(content, sessions);
    }

    static void capture(JsonObject recording, BrowserWorkspaceReply reply) {
        var boundary = reply.recordingAuthentication();
        if (boundary == null) return;
        var previous = recording.has("authentication") ? recording.getAsJsonObject("authentication") : null;
        if (previous != null && previous.has("credentialRef")) {
            // The initial binding can precede the first login form. Its offset comes from the recorder.
            // Once that boundary has completed, later login screens cannot replace it.
            if (!"complete".equals(text(previous, "state")) || integer(previous, "afterStep") == boundary.afterStep()) {
                previous.addProperty("afterStep", boundary.afterStep());
                if ("complete".equals(boundary.state())) previous.addProperty("state", "complete");
                copyActions(previous, boundary);
            }
            return;
        }
        if (previous != null && integer(previous, "afterStep") == boundary.afterStep()
                && text(previous, "state").equals(boundary.state())) {
            copyActions(previous, boundary);
            return;
        }
        var value = new JsonObject();
        value.addProperty("afterStep", boundary.afterStep());
        value.addProperty("state", boundary.state());
        copyActions(value, boundary);
        recording.add("authentication", value);
    }

    private static void copyActions(JsonObject value, BrowserWorkspaceReply.RecordingAuthentication boundary) {
        if (boundary.actions() == null) return;
        var actions = new JsonArray();
        boundary.actions().forEach(actions::add);
        value.add("actions", actions);
    }

    static JsonArray sourceSteps(JsonObject recording) {
        var captured = recording.getAsJsonArray("captureSteps");
        return "interrupted".equals(text(recording, "phase")) && !captured.isEmpty() ? captured : recording.getAsJsonArray("steps");
    }

    static void preservePrefix(JsonObject recording, JsonArray replacement) {
        if (!recording.has("authentication")) return;
        int offset = integer(recording.getAsJsonObject("authentication"), "afterStep");
        var current = sourceSteps(recording);
        if (replacement.size() < offset || current.size() < offset) throw error("RECORDING_AUTHENTICATION_PREFIX_CONFLICT");
        for (int index = 0; index < offset; index++) {
            if (!current.get(index).equals(replacement.get(index))) throw error("RECORDING_AUTHENTICATION_PREFIX_CONFLICT");
        }
    }

    static boolean loginOnly(JsonObject recording) {
        var auth = recording.getAsJsonObject("authentication");
        return auth != null && auth.has("credentialRef") && importedSteps(recording).isEmpty();
    }

    static boolean liveDirect(JsonObject recording) {
        var direct = recording.getAsJsonObject("direct");
        return direct != null && "started".equals(text(direct, "state")) && "recording".equals(text(recording, "phase"))
                && org.apache.hertzbeat.manager.inspection.domain.BrowserDirectRecordingIdentity.TARGET.equals(text(recording, "scope"));
    }

    static JsonArray importedSteps(JsonObject recording) {
        var result = new JsonArray();
        var steps = recording.getAsJsonArray("steps");
        int offset = recording.has("authentication") ? integer(recording.getAsJsonObject("authentication"), "afterStep") : 0;
        for (int index = offset; index < steps.size(); index++) result.add(steps.get(index).deepCopy());
        return result;
    }

    static String target(JsonObject content) {
        String target = null;
        for (var item : content.getAsJsonObject("canvas").getAsJsonArray("nodes")) {
            var node = item.getAsJsonObject();
            if (!"openPage".equals(text(node, "type"))) continue;
            if (target != null) throw invalid();
            target = text(node.getAsJsonObject("data"), "targetUrl");
        }
        if (!BrowserSemanticSteps.validRecordingTarget(target)) throw invalid();
        return target;
    }

    static BrowserSessionStore.View session(JsonObject content, BrowserSessionStore sessions) {
        var recording = content.getAsJsonObject("recording");
        var authentication = recording.getAsJsonObject("authentication");
        if (sessions == null || authentication == null || !"complete".equals(text(authentication, "state"))
                || !authentication.has("sessionId") || importedSteps(recording).isEmpty()) throw error("RECORDING_AUTHENTICATION_REQUIRED");
        var profile = sessions.get(text(authentication, "sessionId"));
        if (!"READY".equals(profile.status()) || profile.validUntil() == null || profile.validUntil() <= System.currentTimeMillis()
                || profile.generation() != integer(authentication, "sessionGeneration") || !profile.credentialRef().isBlank()
                || !profile.targetOrigin().equals(ManagedCredentialService.origin(target(content)))
                || !profile.readyText().equals(text(authentication, "readyText"))) throw error("RECORDING_SESSION_UNAVAILABLE");
        return profile;
    }

    static int integer(JsonObject value, String field) {
        try {
            if (!value.get(field).isJsonPrimitive() || !value.getAsJsonPrimitive(field).isNumber()) throw invalid();
            return value.get(field).getAsBigDecimal().intValueExact();
        } catch (RuntimeException invalid) { throw invalid(); }
    }

    static String text(JsonObject value, String field) { return InspectionRecordingDraft.text(value, field); }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("INVALID_RECORDING_AUTHENTICATION"); }
}
