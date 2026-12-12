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

import org.junit.jupiter.api.Test;

class BrowserInspectionPlanAdapterTest {

    private final BrowserInspectionPlanAdapter adapter = new BrowserInspectionPlanAdapter();

    @Test
    void lowersOrderedWorkflowNodesToExistingTypedWorkerSteps() {
        var plan = adapter.adapt("https://fixture.example/", workflow(""));

        assertEquals("https://fixture.example/", plan.targetUrl());
        assertEquals(3, plan.steps().size());
        assertEquals("wait", plan.steps().get(0).type());
        assertEquals("tap", plan.steps().get(1).type());
        assertEquals("assert", plan.steps().get(2).type());
        assertEquals("node-group", plan.stepNodeIds().get(0));
        assertEquals("node-group", plan.stepNodeIds().get(1));
        assertEquals("node-check", plan.stepNodeIds().get(2));
        assertEquals("node-start", plan.sessionNodeId());
        assertEquals("node-condition", plan.conditionNodeId());
        assertEquals("node-pass", plan.passReportNodeId());
        assertEquals("node-fail", plan.failReportNodeId());
    }

    @Test
    void lowersMultipleCanvasActionNodesInConnectedOrder() {
        String planJson = workflow("")
                .replace("{\"id\":\"node-check\",", "{\"id\":\"node-extra-group\",\"type\":\"stepGroup\","
                        + "\"data\":{\"groupRef\":\"group-2\",\"operations\":[{\"kind\":\"wait\",\"target\":\"Details\"}]}},"
                        + "{\"id\":\"node-check\",")
                .replace("\"targetNodeID\":\"node-check\",\"targetPortID\":\"in\"},\n"
                                + "  {\"sourceNodeID\":\"node-check\"",
                        "\"targetNodeID\":\"node-extra-group\",\"targetPortID\":\"in\"},\n"
                                + "  {\"sourceNodeID\":\"node-extra-group\",\"sourcePortID\":\"next\",\"targetNodeID\":\"node-check\",\"targetPortID\":\"in\"},\n"
                                + "  {\"sourceNodeID\":\"node-check\"");

        var plan = adapter.adapt("https://fixture.example/", planJson);
        assertEquals(4, plan.steps().size());
        assertEquals("wait", plan.steps().get(2).type());
        assertEquals("node-extra-group", plan.stepNodeIds().get(2));
    }

    @Test
    void preservesCredentialReferenceForExecutionTimeResolution() {
        String definition = workflow("\"credentialRef\":\"fixture-account-ref\",");
        adapter.validateForSave("https://fixture.example/", definition);
        assertEquals("fixture-account-ref", adapter.adapt("https://fixture.example/", definition).credentialRef());
    }

    @Test
    void rejectsRawSecretFieldsAndInlineInputValues() {
        String rawPassword = workflow("").replace("\"title\":\"Session\"", "\"title\":\"Session\",\"password\":\"raw\"");
        var passwordError = assertThrows(BrowserInspectionPlanAdapter.PlanValidationException.class,
                () -> adapter.validateForSave("https://fixture.example/", rawPassword));
        assertEquals("RAW_SECRET_FIELD_FORBIDDEN", passwordError.code());

        String inlineValue = workflow("").replace("\"kind\":\"tap\",\"target\":\"Account menu\"",
                "\"kind\":\"tap\",\"target\":\"Account menu\",\"value\":\"secret\"");
        var valueError = assertThrows(BrowserInspectionPlanAdapter.PlanValidationException.class,
                () -> adapter.validateForSave("https://fixture.example/", inlineValue));
        assertEquals("RAW_SECRET_FIELD_FORBIDDEN", valueError.code());
    }

    @Test
    void rejectsUnknownNodesAndMalformedBranches() {
        String unknownNode = workflow("").replace("\"type\":\"stepGroup\"", "\"type\":\"shell\"");
        var unknown = assertThrows(BrowserInspectionPlanAdapter.PlanValidationException.class,
                () -> adapter.validateForSave("https://fixture.example/", unknownNode));
        assertEquals("UNSUPPORTED_PLAN_NODE", unknown.code());

        String missingBranch = workflow("").replace("\"sourcePortID\":\"fail\"", "\"sourcePortID\":\"pass\"");
        var branch = assertThrows(BrowserInspectionPlanAdapter.PlanValidationException.class,
                () -> adapter.validateForSave("https://fixture.example/", missingBranch));
        assertEquals("INVALID_PLAN_BRANCH", branch.code());
    }

    @Test
    void rejectsEdgesLeavingTerminalReports() {
        String invalid = workflow("").replace("\"edges\":[", "\"edges\":[{\"sourceNodeID\":\"node-pass\","
                + "\"sourcePortID\":\"next\",\"targetNodeID\":\"node-start\",\"targetPortID\":\"in\"},");
        assertThrows(BrowserInspectionPlanAdapter.PlanValidationException.class,
                () -> adapter.adapt("https://fixture.example/", invalid));
    }

    @Test
    void expandsPublicVariablesInReferencedGroupsAndAssertions() {
        String definition = workflow("").replace("\"nodes\":[", "\"variables\":{\"heading\":\"Dashboard heading\"},\"nodes\":[")
                .replace("\"target\":\"Dashboard heading\"", "\"target\":\"{{vars.heading}}\"")
                .replace("Confirm Service ready appears", "Confirm {{vars.heading}} appears");
        var plan = adapter.adapt("https://fixture.example/", definition);
        assertEquals("Dashboard heading", plan.steps().getFirst().target());
        assertEquals("Confirm Dashboard heading appears", plan.steps().getLast().target());
    }

    @Test
    void rejectsUndefinedVariablesExpressionsAndAmbiguousGroups() {
        String undefined = workflow("").replace("Dashboard heading", "{{vars.missing}}");
        assertEquals("PLAN_VARIABLE_UNDEFINED", assertThrows(BrowserInspectionPlanAdapter.PlanValidationException.class,
                () -> adapter.adapt("https://fixture.example/", undefined)).code());
        String expression = workflow("").replace("Dashboard heading", "{{process.env.KEY}}");
        assertEquals("INVALID_PLAN_TEMPLATE", assertThrows(BrowserInspectionPlanAdapter.PlanValidationException.class,
                () -> adapter.adapt("https://fixture.example/", expression)).code());
        String duplicate = workflow("").replace("\"reusableGroups\":[", "\"reusableGroups\":[{\"id\":\"group-1\","
                + "\"operations\":[{\"kind\":\"wait\",\"target\":\"Unused\"}]},");
        assertEquals("DUPLICATE_REUSABLE_GROUP", assertThrows(BrowserInspectionPlanAdapter.PlanValidationException.class,
                () -> adapter.adapt("https://fixture.example/", duplicate)).code());
    }

    static String workflow(String loginData) {
        return """
                {"nodes":[
                  {"id":"node-start","type":"login","data":{%s"title":"Session"},"meta":{"isStart":true}},
                  {"id":"node-group","type":"stepGroup","data":{"groupRef":"group-1"}},
                  {"id":"node-check","type":"naturalCheck","data":{"prompt":"Confirm Service ready appears"}},
                  {"id":"node-condition","type":"condition","data":{"expression":"naturalCheck.passed === true"}},
                  {"id":"node-pass","type":"report","data":{"title":"Pass report"},"meta":{"isNodeEnd":true}},
                  {"id":"node-fail","type":"report","data":{"title":"Failure report"},"meta":{"isNodeEnd":true}}],
                 "edges":[
                  {"sourceNodeID":"node-start","sourcePortID":"next","targetNodeID":"node-group","targetPortID":"in"},
                  {"sourceNodeID":"node-group","sourcePortID":"next","targetNodeID":"node-check","targetPortID":"in"},
                  {"sourceNodeID":"node-check","sourcePortID":"next","targetNodeID":"node-condition","targetPortID":"in"},
                  {"sourceNodeID":"node-condition","sourcePortID":"pass","targetNodeID":"node-pass","targetPortID":"in"},
                  {"sourceNodeID":"node-condition","sourcePortID":"fail","targetNodeID":"node-fail","targetPortID":"in"}],
                 "reusableGroups":[{"id":"group-1","operations":[
                   {"kind":"wait","target":"Dashboard heading"},
                   {"kind":"tap","target":"Account menu"}]}]}
                """.formatted(loginData);
    }
}
