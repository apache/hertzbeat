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

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.Set;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionStep;
import org.apache.hertzbeat.collector.runtime.browser.BrowserSemanticSteps;

/** Supported ordinary recording data belongs to an incomplete editor checkpoint, never a browser storage snapshot. */
final class InspectionRecordingDraft {
    private static final Set<String> FIELDS = Set.of("sourceCheckpointId", "sourceRevision", "runId", "scope", "phase",
            "steps", "captureSteps", "targetNodeId", "returnId", "importedCheckpointId", "errorCode", "lastCommandId", "direct",
            "authentication", "originAware", "sourceReplayProfile", "reviewAssertion");
    private static final Set<String> PHASES = Set.of("idle", "recording", "review", "interrupted", "returned", "imported");

    private InspectionRecordingDraft() { }

    static void validate(JsonObject value) {
        if (!FIELDS.containsAll(value.keySet())) throw invalid();
        uuid(text(value, "sourceCheckpointId"));
        uuid(text(value, "runId"));
        if (!value.get("sourceRevision").isJsonPrimitive()
                || !value.getAsJsonPrimitive("sourceRevision").isNumber()
                || value.get("sourceRevision").getAsBigDecimal().intValueExact() < 1) throw invalid();
        if (!text(value, "scope").matches("[A-Za-z0-9:_-]{0,200}")
                || !PHASES.contains(text(value, "phase")) || text(value, "targetNodeId").length() > 128) throw invalid();
        if (value.has("originAware") && (!value.get("originAware").isJsonPrimitive()
                || !value.getAsJsonPrimitive("originAware").isBoolean())) throw invalid();
        if (value.has("sourceReplayProfile") && !Set.of("strict", "authorized-site-v1").contains(text(value, "sourceReplayProfile"))) throw invalid();
        steps(value.getAsJsonArray("steps"));
        steps(value.getAsJsonArray("captureSteps"));
        if (value.has("reviewAssertion")) {
            if (text(value, "targetNodeId").isBlank() || !value.get("reviewAssertion").isJsonObject()) throw invalid();
            assertion(value.getAsJsonObject("reviewAssertion"));
        }
        InspectionRecordingAuthentication.validate(value);
        for (String field : Set.of("returnId", "importedCheckpointId")) if (value.has(field)) uuid(text(value, field));
        if (value.has("lastCommandId") && !text(value, "lastCommandId").matches("[a-zA-Z0-9-]{1,64}")) throw invalid();
        if (value.has("errorCode") && !text(value, "errorCode").matches("[A-Z][A-Z_0-9]{0,79}")) throw invalid();
        if (value.has("direct")) {
            var direct = value.getAsJsonObject("direct");
            if (!Set.of("targetUrl", "collectorIdentity", "state", "restarts", "expiresAt", "provenanceComplete", "provenanceRunId").containsAll(direct.keySet())
                    || !Set.of("new", "starting", "started", "interrupted", "closed").contains(text(direct, "state"))
                    || text(direct, "targetUrl").length() > 2048
                    || !text(direct, "collectorIdentity").matches("[A-Za-z0-9_-]{1,128}")) throw invalid();
            if (direct.has("expiresAt") && (!direct.get("expiresAt").isJsonPrimitive()
                    || !direct.getAsJsonPrimitive("expiresAt").isNumber()
                    || direct.get("expiresAt").getAsBigDecimal().longValueExact() <= 0)) throw invalid();
            if (direct.has("provenanceComplete") && (!direct.get("provenanceComplete").isJsonPrimitive()
                    || !direct.getAsJsonPrimitive("provenanceComplete").isBoolean())) throw invalid();
            if (direct.has("provenanceRunId")) uuid(text(direct, "provenanceRunId"));
            if (direct.has("provenanceComplete") && direct.get("provenanceComplete").getAsBoolean()
                    && (!"closed".equals(text(direct, "state")) || !text(value, "runId").equals(text(direct, "provenanceRunId")))) throw invalid();
            if (direct.has("restarts")) {
                if (!direct.get("restarts").isJsonArray() || direct.getAsJsonArray("restarts").size() > 64) throw invalid();
                var requests = new java.util.HashSet<String>();
                for (var item : direct.getAsJsonArray("restarts")) {
                    var receipt = item.getAsJsonObject();
                    if (!Set.of("requestId", "fingerprint", "runId").equals(receipt.keySet())
                            || !requests.add(text(receipt, "requestId")) || !text(receipt, "fingerprint").matches("[a-f0-9]{64}")) throw invalid();
                    uuid(text(receipt, "requestId"));
                    uuid(text(receipt, "runId"));
                }
            }
        }
    }

    static boolean canReviewAssertion(JsonObject recording) {
        String phase = text(recording, "phase");
        return "review".equals(phase) || "idle".equals(phase) && InspectionRecordingAuthentication.loginOnly(recording);
    }

    static void assertion(JsonObject expectation) {
        String type = text(expectation, "type");
        if (!Set.of("assert", "assertText", "assertElement", "assertRequest").contains(type)
                || !Set.of("type", "target", "value").containsAll(expectation.keySet())) throw invalid();
        BrowserSemanticSteps.parse(expectation, false);
    }

    static void steps(JsonArray steps) {
        if (steps == null || steps.size() > BrowserInspectionStep.MAX_RECORDED_ACTIONS) throw invalid();
        for (var step : steps) {
            if (!step.isJsonObject()) throw invalid();
            BrowserSemanticSteps.parse(step.getAsJsonObject(), true);
        }
    }

    static String text(JsonObject object, String field) {
        var value = object.get(field);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) throw invalid();
        return value.getAsString();
    }

    static void uuid(String value) {
        if (value == null || !value.matches("[a-f0-9-]{36}")) throw invalid();
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("INVALID_RECORDING_DRAFT"); }
}
