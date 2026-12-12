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

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Public editor fields only. This contract cannot publish, execute, select credentials or introduce code nodes. */
public final class InspectionAuthoringContract {
    private static final Gson JSON = new Gson();
    private static final Set<String> ASSERTION_MODES = Set.of("assert", "assertText", "assertElement", "assertRequest");
    private static final Set<String> OPERATION_KINDS = Set.of("tap", "input", "wait", "select", "check", "navigate",
            "scroll", "key", "drag", "dragdrop");
    // Older editors include public scalar context. Discard it before contacting the model.
    private static final Set<String> LEGACY_FIELDS = Set.of("title", "timeoutMs", "targetUrl", "readyText",
            "readySelector", "readyRequestPath", "extractionPrompt", "credentialRef", "credentialBindingRef", "sessionRef", "modelProfile");

    private InspectionAuthoringContract() { }

    static String context(Write write) {
        if (write == null || write.modelProfile() == null || write.modelProfile().length() > 128
                || write.instruction() == null || write.instruction().isBlank() || write.instruction().length() > 4000
                || InspectionSecretBoundary.sensitiveText(write.instruction())
                || write.nodes() == null || write.nodes().isEmpty() || write.nodes().size() > 64) throw invalid();
        var ids = new HashSet<String>();
        var publicNodes = new ArrayList<Node>();
        for (Node node : write.nodes()) {
            if (node == null || node.id() == null || !node.id().matches("[A-Za-z0-9_-]{1,128}") || !ids.add(node.id())
                    || node.type() == null || !node.type().matches("[A-Za-z]{1,32}") || node.fields() == null
                    || node.fields().size() > 16) throw invalid();
            if ("login".equals(node.type())) throw InspectionWorkflowStore.error("LEGACY_WORKFLOW_REBUILD_REQUIRED");
            var publicFields = new java.util.HashMap<String, Object>();
            for (var field : node.fields().entrySet()) {
                if ("operations".equals(field.getKey()) && "stepGroup".equals(node.type())) {
                    validateOperationSummary(field.getValue());
                    publicFields.put("operations", field.getValue());
                } else if ("assertionMode".equals(field.getKey()) && "naturalCheck".equals(node.type())
                        && field.getValue() instanceof String mode && ASSERTION_MODES.contains(mode)) {
                    publicFields.put("assertionMode", mode);
                } else if ("prompt".equals(field.getKey()) && field.getValue() instanceof String text && text.length() <= 500) {
                    if (isVisualAssertion(node)) {
                        if (InspectionSecretBoundary.sensitiveText(text)) throw invalid();
                        publicFields.put("prompt", text);
                    }
                } else if (!LEGACY_FIELDS.contains(field.getKey()) || !(field.getValue() instanceof Number
                        || field.getValue() instanceof String text && text.length() <= 2048)) throw invalid();
            }
            publicNodes.add(new Node(node.id(), node.type(), publicFields));
        }
        if (scoped(write.scopeNodeId()) && !ids.contains(write.scopeNodeId())) throw invalid();
        String context = JSON.toJson(Map.of("nodes", publicNodes, "insertableAfterIds", insertableAfter(write)));
        if (context.length() > 48_000) throw invalid();
        return context;
    }

    private static boolean isVisualAssertion(Node node) {
        return "naturalCheck".equals(node.type()) && "assert".equals(node.fields().getOrDefault("assertionMode", "assert"));
    }

    static Set<String> insertableAfter(Write write) {
        var nodes = write.nodes();
        var edges = write.edges() == null ? List.<Edge>of() : write.edges();
        if (edges.size() > 128) throw invalid();
        Set<String> ids = new HashSet<>();
        nodes.forEach(node -> ids.add(node.id()));
        var counts = new java.util.HashMap<String, Integer>();
        for (Edge edge : edges) {
            if (edge == null || !ids.contains(edge.sourceNodeID()) || !ids.contains(edge.targetNodeID())
                    || edge.sourceNodeID().equals(edge.targetNodeID())) throw invalid();
            counts.merge(edge.sourceNodeID(), 1, Integer::sum);
        }
        Set<String> anchors = new HashSet<>();
        for (Node node : nodes) {
            if (counts.getOrDefault(node.id(), 0) == 1 && Set.of("pageReady", "naturalCheck", "stepGroup").contains(node.type())) {
                anchors.add(node.id());
            }
        }
        return anchors;
    }

    static Proposal proposal(String response, List<Node> nodes, String scope) {
        return proposal(response, nodes, scope, Set.of());
    }

    static Proposal proposal(String response, List<Node> nodes, String scope, Set<String> anchors) {
        try {
            var root = document(response);
            exact(root, root.has("credentialSelections") ? Set.of("name", "changes", "additions", "credentialSelections")
                    : Set.of("name", "changes", "additions"), "$");
            String name = string(root, "name", "$");
            if (!name.isEmpty()) throw invalid("VALUE", "$.name", "empty-string", name);
            if (root.has("credentialSelections") && !array(root, "credentialSelections").isEmpty())
                throw invalid("FIELD", "$.credentialSelections", "empty-array", root.get("credentialSelections"));
            var changes = new ArrayList<Change>();
            var additions = new ArrayList<Addition>();
            var fields = new HashSet<String>();
            JsonArray edits = array(root, "changes");
            JsonArray inserts = array(root, "additions");
            if (edits.size() + inserts.size() > 24) throw invalid("LIMIT", "$", "maximum-24-operations", root);
            for (int i = 0; i < edits.size(); i++) {
                String path = "$.changes[" + i + "]";
                var change = object(edits.get(i), path);
                exact(change, Set.of("nodeId", "field", "value"), path);
                String id = string(change, "nodeId", path);
                String field = string(change, "field", path);
                Node node = node(nodes, id, scope, path + ".nodeId");
                Object value = JSON.fromJson(change.get("value"), Object.class);
                if (isVisualAssertion(node) && "prompt".equals(field)) {
                    requirePrompt(value, path + ".value");
                } else if ("stepGroup".equals(node.type()) && "operations".equals(field)) {
                    validateRetainedIndexes(node.fields().get("operations"), value, path + ".value");
                } else throw invalid("FIELD", path + ".field", "assertion-or-step-cleanup", field);
                if (!fields.add(id + "/" + field)) throw invalid("DUPLICATE", path, "unique-node-field", change);
                changes.add(new Change(id, field, value));
            }
            for (int i = 0; i < inserts.size(); i++) {
                String path = "$.additions[" + i + "]";
                var addition = object(inserts.get(i), path);
                exact(addition, Set.of("afterNodeId", "type", "fields"), path);
                String after = string(addition, "afterNodeId", path);
                String type = string(addition, "type", path);
                node(nodes, after, scope, path + ".afterNodeId");
                if (!anchors.contains(after)) throw invalid("ANCHOR", path + ".afterNodeId", "insertable-existing-node", after);
                if (!"naturalCheck".equals(type)) throw invalid("TYPE", path + ".type", "naturalCheck", type);
                var values = object(addition.get("fields"), path + ".fields");
                exact(values, Set.of("prompt"), path + ".fields");
                String prompt = string(values, "prompt", path + ".fields");
                requirePrompt(prompt, path + ".fields.prompt");
                additions.add(new Addition("ai-" + UUID.randomUUID(), after, type, Map.of("prompt", prompt)));
            }
            if (changes.isEmpty() && additions.isEmpty()) throw invalid("EMPTY", "$", "assertion-or-step-cleanup", root);
            return new Proposal(name, changes, additions, List.of(), null);
        } catch (InvalidProposal failure) { throw failure; }
        catch (RuntimeException failure) { throw invalid("FORMAT", "$", "complete-json-object", null); }
    }

    private static void requirePrompt(Object value, String path) {
        if (!(value instanceof String prompt) || prompt.isBlank() || prompt.length() > 500)
            throw invalid("VALUE", path, "nonempty-assertion-max-500", value);
    }

    private static void validateOperationSummary(Object value) {
        if (!(value instanceof List<?> operations) || operations.size() > 12) throw invalid();
        for (int i = 0; i < operations.size(); i++) {
            if (!(operations.get(i) instanceof Map<?, ?> entry) || !entry.keySet().equals(Set.of("kind", "firstIdenticalIndex"))
                    || !(entry.get("kind") instanceof String kind) || !OPERATION_KINDS.contains(kind)
                    || !validIndex(entry.get("firstIdenticalIndex"), -1, i + 1)) throw invalid();
        }
    }

    private static void validateRetainedIndexes(Object original, Object value, String path) {
        if (!(original instanceof List<?> operations) || !(value instanceof List<?> indexes)
                || indexes.isEmpty() || indexes.size() >= operations.size())
            throw invalid("VALUE", path, "nonempty-proper-subset", value);
        int previous = -1;
        for (Object index : indexes) {
            if (!validIndex(index, previous, operations.size())) throw invalid("VALUE", path, "ordered-original-indexes", value);
            previous = ((Number) index).intValue();
        }
    }

    private static boolean validIndex(Object value, int previous, int size) {
        return value instanceof Number index && index.doubleValue() == index.intValue()
                && index.intValue() > previous && index.intValue() < size;
    }

    private static JsonObject document(String response) {
        if (response == null || response.length() > 24_000) throw invalid("LIMIT", "$", "document-max-24000", response);
        String text = response.strip().replace("\r\n", "\n");
        if (text.startsWith("```") && text.endsWith("\n```")) {
            int end = text.indexOf('\n');
            String fence = end < 0 ? text : text.substring(0, end).strip();
            if (fence.equals("```") || fence.equalsIgnoreCase("```json")) text = text.substring(end + 1, text.length() - 4).strip();
        }
        try { return org.apache.hertzbeat.manager.inspection.runtime.GraphonProcessDriver.parseFrame(text); }
        catch (java.io.IOException invalid) { throw invalid("FORMAT", "$", "one-json-document", null); }
    }

    private static JsonArray array(JsonObject root, String key) {
        JsonElement value = root.get(key);
        if (value == null || !value.isJsonArray()) throw invalid("TYPE", "$." + key, "array", value);
        return value.getAsJsonArray();
    }

    private static JsonObject object(JsonElement value, String path) {
        if (value == null || !value.isJsonObject()) throw invalid("TYPE", path, "object", value);
        return value.getAsJsonObject();
    }

    private static Node node(List<Node> nodes, String id, String scope, String path) {
        if (scoped(scope) && !scope.equals(id)) throw invalid("SCOPE", path, "selected-node", id);
        return nodes.stream().filter(node -> node.id().equals(id)).findFirst()
                .orElseThrow(() -> invalid("NODE", path, "existing-node", id));
    }

    private static String string(JsonObject object, String key, String path) {
        var value = object.get(key);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) {
            throw invalid("TYPE", path + "." + key, "string", value);
        }
        return value.getAsString();
    }

    private static boolean scoped(String scope) { return scope != null && !scope.isBlank(); }

    private static void exact(JsonObject value, Set<String> keys, String path) {
        for (String key : new java.util.TreeSet<>(keys)) {
            if (!value.has(key)) throw invalid("MISSING_FIELD", path + "." + key, "required-field", null);
        }
        if (!value.keySet().equals(keys)) throw invalid("UNKNOWN_FIELD", path, "only-declared-fields", value);
    }

    private static InspectionWorkflowStore.WorkflowException invalid(String reason) {
        return InspectionWorkflowStore.error("INVALID_AUTHORING_PROPOSAL_" + reason);
    }

    static InspectionWorkflowStore.WorkflowException invalid() { return invalid("VALUE"); }

    private static InvalidProposal invalid(String reason, String path, String expected, Object actual) {
        return new InvalidProposal(new Diagnostic(reason, path, expected, valueType(actual)));
    }

    private static String valueType(Object value) {
        if (value == null || value instanceof com.google.gson.JsonNull) return "null-or-missing";
        if (value instanceof JsonElement element) {
            if (element.isJsonObject()) return "object";
            if (element.isJsonArray()) return "array";
            if (element.isJsonPrimitive()) return valueType(JSON.fromJson(element, Object.class));
        }
        return value instanceof String ? "string" : value instanceof Number ? "number" : value instanceof Boolean ? "boolean"
                : value instanceof List<?> ? "array" : value instanceof Map<?, ?> ? "object" : "unknown";
    }

    /** Only fixed rules, schema paths and type names; never model content or values. */
    public record Diagnostic(String reason, String path, String expected, String actual) { }

    /** Safe diagnostics may be returned to the operator or used for one bounded correction. */
    public static final class InvalidProposal extends RuntimeException {
        private final Diagnostic diagnostic;

        InvalidProposal(Diagnostic diagnostic) {
            super("INVALID_AUTHORING_PROPOSAL_" + diagnostic.reason());
            this.diagnostic = diagnostic;
        }

        public Diagnostic diagnostic() { return diagnostic; }
    }

    /** Whitelisted public configuration; never resolved login material. */
    public record Node(String id, String type, Map<String, Object> fields) { }

    /** An explicit authoring request scoped to a public editor snapshot. */
    public record Write(String modelProfile, String instruction, String scopeNodeId, List<Node> nodes, List<Edge> edges) {
        public Write(String modelProfile, String instruction, String scopeNodeId, List<Node> nodes) {
            this(modelProfile, instruction, scopeNodeId, nodes, List.of());
        }
    }

    /** Bounded editor topology used only to derive eligible insertion anchors. */
    public record Edge(String sourceNodeID, String targetNodeID) { }

    /** One proposed field edit, applied only after operator confirmation. */
    public record Change(String nodeId, String field, Object value) { }

    /** A typed node inserted on a single existing connection. */
    public record Addition(String id, String afterNodeId, String type, Map<String, Object> fields) { }

    /** Transient preview data; not a workflow version or execution request. */
    public record Proposal(String name, List<Change> changes, List<Addition> additions,
                           List<CredentialSelection> credentialSelections, Generation generation) {
        Proposal(String name, List<Change> changes, List<Addition> additions) { this(name, changes, additions, List.of(), null); }

        Proposal(String name, List<Change> changes, List<Addition> additions, Generation generation) {
            this(name, changes, additions, List.of(), generation);
        }
    }

    /** Public intent only; no credential identifiers or secrets may be generated. */
    public record CredentialSelection(String nodeTarget, String name, String selectionAction) { }

    /** Server-owned attempt accounting, separate from the model response schema. */
    public record Generation(int attempts, List<Diagnostic> rejected) { }
}
