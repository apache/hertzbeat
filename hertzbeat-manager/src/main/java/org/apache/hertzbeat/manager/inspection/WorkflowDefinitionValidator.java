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
import static org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore.string;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionStep;
import org.apache.hertzbeat.collector.runtime.browser.BrowserSemanticSteps;

/** Finite editor-to-engine contract. Graphon remains responsible for typed value and condition evaluation. */
final class WorkflowDefinitionValidator {
    private static final Set<String> TYPES = Set.of("start", "end", "if-else", "hb.action", "hb.call", "hb.foreach");
    private static final Set<String> ACTIONS = Set.of("language", "detection", "report", "save", "mail", "readCheck",
            "browserOpen", "browserLogin", "browserReady", "browserCheck", "browserClose");
    private static final Set<String> SCHEMA_KEYS = Set.of("type", "properties", "required", "additionalProperties", "items", "enum",
            "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems", "description");

    private WorkflowDefinitionValidator() { }

    static void validate(JsonObject definition) {
        try {
            if (!definition.keySet().equals(Set.of("inputSchema", "outputSchema", "graph"))) throw error("INVALID_WORKFLOW_DEFINITION");
            schema(definition.getAsJsonObject("inputSchema"), 0);
            schema(definition.getAsJsonObject("outputSchema"), 0);
            JsonObject graph = definition.getAsJsonObject("graph");
            JsonArray nodes = graph.getAsJsonArray("nodes");
            JsonArray edges = graph.getAsJsonArray("edges");
            if (nodes.isEmpty() || nodes.size() > 128 || edges.size() > 512) throw error("WORKFLOW_GRAPH_LIMIT");
            Map<String, Integer> incoming = new HashMap<>();
            Map<String, ArrayList<String>> outgoing = new HashMap<>();
            int starts = 0;
            int ends = 0;
            for (JsonElement element : nodes) {
                JsonObject node = element.getAsJsonObject();
                String id = string(node, "id");
                if (id == null || !id.matches("[A-Za-z0-9_-]{1,128}") || incoming.put(id, 0) != null) throw error("INVALID_NODE_ID");
                outgoing.put(id, new ArrayList<>());
                JsonObject data = node.getAsJsonObject("data");
                String type = string(data, "type");
                if (type == null || !TYPES.contains(type)) throw error("NODE_NOT_ALLOWED");
                if (data.has("version") && !"1".equals(string(data, "version"))) throw error("UNSUPPORTED_NODE_VERSION");
                if (data.has("retry_config") || data.has("error_strategy")) throw error("UNSUPPORTED_NODE_RETRY");
                if ("start".equals(type)) {
                    starts++;
                    if (!"start".equals(id)) throw error("INVALID_START_NODE");
                }
                if ("end".equals(type)) ends++;
                if (("hb.call".equals(type) || "hb.foreach".equals(type)) && (string(data, "workflowRef") == null
                        || !string(data, "workflowRef").matches("[a-f0-9-]{36}@[1-9][0-9]{0,8}"))) throw error("INVALID_WORKFLOW_REVISION");
                if ("hb.foreach".equals(type)) {
                    int concurrency = data.has("concurrency") ? data.get("concurrency").getAsInt() : 1;
                    if (concurrency < 1 || concurrency > 4 || string(data, "itemInput") == null
                            || !string(data, "itemInput").matches("[A-Za-z][A-Za-z0-9_]{0,63}")
                            || data.getAsJsonArray("itemsSelector").size() != 2) throw error("INVALID_BATCH_CONFIGURATION");
                }
                if ("hb.action".equals(type)) {
                    String action = string(data, "action");
                    if ("inspection".equals(action)) throw error("LEGACY_WORKFLOW_REBUILD_REQUIRED");
                    if (action == null || !ACTIONS.contains(action)) throw error("ACTION_NOT_ALLOWED");
                    schema(data.getAsJsonObject("outputSchema"), 0);
                    if ("readCheck".equals(action)) InspectionReadCheck.validate(data.getAsJsonObject("parameters"));
                    var replayParameters = data.has("parameters") ? data.getAsJsonObject("parameters") : null;
                    String replay = org.apache.hertzbeat.collector.runtime.browser.BrowserReplayProfile.read(replayParameters);
                    if (replay != null && !Set.of("browserOpen", "browserCheck").contains(action)) throw error("INVALID_REPLAY_PROFILE");
                    if ("browserCheck".equals(action)) browserStepBudget(data.getAsJsonObject("parameters"));
                    String required = switch (action) {
                        case "browserCheck" -> BrowserSemanticSteps.modelFree(data.has("parameters")
                                && data.get("parameters").isJsonObject() ? data.getAsJsonObject("parameters").get("steps") : null)
                                && !data.has("modelProfile") ? null : "VISION";
                        case "browserLogin" -> !data.has("modelProfile") && !data.has("capability")
                                && modelFreeLogin(browserOpenParameters(nodes)) ? null : "VISION";
                        case "language" -> "LANGUAGE";
                        case "detection" -> "DETECTION";
                        default -> null;
                    };
                    if (required != null && (!required.equals(string(data, "capability")) || string(data, "modelProfile") == null)) {
                        throw error("MODEL_PROFILE_REQUIRED");
                    }
                }
            }
            if (starts != 1 || ends < 1) throw error("INVALID_WORKFLOW_ENDPOINTS");
            for (JsonElement element : edges) {
                JsonObject edge = element.getAsJsonObject();
                String source = string(edge, "source");
                String target = string(edge, "target");
                if (!incoming.containsKey(source) || !incoming.containsKey(target)) throw error("INVALID_WORKFLOW_EDGE");
                outgoing.get(source).add(target);
                incoming.compute(target, (key, value) -> value + 1);
            }
            if (incoming.get("start") != 0) throw error("INVALID_START_NODE");
            ArrayDeque<String> ready = new ArrayDeque<>();
            ready.add("start");
            Set<String> visited = new HashSet<>();
            while (!ready.isEmpty()) {
                String id = ready.removeFirst();
                if (!visited.add(id)) continue;
                for (String next : outgoing.get(id)) {
                    if (incoming.compute(next, (key, value) -> value - 1) == 0) ready.addLast(next);
                }
            }
            if (visited.size() != nodes.size()) throw error("WORKFLOW_GRAPH_CYCLE_OR_DISCONNECTED");
            InspectionBrowserPhaseOrder.validate(graph);
        } catch (InspectionWorkflowStore.WorkflowException invalid) {
            throw invalid;
        } catch (RuntimeException invalid) {
            throw error("INVALID_WORKFLOW_DEFINITION");
        }
    }

    /** Draft storage permits incomplete forms; executable graphs require explicit login and readiness configuration. */
    static void validateExecution(JsonObject definition) {
        validate(definition);
        JsonObject open = browserOpenParameters(definition.getAsJsonObject("graph").getAsJsonArray("nodes"));
        String initialOrigin = org.apache.hertzbeat.collector.runtime.browser.BrowserRecordingOrigin.fromTargetUrl(string(open, "url"));
        String replayProfile = org.apache.hertzbeat.collector.runtime.browser.BrowserReplayProfile.read(open);
        if (replayProfile != null && initialOrigin == null) throw error("INVALID_REPLAY_PROFILE");
        boolean requiresLogin = false;
        for (var element : definition.getAsJsonObject("graph").getAsJsonArray("nodes")) {
            var data = element.getAsJsonObject().getAsJsonObject("data");
            if (!"hb.action".equals(string(data, "type"))) continue;
            String action = string(data, "action");
            JsonObject parameters = data.has("parameters") && data.get("parameters").isJsonObject()
                    ? data.getAsJsonObject("parameters") : new JsonObject();
            String nodeProfile = org.apache.hertzbeat.collector.runtime.browser.BrowserReplayProfile.read(parameters);
            if ("browserCheck".equals(action) && !java.util.Objects.equals(replayProfile, nodeProfile)
                    || nodeProfile != null && !Set.of("browserOpen", "browserCheck").contains(action)) {
                throw error("INVALID_REPLAY_PROFILE");
            }
            if ("browserCheck".equals(action) && parameters.has("steps")) {
                for (var step : parameters.getAsJsonArray("steps")) {
                    if (!BrowserSemanticSteps.replaySupported(BrowserSemanticSteps.parse(step.getAsJsonObject(), false), initialOrigin, replayProfile)) {
                        throw error("BROWSER_REPLAY_UNSUPPORTED");
                    }
                }
            }
            if ("browserLogin".equals(action)) requiresLogin = true;
            if ("browserReady".equals(action) && java.util.List.of("readyText", "readySelector", "readyRequestPath")
                    .stream().noneMatch(key -> configured(parameters, key))) throw error("BROWSER_READINESS_REQUIRED");
        }
        // The compiler places authentication on browserOpen; browserLogin consumes that private scope lease.
        if (requiresLogin && !configured(open, "credentialRef") && !configured(open, "sessionRef")) {
            throw error("LOGIN_REFERENCE_REQUIRED");
        }
    }

    private static JsonObject browserOpenParameters(JsonArray nodes) {
        // Phase order validates that each browser graph has at most one open node.
        for (var element : nodes) {
            var data = element.getAsJsonObject().getAsJsonObject("data");
            if ("hb.action".equals(string(data, "type")) && "browserOpen".equals(string(data, "action"))
                    && data.has("parameters") && data.get("parameters").isJsonObject()) {
                return data.getAsJsonObject("parameters");
            }
        }
        return new JsonObject();
    }

    private static boolean modelFreeLogin(JsonObject open) {
        if (configured(open, "sessionRef")) return true;
        if (!configured(open, "credentialRef") || !string(open, "credentialRef").startsWith("cred:")
                || !open.has("login") || !open.get("login").isJsonObject()) return false;
        var fields = open.getAsJsonObject("login");
        return "manual".equals(string(fields, "mode")) && java.util.List.of("readyText", "usernameLabel", "passwordLabel", "submitLabel")
                .stream().allMatch(key -> configured(fields, key));
    }

    private static void browserStepBudget(JsonObject parameters) {
        if (parameters != null && parameters.has("steps")
                && parameters.getAsJsonArray("steps").size() > BrowserInspectionStep.MAX_STEPS) {
            throw error("BROWSER_STEP_LIMIT");
        }
        if (parameters == null || !parameters.has("steps")) return;
        for (var step : parameters.getAsJsonArray("steps")) {
            try { BrowserSemanticSteps.parse(step.getAsJsonObject(), false); }
            catch (RuntimeException invalid) { throw error("INVALID_BROWSER_ACTION"); }
        }
    }

    private static boolean configured(JsonObject parameters, String key) {
        var value = parameters.get(key);
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString()
                && !value.getAsString().isBlank();
    }

    private static void schema(JsonObject value, int depth) {
        if (value == null || depth > 16 || !SCHEMA_KEYS.containsAll(value.keySet())) throw error("UNSUPPORTED_IO_SCHEMA");
        if (value.has("properties")) {
            JsonObject properties = value.getAsJsonObject("properties");
            if (properties.size() > 128) throw error("UNSUPPORTED_IO_SCHEMA");
            properties.entrySet().forEach(entry -> schema(entry.getValue().getAsJsonObject(), depth + 1));
        }
        for (String key : Set.of("items", "additionalProperties")) {
            if (value.has(key) && value.get(key).isJsonObject()) schema(value.getAsJsonObject(key), depth + 1);
        }
    }
}
