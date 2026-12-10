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
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionStep;
import org.springframework.stereotype.Component;

/** Validates the persisted FlowGram graph and lowers its bounded nodes to the existing typed worker protocol. */
@Component
public final class BrowserInspectionPlanAdapter {

    private static final int MAX_NODES = 16;
    private static final int MAX_OPERATIONS = BrowserInspectionStep.MAX_STEPS;
    private static final int MAX_TEXT = 500;
    private static final Set<String> FORBIDDEN_FIELDS = Set.of("password", "secret", "token", "apikey",
            "credentialvalue", "value");

    public AdaptedPlan adapt(String targetUrl, String workflowJson) {
        validateTarget(targetUrl);
        JsonObject workflow = parseWorkflow(workflowJson);
        Map<String, String> variables = BrowserInspectionPlanText.variables(workflow);
        validateReusableGroups(workflow);
        JsonArray nodes = requireArray(workflow, "nodes");
        JsonArray edges = requireArray(workflow, "edges");
        if (nodes.size() < 5 || nodes.size() > MAX_NODES || edges.size() > 2 * MAX_NODES) {
            throw invalid("INVALID_PLAN_SHAPE");
        }
        rejectSensitiveFields(workflow);

        Map<String, JsonObject> nodeById = new HashMap<>();
        List<JsonObject> starts = new ArrayList<>();
        List<JsonObject> conditions = new ArrayList<>();
        List<JsonObject> reports = new ArrayList<>();
        List<JsonObject> checks = new ArrayList<>();
        List<JsonObject> groups = new ArrayList<>();
        for (JsonElement item : nodes) {
            if (!item.isJsonObject()) throw invalid("INVALID_PLAN_NODE");
            JsonObject node = item.getAsJsonObject();
            String id = requiredText(node, "id", 128);
            String type = requiredText(node, "type", 32);
            if (nodeById.putIfAbsent(id, node) != null) throw invalid("DUPLICATE_PLAN_NODE");
            switch (type) {
                case "login" -> starts.add(node);
                case "stepGroup" -> groups.add(node);
                case "naturalCheck" -> checks.add(node);
                case "condition" -> conditions.add(node);
                case "report" -> reports.add(node);
                default -> throw invalid("UNSUPPORTED_PLAN_NODE");
            }
        }
        if (starts.size() != 1 || checks.isEmpty() || conditions.size() != 1 || reports.size() != 2) {
            throw invalid("INVALID_PLAN_SHAPE");
        }

        Map<String, List<PlanEdge>> outgoing = new HashMap<>();
        for (JsonElement item : edges) {
            if (!item.isJsonObject()) throw invalid("INVALID_PLAN_EDGE");
            JsonObject edge = item.getAsJsonObject();
            String from = requiredText(edge, "sourceNodeID", 128);
            String to = requiredText(edge, "targetNodeID", 128);
            String sourcePort = optionalText(edge, "sourcePortID", 32);
            if (!"in".equals(optionalText(edge, "targetPortID", 32))
                    || !nodeById.containsKey(from) || !nodeById.containsKey(to)) throw invalid("INVALID_PLAN_EDGE");
            outgoing.computeIfAbsent(from, ignored -> new ArrayList<>()).add(new PlanEdge(sourcePort, to));
        }

        JsonObject start = starts.get(0);
        for (JsonObject node : nodeById.values()) {
            String nodeId = id(node);
            long incoming = outgoing.values().stream().flatMap(List::stream)
                    .filter(edge -> nodeId.equals(edge.targetId())).count();
            if (incoming != (node == start ? 0 : 1)
                    || ("report".equals(text(node, "type")) && !outgoing.getOrDefault(nodeId, List.of()).isEmpty())) {
                throw invalid("INVALID_PLAN_GRAPH");
            }
        }
        String credentialRef = optionalText(data(start), "credentialRef", 64);
        if (!credentialRef.isEmpty() && !credentialRef.matches("[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}")) {
            throw invalid("INVALID_CREDENTIAL_REFERENCE");
        }
        String nextId = onlyTarget(outgoing, id(start));
        List<BrowserInspectionStep> steps = new ArrayList<>();
        List<String> stepNodeIds = new ArrayList<>();
        Set<String> visited = new HashSet<>();
        visited.add(id(start));
        while (nextId != null) {
            JsonObject node = nodeById.get(nextId);
            if (node == null || !visited.add(nextId)) throw invalid("INVALID_PLAN_GRAPH");
            String type = text(node, "type");
            if ("stepGroup".equals(type)) {
                addGroupOperations(data(node), workflow, steps, stepNodeIds, nextId, variables);
                nextId = onlyTarget(outgoing, nextId);
            } else if ("naturalCheck".equals(type)) {
                steps.add(BrowserInspectionStep.assertion(BrowserInspectionPlanText.expand(
                        requiredText(data(node), "prompt", MAX_TEXT), variables)));
                stepNodeIds.add(nextId);
                nextId = onlyTarget(outgoing, nextId);
            } else if ("condition".equals(type)) {
                if (!"naturalCheck.passed === true".equals(requiredText(data(node), "expression", MAX_TEXT))) {
                    throw invalid("UNSUPPORTED_PLAN_CONDITION");
                }
                List<PlanEdge> branches = outgoing.getOrDefault(nextId, List.of());
                if (branches.size() != 2 || branches.stream().map(PlanEdge::sourcePort).distinct().count() != 2
                        || branches.stream().anyMatch(edge -> !Set.of("pass", "fail").contains(edge.sourcePort())
                        || !"report".equals(text(nodeById.get(edge.targetId()), "type")))) {
                    throw invalid("INVALID_PLAN_BRANCH");
                }
                if (branches.stream().map(PlanEdge::targetId).distinct().count() != 2
                        || visited.size() + reports.size() != nodes.size()) throw invalid("INVALID_PLAN_GRAPH");
                nextId = null;
            } else {
                throw invalid("INVALID_PLAN_GRAPH");
            }
        }
        if (steps.isEmpty() || steps.size() > MAX_OPERATIONS) throw invalid("INVALID_PLAN_STEP_COUNT");
        if (!checks.stream().allMatch(check -> visited.contains(id(check)))
                || !visited.contains(id(conditions.get(0)))) {
            throw invalid("INVALID_PLAN_GRAPH");
        }
        String conditionId = id(conditions.get(0));
        String passReportId = branchTarget(outgoing.get(conditionId), "pass");
        String failReportId = branchTarget(outgoing.get(conditionId), "fail");
        return new AdaptedPlan(URI.create(targetUrl).toASCIIString(), List.copyOf(steps), List.copyOf(stepNodeIds),
                id(start), conditionId, passReportId, failReportId,
                text(data(start), "credentialRef"));
    }

    public void validateForSave(String targetUrl, String workflowJson) {
        validateTarget(targetUrl);
        JsonObject workflow = parseWorkflow(workflowJson);
        rejectSensitiveFields(workflow);
        if (!workflow.has("nodes") || !workflow.get("nodes").isJsonArray()
                || workflow.getAsJsonArray("nodes").size() < 5 || workflow.getAsJsonArray("nodes").size() > MAX_NODES) {
            throw invalid("INVALID_PLAN_SHAPE");
        }
        // Resolve only graph structure here; credentials are read separately at execution time.
        String normalized = workflowJson;
        JsonObject start = findStart(workflow.getAsJsonArray("nodes"));
        if (start == null) throw invalid("INVALID_PLAN_SHAPE");
        if (!data(start).has("credentialRef")) {
            data(start).addProperty("credentialRef", "");
            normalized = workflow.toString();
        }
        adapt(targetUrl, normalized);
    }

    private static void addGroupOperations(JsonObject groupNode, JsonObject workflow, List<BrowserInspectionStep> steps,
                                          List<String> stepNodeIds, String nodeId, Map<String, String> variables) {
        String groupRef = requiredText(groupNode, "groupRef", 128);
        JsonArray operations = groupNode.has("operations") && groupNode.get("operations").isJsonArray()
                ? groupNode.getAsJsonArray("operations") : null;
        if (operations == null) {
            JsonArray groups = workflow.has("reusableGroups") && workflow.get("reusableGroups").isJsonArray()
                    ? workflow.getAsJsonArray("reusableGroups") : new JsonArray();
            JsonObject group = null;
            for (JsonElement item : groups) {
                if (item.isJsonObject() && groupRef.equals(text(item.getAsJsonObject(), "id"))) {
                    group = item.getAsJsonObject();
                    break;
                }
            }
            if (group == null || !group.has("operations") || !group.get("operations").isJsonArray()) {
                throw invalid("MISSING_REUSABLE_GROUP");
            }
            operations = group.getAsJsonArray("operations");
        }
        if (operations.isEmpty() || operations.size() > MAX_OPERATIONS) throw invalid("INVALID_GROUP_SIZE");
        for (JsonElement item : operations) {
            if (!item.isJsonObject()) throw invalid("INVALID_GROUP_OPERATION");
            JsonObject operation = item.getAsJsonObject();
            String kind = requiredText(operation, "kind", 16);
            String target = BrowserInspectionPlanText.expand(requiredText(operation, "target", MAX_TEXT), variables);
            if ("wait".equals(kind)) steps.add(BrowserInspectionStep.waitFor(target));
            else if ("tap".equals(kind)) steps.add(BrowserInspectionStep.tap(target));
            else throw invalid("UNSUPPORTED_GROUP_OPERATION");
            stepNodeIds.add(nodeId);
        }
    }

    private static void validateReusableGroups(JsonObject workflow) {
        if (!workflow.has("reusableGroups")) return;
        JsonArray groups = requireArray(workflow, "reusableGroups");
        if (groups.size() > MAX_OPERATIONS) throw invalid("INVALID_GROUP_SIZE");
        Set<String> ids = new HashSet<>();
        for (JsonElement item : groups) {
            if (!item.isJsonObject() || !ids.add(requiredText(item.getAsJsonObject(), "id", 128))) {
                throw invalid("DUPLICATE_REUSABLE_GROUP");
            }
            JsonArray operations = requireArray(item.getAsJsonObject(), "operations");
            if (operations.isEmpty() || operations.size() > MAX_OPERATIONS) throw invalid("INVALID_GROUP_SIZE");
        }
    }

    private static String onlyTarget(Map<String, List<PlanEdge>> outgoing, String nodeId) {
        List<PlanEdge> edges = outgoing.getOrDefault(nodeId, List.of());
        if (edges.size() != 1 || !"next".equals(edges.getFirst().sourcePort())) throw invalid("INVALID_PLAN_GRAPH");
        return edges.get(0).targetId();
    }

    private static String branchTarget(List<PlanEdge> edges, String port) {
        if (edges == null) throw invalid("INVALID_PLAN_BRANCH");
        return edges.stream().filter(edge -> port.equals(edge.sourcePort())).map(PlanEdge::targetId).findFirst()
                .orElseThrow(() -> invalid("INVALID_PLAN_BRANCH"));
    }

    private static JsonObject findStart(JsonArray nodes) {
        for (JsonElement node : nodes) {
            if (node.isJsonObject() && "login".equals(text(node.getAsJsonObject(), "type"))) return node.getAsJsonObject();
        }
        return null;
    }

    private static void rejectSensitiveFields(JsonElement element) {
        if (element.isJsonObject()) {
            for (Map.Entry<String, JsonElement> entry : element.getAsJsonObject().entrySet()) {
                if (FORBIDDEN_FIELDS.contains(entry.getKey().toLowerCase())) throw invalid("RAW_SECRET_FIELD_FORBIDDEN");
                rejectSensitiveFields(entry.getValue());
            }
        } else if (element.isJsonArray()) {
            element.getAsJsonArray().forEach(BrowserInspectionPlanAdapter::rejectSensitiveFields);
        }
    }

    private static JsonObject parseWorkflow(String workflowJson) {
        if (workflowJson == null || workflowJson.length() > 32_000) throw invalid("INVALID_PLAN_SIZE");
        try {
            JsonElement parsed = JsonParser.parseString(workflowJson);
            if (!parsed.isJsonObject()) throw invalid("INVALID_PLAN_JSON");
            return parsed.getAsJsonObject();
        } catch (RuntimeException invalidJson) {
            throw invalidJson instanceof PlanValidationException planError ? planError : invalid("INVALID_PLAN_JSON");
        }
    }

    private static void validateTarget(String targetUrl) {
        try {
            URI target = URI.create(targetUrl == null ? "" : targetUrl.trim());
            if (!Set.of("http", "https").contains(target.getScheme()) || target.getHost() == null
                    || target.getUserInfo() != null || targetUrl.length() > 2_048) throw invalid("INVALID_TARGET_URL");
        } catch (RuntimeException invalidUrl) {
            throw invalidUrl instanceof PlanValidationException planError ? planError : invalid("INVALID_TARGET_URL");
        }
    }

    private static JsonArray requireArray(JsonObject object, String key) {
        if (!object.has(key) || !object.get(key).isJsonArray()) throw invalid("INVALID_PLAN_SHAPE");
        return object.getAsJsonArray(key);
    }

    private static JsonObject data(JsonObject node) {
        return node.has("data") && node.get("data").isJsonObject() ? node.getAsJsonObject("data") : new JsonObject();
    }

    private static String id(JsonObject node) { return requiredText(node, "id", 128); }

    private static String text(JsonObject object, String key) {
        return object != null && object.has(key) && object.get(key).isJsonPrimitive()
                ? object.get(key).getAsString() : "";
    }

    private static String requiredText(JsonObject object, String key, int maxLength) {
        String value = text(object, key).trim();
        if (value.isEmpty() || value.length() > maxLength) throw invalid("INVALID_PLAN_FIELD");
        return value;
    }

    private static String optionalText(JsonObject object, String key, int maxLength) {
        String value = text(object, key).trim();
        if (value.length() > maxLength) throw invalid("INVALID_PLAN_FIELD");
        return value;
    }

    private static PlanValidationException invalid(String code) { return new PlanValidationException(code); }

    /** Lowered linear worker request and source-node mapping for per-node run evidence. */
    public record AdaptedPlan(String targetUrl, List<BrowserInspectionStep> steps, List<String> stepNodeIds,
                              String sessionNodeId, String conditionNodeId, String passReportNodeId,
                              String failReportNodeId, String credentialRef) { }

    private record PlanEdge(String sourcePort, String targetId) { }

    /** Stable machine-readable validation code safe to expose to plan authors. */
    public static final class PlanValidationException extends IllegalArgumentException {
        private final String code;

        PlanValidationException(String code) {
            super(code);
            this.code = code;
        }

        public String code() {
            return code;
        }
    }
}
