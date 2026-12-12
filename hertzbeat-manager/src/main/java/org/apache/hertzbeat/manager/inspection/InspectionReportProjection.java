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
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.net.URI;
import java.util.List;
import java.util.Set;

/** Public report projection. Frozen configuration and observed results remain distinct. */
final class InspectionReportProjection {
    static final Set<String> INCOMPLETE_SAMPLES = Set.of("MISSING", "UNAVAILABLE", "STALE", "AMBIGUOUS", "TIME_UNAVAILABLE", "NON_NUMERIC");

    private InspectionReportProjection() { }

    static JsonObject create(InspectionWorkflowStore.Run run, String name, List<InspectionActionStore.Receipt> receipts,
                             String generatingNode) {
        JsonObject report = new JsonObject();
        report.addProperty("schemaVersion", 2);
        report.addProperty("format", "HERTZBEAT_STRUCTURED_REPORT");
        report.addProperty("name", safeText(name));
        report.addProperty("runId", run.id());
        report.addProperty("workflowRef", run.workflowRef());
        report.addProperty("workflowStatus", run.status());
        report.addProperty("scope", generatingNode == null ? "CURRENT_RECORDS" : "REPORT_NODE_SNAPSHOT");
        report.addProperty("createdAt", run.createdAt());
        report.addProperty("generatedAt", System.currentTimeMillis());
        if (run.finishedAt() != null) report.addProperty("durationMs", run.finishedAt() - run.createdAt());
        report.addProperty("errorCode", run.errorCode());
        JsonObject snapshot = object(run.snapshotJson());
        JsonArray checks = new JsonArray();
        JsonArray deliveries = new JsonArray();
        int passed = 0;
        int failed = 0;
        int incomplete = 0;
        for (var receipt : receipts) {
            if (receipt.nodeRunId().equals(generatingNode)
                    || Set.of("browserOpen", "browserLogin", "browserReady", "browserClose").contains(receipt.action())) continue;
            JsonObject detail = object(receipt.detailJson());
            if (isInvocationLifecycle(receipt, detail)) continue;
            String reference = text(detail, "workflowRef");
            if (reference.isBlank()) reference = run.workflowRef();
            JsonObject item = base(receipt, reference);
            JsonObject editorNode = editorNode(snapshot, reference, receipt.nodeId());
            item.addProperty("title", safeText(text(child(editorNode, "data"), "title")));
            item.addProperty("titleKey", InspectionNodeTitle.key(editorNode));
            if (Set.of("inspection", "browserCheck", "readCheck").contains(receipt.action())) {
                check(item, receipt, detail, parameters(snapshot, reference, receipt.nodeId()));
                switch (text(item, "outcome")) {
                    case "PASSED" -> passed++;
                    case "FAILED" -> failed++;
                    default -> incomplete++;
                }
                checks.add(item);
            } else {
                item.addProperty("errorCode", safeText(text(detail, "errorCode")));
                item.addProperty("delivery", safeText(text(child(detail, "outputs"), "delivery")));
                if ("language".equals(receipt.action())) item.addProperty("text", safeText(text(child(detail, "outputs"), "text")));
                deliveries.add(item);
            }
        }
        JsonObject counts = new JsonObject();
        counts.addProperty("passed", passed);
        counts.addProperty("failed", failed);
        counts.addProperty("incomplete", incomplete);
        report.add("counts", counts);
        report.add("checks", checks);
        report.add("deliveries", deliveries);
        return report;
    }

    static boolean isInvocationLifecycle(InspectionActionStore.Receipt receipt, JsonObject detail) {
        return "control".equals(receipt.action()) && !text(detail, "invocationId").isBlank()
                && receipt.nodeRunId().equals("invocation-" + text(detail, "invocationId"));
    }

    static JsonObject base(InspectionActionStore.Receipt receipt, String reference) {
        JsonObject item = new JsonObject();
        item.addProperty("nodeId", safeText(receipt.nodeId()));
        item.addProperty("nodeRunId", receipt.nodeRunId());
        item.addProperty("workflowRef", reference);
        var detail = object(receipt.detailJson());
        for (String key : List.of("invocationId", "parentInvocationId", "executionScopeId")) {
            if (detail.has(key)) item.addProperty(key, text(detail, key));
        }
        item.addProperty("action", receipt.action());
        item.addProperty("state", receipt.state());
        item.addProperty("createdAt", receipt.createdAt());
        if (receipt.finishedAt() != null) item.addProperty("durationMs", receipt.finishedAt() - receipt.createdAt());
        return item;
    }

    static void check(JsonObject item, InspectionActionStore.Receipt receipt, JsonObject detail, JsonObject config) {
        JsonObject outputs = child(detail, "outputs");
        JsonObject browser = child(detail, "browser");
        String outcome = outcome(receipt.action(), receipt.state(), detail);
        item.addProperty("outcome", outcome);
        item.addProperty("target", safeUrl(text(config, "url")));
        item.addProperty("targetSource", "FROZEN_CONFIGURATION");
        item.addProperty("screenshotRef", text(outputs, "artifactRef"));
        item.addProperty("errorCode", safeText(text(browser, "failureKind").isBlank()
                ? text(detail, "errorCode") : text(browser, "failureKind")));
        for (String key : List.of("executionMode", "cleanupStatus", "reportStatus", "artifactStatus", "stage", "modelRequestsUsed")) {
            if (browser.has(key)) item.add(key, browser.get(key).deepCopy());
        }
        if (browser.has("durationMs")) item.add("durationMs", browser.get("durationMs").deepCopy());
        item.addProperty("modelProfile", safeText(text(detail, "modelProfile")));
        if ("readCheck".equals(receipt.action())) {
            String sample = text(outputs, "state");
            if ("COMPLETED".equals(receipt.state()) && text(item, "errorCode").isBlank()
                    && (INCOMPLETE_SAMPLES.contains(sample) || "FAILED".equals(outcome))) {
                item.addProperty("errorCode", sample);
            }
            item.addProperty("target", "Monitor " + safeText(text(config, "monitorId")) + " / "
                    + safeText(text(config, "metrics")) + " / " + safeText(text(config, "field")));
            item.addProperty("expected", safeText(text(config, "operator") + " " + text(config, "expected")));
            item.addProperty("observed", safeText(text(outputs, "value")));
        }
        item.add("steps", steps(config, browser));
    }

    static String outcome(String action, String state, JsonObject detail) {
        JsonObject outputs = child(detail, "outputs");
        boolean observed = outputs.has("passed") && outputs.get("passed").isJsonPrimitive()
                && outputs.get("passed").getAsJsonPrimitive().isBoolean();
        if (!"COMPLETED".equals(state) || !observed) return "INCOMPLETE";
        boolean passed = outputs.get("passed").getAsBoolean();
        if ("readCheck".equals(action)) {
            String expected = passed ? "PASSED" : "ASSERTION_FAILED";
            if (!expected.equals(text(outputs, "state"))) return "INCOMPLETE";
        }
        return passed ? "PASSED" : "FAILED";
    }

    private static JsonArray steps(JsonObject config, JsonObject browser) {
        JsonArray configured = array(config, "steps");
        JsonArray actual = array(browser, "steps");
        JsonArray result = new JsonArray();
        for (int index = 0; index < configured.size(); index++) {
            JsonObject definition = configured.get(index).getAsJsonObject();
            JsonObject step = new JsonObject();
            step.addProperty("index", index);
            step.addProperty("type", safeText(text(definition, "type")));
            // Input values and credential references never enter reports.
            step.addProperty("instruction", safeText(text(definition, "target")));
            JsonObject evidence = new JsonObject();
            for (JsonElement candidate : actual) {
                JsonObject value = candidate.getAsJsonObject();
                if (value.has("index") && value.get("index").getAsInt() == index) evidence = value;
            }
            step.addProperty("status", text(evidence, "status").isBlank() ? "NOT_RECORDED" : text(evidence, "status"));
            if (evidence.has("durationMs")) step.add("durationMs", evidence.get("durationMs").deepCopy());
            step.addProperty("errorCode", safeText(text(evidence, "failureKind")));
            step.addProperty("observed", safeText(text(evidence, "extractedText")));
            result.add(step);
        }
        return result;
    }

    static JsonObject editorNode(JsonObject snapshot, String reference, String nodeId) {
        JsonObject graph = child(child(child(snapshot, "definitions"), reference), "graph");
        for (JsonElement element : array(child(graph, "editorWorkflow"), "nodes")) {
            JsonObject node = element.getAsJsonObject();
            if (nodeId.equals(text(node, "id"))) return node;
        }
        JsonObject missing = new JsonObject();
        JsonObject data = new JsonObject();
        data.addProperty("title", nodeId);
        missing.add("data", data);
        return missing;
    }

    static JsonObject parameters(JsonObject snapshot, String reference, String nodeId) {
        JsonObject definition = child(child(snapshot, "definitions"), reference);
        for (JsonElement element : array(child(definition, "graph"), "nodes")) {
            JsonObject node = element.getAsJsonObject();
            if (nodeId.equals(text(node, "id"))) return child(child(node, "data"), "parameters");
        }
        return new JsonObject();
    }

    static String safeUrl(String raw) {
        if (raw.isBlank()) return "";
        try {
            URI url = URI.create(raw);
            if (url.getHost() == null) return "[unavailable]";
            return new URI(url.getScheme(), null, url.getHost(), url.getPort(), url.getPath(), null, null).toString();
        } catch (Exception invalid) { return "[unavailable]"; }
    }

    static String safeText(String raw) {
        if (raw == null) return "";
        if (InspectionSecretBoundary.sensitiveText(raw)) return "[redacted]";
        return raw.length() <= 8000 ? raw : raw.substring(0, 8000) + "…";
    }

    static JsonObject object(String json) {
        try { return JsonParser.parseString(json).getAsJsonObject(); }
        catch (RuntimeException unavailable) { return new JsonObject(); }
    }

    static JsonObject child(JsonObject parent, String key) {
        return parent.has(key) && parent.get(key).isJsonObject() ? parent.getAsJsonObject(key) : new JsonObject();
    }

    static JsonArray array(JsonObject parent, String key) {
        return parent.has(key) && parent.get(key).isJsonArray() ? parent.getAsJsonArray(key) : new JsonArray();
    }

    static String text(JsonObject object, String key) {
        return object.has(key) && object.get(key).isJsonPrimitive() ? object.get(key).getAsString() : "";
    }
}
