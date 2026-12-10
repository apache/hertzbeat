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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import com.google.gson.JsonParser;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class InspectionAuthoringContractTest {
    @Test
    void rejectsStandaloneBrowserPhasesInLegacyPerCheckFlows() {
        var legacy = List.of(new InspectionAuthoringContract.Node("open", "login", Map.of()));
        for (String type : List.of("pageReady", "signIn")) {
            String response = "{\"name\":\"\",\"changes\":[],\"additions\":[{\"afterNodeId\":\"open\",\"type\":\""
                    + type + "\",\"fields\":{}}]}";
            var failure = assertThrows(InspectionAuthoringContract.InvalidProposal.class,
                    () -> InspectionAuthoringContract.proposal(response, legacy, "", java.util.Set.of("open")));
            assertEquals("TYPE", failure.diagnostic().reason());
        }
        var write = new InspectionAuthoringContract.Write("language@1", "Add a wait", "", legacy, List.of());
        var failure = assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> InspectionAuthoringContract.context(write));
        assertEquals("LEGACY_WORKFLOW_REBUILD_REQUIRED", failure.getMessage());
    }

    @Test
    void limitsModelOutputToAssertionsAndOrderedSubsetsOfExistingOperations() {
        var group = List.of(new InspectionAuthoringContract.Node("group", "stepGroup", Map.of("operations", List.of(
                Map.of("kind", "tap", "firstIdenticalIndex", 0), Map.of("kind", "tap", "firstIdenticalIndex", 0),
                Map.of("kind", "input", "firstIdenticalIndex", 2)))));
        String change = """
                {"name":"","changes":[{"nodeId":"group","field":"operations","value":%s}],"additions":[]}
                """;
        var accepted = InspectionAuthoringContract.proposal(change.formatted("[0,2]"), group, "group");
        assertEquals(1, accepted.changes().size());
        for (String invalid : List.of("[2,0]", "[]", "[0,1,2]", "[1,1]", "[-1]", "[0,3]", "[0.1]", "[true]")) {
            assertThrows(InspectionAuthoringContract.InvalidProposal.class,
                    () -> InspectionAuthoringContract.proposal(change.formatted(invalid), group, ""));
        }
        String additions = """
                {"name":"","changes":[],"additions":[{"afterNodeId":"open","type":"%s","fields":{"prompt":"Visible"}}]}
                """;
        var assertion = InspectionAuthoringContract.proposal(additions.formatted("naturalCheck"), nodes, "", java.util.Set.of("open"));
        assertEquals("Visible", assertion.additions().getFirst().fields().get("prompt"));
        for (String type : List.of("stepGroup", "signIn", "pageReady", "openPage")) {
            assertThrows(InspectionAuthoringContract.InvalidProposal.class,
                    () -> InspectionAuthoringContract.proposal(additions.formatted(type), nodes, "", java.util.Set.of("open")));
        }
        assertThrows(InspectionAuthoringContract.InvalidProposal.class, () -> InspectionAuthoringContract.proposal("""
                {"name":"","changes":[],"additions":[],"credentialSelections":[{"nodeTarget":"signin","name":"Account","selectionAction":"select"}]}
                """, List.of(new InspectionAuthoringContract.Node("signin", "signIn", Map.of())), ""));
    }

    private final List<InspectionAuthoringContract.Node> nodes = List.of(
            new InspectionAuthoringContract.Node("open", "openPage", Map.of("targetUrl", "https://synthetic.invalid/")),
            new InspectionAuthoringContract.Node("check", "naturalCheck", Map.of("prompt", "Manual assertion")));

    @Test
    void keepsDeterministicChecksAsAnchorsWithoutEditingTheirPrompts() {
        String edit = """
                {"name":"","changes":[{"nodeId":"check","field":"prompt","value":"Another condition"}],"additions":[]}
                """;
        String add = """
                {"name":"","changes":[],"additions":[{"afterNodeId":"check","type":"naturalCheck","fields":{"prompt":"A chart is visible"}}]}
                """;
        for (String mode : List.of("assertText", "assertElement", "assertRequest")) {
            var check = new InspectionAuthoringContract.Node("check", "naturalCheck",
                    Map.of("assertionMode", mode, "prompt", "Inactive prompt"));
            var write = new InspectionAuthoringContract.Write("language@1", "Add a separate chart check", "check",
                    List.of(check, new InspectionAuthoringContract.Node("end", "report", Map.of())),
                    List.of(new InspectionAuthoringContract.Edge("check", "end")));
            var context = JsonParser.parseString(InspectionAuthoringContract.context(write)).getAsJsonObject();
            var fields = context.getAsJsonArray("nodes").get(0).getAsJsonObject().getAsJsonObject("fields");
            assertEquals(java.util.Set.of("assertionMode"), fields.keySet());
            assertEquals(mode, fields.get("assertionMode").getAsString());
            var failure = assertThrows(InspectionAuthoringContract.InvalidProposal.class,
                    () -> InspectionAuthoringContract.proposal(edit, write.nodes(), "check"));
            assertEquals("FIELD", failure.diagnostic().reason());
            var proposal = InspectionAuthoringContract.proposal(add, write.nodes(), "check", InspectionAuthoringContract.insertableAfter(write));
            assertEquals("check", proposal.additions().getFirst().afterNodeId());
        }
    }

    @Test
    void rejectsUnsupportedAssertionModes() {
        for (var node : List.of(
                new InspectionAuthoringContract.Node("check", "naturalCheck", Map.of("assertionMode", "future")),
                new InspectionAuthoringContract.Node("open", "openPage", Map.of("assertionMode", "assert")))) {
            assertThrows(RuntimeException.class, () -> InspectionAuthoringContract.context(
                    new InspectionAuthoringContract.Write("model@1", "Review this check", "", List.of(node))));
        }
    }

    @Test
    void acceptsTypedLocalChangesWithoutExpandingTheSelectedScope() {
        var proposal = InspectionAuthoringContract.proposal("""
                {"name":"","changes":[{"nodeId":"check","field":"prompt","value":"Metric is 42"}],"additions":[]}
                """, nodes, "check");
        assertEquals("Metric is 42", proposal.changes().getFirst().value());
        assertThrows(RuntimeException.class, () -> InspectionAuthoringContract.proposal("""
                {"name":"","changes":[{"nodeId":"open","field":"targetUrl","value":"https://other.invalid"}],"additions":[]}
                """, nodes, "check"));
    }

    @Test
    void rejectsSecretsCodeUnknownFieldsAndInventedCredentialReferences() {
        assertThrows(RuntimeException.class, () -> InspectionAuthoringContract.context(
                new InspectionAuthoringContract.Write("model@1", "Create a check", "", List.of(
                        new InspectionAuthoringContract.Node("open", "signIn", Map.of("password", "synthetic-only"))))));
        for (String field : List.of("script", "credentialRef", "modelProfile", "scheduleEnabled")) {
            assertThrows(RuntimeException.class, () -> InspectionAuthoringContract.proposal(
                    "{\"name\":\"\",\"changes\":[{\"nodeId\":\"check\",\"field\":\"" + field
                            + "\",\"value\":\"untrusted\"}],\"additions\":[]}", nodes, ""));
        }
        assertThrows(RuntimeException.class, () -> InspectionAuthoringContract.proposal("""
                {"name":"","changes":[],"additions":[{"afterNodeId":"open","type":"shell","fields":{}}]}
                """, nodes, ""));
        assertThrows(RuntimeException.class, () -> InspectionAuthoringContract.proposal("""
                {"name":"","changes":[{"nodeId":"open","field":"targetUrl","value":"https://user:secret@synthetic.invalid"}],"additions":[]}
                """, nodes, ""));
    }

    @Test
    void rejectsCoercedNamesAndReplacingManualOperations() {
        assertThrows(RuntimeException.class, () -> InspectionAuthoringContract.proposal("""
                {"name":123,"changes":[{"nodeId":"check","field":"timeoutMs","value":30000}],"additions":[]}
                """, nodes, ""));
        var group = List.of(new InspectionAuthoringContract.Node("group", "stepGroup", Map.of()));
        assertThrows(RuntimeException.class, () -> InspectionAuthoringContract.proposal("""
                {"name":"","changes":[{"nodeId":"group","field":"operations","value":[{"kind":"wait","target":"Ready"}]}],"additions":[]}
                """, group, ""));
    }

    @Test
    void acceptsOnlyWholeJsonDocumentsIncludingBoundedFences() {
        String json = "{\"name\":\"\",\"changes\":[{\"nodeId\":\"check\",\"field\":\"prompt\",\"value\":\"Visible\"}],\"additions\":[]}";
        for (String wrapped : List.of(json, "```json\r\n" + json + "\r\n```", "```\n" + json + "\n```")) {
            assertEquals("Visible", InspectionAuthoringContract.proposal(wrapped, nodes, "").changes().getFirst().value());
        }
        for (String invalid : List.of("Explanation " + json, json + " trailing", "```js\n" + json + "\n```")) {
            assertThrows(RuntimeException.class, () -> InspectionAuthoringContract.proposal(invalid, nodes, ""));
        }
    }

    @Test
    void topologyRejectsPreReadinessTerminalAndBranchAnchorsAndDiagnosticsContainNoValues() {
        var phaseNodes = List.of(nodes.getFirst(), new InspectionAuthoringContract.Node("ready", "pageReady", Map.of()), nodes.getLast());
        var edges = List.of(new InspectionAuthoringContract.Edge("open", "ready"), new InspectionAuthoringContract.Edge("ready", "check"));
        var write = new InspectionAuthoringContract.Write("model@1", "Add an assertion", "", phaseNodes, edges);
        assertEquals(java.util.Set.of("ready"), InspectionAuthoringContract.insertableAfter(write));
        var branch = new InspectionAuthoringContract.Write("model@1", "Add an assertion", "", phaseNodes,
                List.of(edges.getFirst(), edges.getLast(), edges.getLast()));
        assertEquals(java.util.Set.of(), InspectionAuthoringContract.insertableAfter(branch));
        String addition = "{\"name\":\"\",\"changes\":[],\"additions\":[{\"afterNodeId\":\"check\",\"type\":\"pageReady\",\"fields\":{}}]}";
        var failure = assertThrows(InspectionAuthoringContract.InvalidProposal.class,
                () -> InspectionAuthoringContract.proposal(addition, nodes, "", java.util.Set.of("open")));
        assertEquals("ANCHOR", failure.diagnostic().reason());
        assertEquals("$.additions[0].afterNodeId", failure.diagnostic().path());
        var malformed = assertThrows(InspectionAuthoringContract.InvalidProposal.class,
                () -> InspectionAuthoringContract.proposal("{\"name\":\"private-value\",\"additions\":[]}", nodes, ""));
        assertEquals("$.changes", malformed.diagnostic().path());
        assertEquals(false, malformed.getMessage().contains("private-value"));
        assertEquals(false, malformed.diagnostic().toString().contains("private-value"));
    }

    @Test
    void refusesSimulatedBranchLogicThroughTitles() {
        var branch = List.of(new InspectionAuthoringContract.Node("branch", "condition", Map.of()));
        assertThrows(InspectionAuthoringContract.InvalidProposal.class, () -> InspectionAuthoringContract.proposal(
                "{\"name\":\"\",\"changes\":[{\"nodeId\":\"branch\",\"field\":\"title\",\"value\":\"Metric > 42\"}],\"additions\":[]}", branch, ""));
    }

    @Test
    void rejectsGeneratedReadinessWithoutCondition() {
        String response = "{\"name\":\"\",\"changes\":[],\"additions\":[{\"afterNodeId\":\"open\","
                + "\"type\":\"pageReady\",\"fields\":{\"readyText\":\"\"}}]}";
        var failure = assertThrows(InspectionAuthoringContract.InvalidProposal.class,
                () -> InspectionAuthoringContract.proposal(response, nodes, "", java.util.Set.of("open")));
        assertEquals("TYPE", failure.diagnostic().reason());
    }

}
