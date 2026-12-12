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

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

class InspectionBrowserPhaseOrderTest {
    static JsonObject chain(String... actions) {
        var definition = JsonParser.parseString("""
                {"inputSchema":{"type":"object"},"outputSchema":{"type":"object"},
                "graph":{"nodes":[{"id":"start","data":{"type":"start"}}],"edges":[]}}
                """).getAsJsonObject();
        var graph = definition.getAsJsonObject("graph");
        var nodes = graph.getAsJsonArray("nodes");
        String previous = "start";
        for (int index = 0; index < actions.length; index++) {
            String id = "phase" + index;
            var node = JsonParser.parseString("""
                    {"id":"%s","data":{"type":"hb.action","action":"%s","parameters":{},
                    "capability":"VISION","modelProfile":"synthetic@1","outputSchema":{"type":"object"}}}
                    """.formatted(id, actions[index]));
            nodes.add(node);
            edge(graph.getAsJsonArray("edges"), previous, id);
            previous = id;
        }
        nodes.add(JsonParser.parseString("{\"id\":\"end\",\"data\":{\"type\":\"end\"}}"));
        edge(graph.getAsJsonArray("edges"), previous, "end");
        return definition;
    }

    private static void edge(JsonArray edges, String source, String target) {
        var edge = new JsonObject();
        edge.addProperty("source", source);
        edge.addProperty("target", target);
        edges.add(edge);
    }

    @Test
    void recordedReplayNeedsNoModelButNaturalLanguageStillDoes() {
        var definition = chain("browserOpen", "browserReady", "browserCheck", "browserClose");
        var nodes = definition.getAsJsonObject("graph").getAsJsonArray("nodes");
        com.google.gson.JsonObject check = null;
        for (var node : nodes) {
            var data = node.getAsJsonObject().getAsJsonObject("data");
            if (data.has("action") && "browserCheck".equals(data.get("action").getAsString())) check = data;
        }
        check.remove("modelProfile");
        check.remove("capability");
        var parameters = check.getAsJsonObject("parameters");
        parameters.add("steps", com.google.gson.JsonParser.parseString("""
                [{"type":"tap","target":"Continue","locator":{"kind":"role","name":"Continue","role":"button"}}]
                """));
        assertDoesNotThrow(() -> WorkflowDefinitionValidator.validate(definition));
        parameters.add("steps", com.google.gson.JsonParser.parseString("""
                [{"type":"tap","target":"Continue"}]
                """));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> WorkflowDefinitionValidator.validate(definition));
        parameters.add("steps", com.google.gson.JsonParser.parseString("""
                [{"type":"assert","target":"Done"}]
                """));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> WorkflowDefinitionValidator.validate(definition));
        parameters.add("steps", new com.google.gson.JsonArray());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> WorkflowDefinitionValidator.validate(definition));
    }

    @Test void acceptsModelFreeSessionReuseAndManualLogin() {
        var definition = chain("browserOpen", "browserLogin", "browserReady", "browserCheck");
        var nodes = definition.getAsJsonObject("graph").getAsJsonArray("nodes");
        var open = nodes.get(1).getAsJsonObject().getAsJsonObject("data").getAsJsonObject("parameters");
        var login = nodes.get(2).getAsJsonObject().getAsJsonObject("data");
        login.remove("modelProfile");
        login.remove("capability");
        open.addProperty("sessionRef", "saved-session");
        assertDoesNotThrow(() -> WorkflowDefinitionValidator.validate(definition));
        login.addProperty("capability", "VISION");
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> WorkflowDefinitionValidator.validate(definition));
        login.remove("capability");
        open.remove("sessionRef");
        open.addProperty("credentialRef", "cred:fixture");
        var fields = JsonParser.parseString("""
                {"mode":"manual","readyText":"Signed in","usernameLabel":"Account","passwordLabel":"Password","submitLabel":"Sign in"}
                """).getAsJsonObject();
        open.add("login", fields);
        assertDoesNotThrow(() -> WorkflowDefinitionValidator.validate(definition));
        fields.addProperty("mode", "ai");
        assertEquals("MODEL_PROFILE_REQUIRED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> WorkflowDefinitionValidator.validate(definition)).getMessage());
        fields.addProperty("mode", "manual");
        fields.remove("submitLabel");
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> WorkflowDefinitionValidator.validate(definition));
    }

    @Test void rejectsReadinessBeforeLoginAndRepeatedLogin() {
        for (var definition : java.util.List.of(
                chain("browserOpen", "browserReady", "browserLogin", "browserCheck"),
                chain("browserOpen", "browserReady", "browserLogin", "browserReady", "browserCheck"),
                chain("browserOpen", "browserLogin", "browserReady", "browserLogin", "browserReady", "browserCheck"))) {
            assertEquals("BROWSER_PHASE_ORDER_INVALID", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> WorkflowDefinitionValidator.validate(definition)).getMessage());
        }
    }

    @Test void rejectsPathBypassingReadiness() {
        var definition = chain("browserOpen", "browserReady", "browserCheck");
        edge(definition.getAsJsonObject("graph").getAsJsonArray("edges"), "phase0", "phase2");
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> WorkflowDefinitionValidator.validate(definition));
    }

    @Test void acceptsNoLoginAndReadinessAfterLogin() {
        assertDoesNotThrow(() -> WorkflowDefinitionValidator.validate(chain("browserOpen", "browserReady", "browserCheck", "browserClose")));
        assertDoesNotThrow(() -> WorkflowDefinitionValidator.validate(chain("browserOpen", "browserLogin", "browserReady", "browserCheck", "browserClose")));
    }

    @Test void rejectsPathBypassingLogin() {
        var definition = chain("browserOpen", "browserLogin", "browserReady", "browserCheck");
        edge(definition.getAsJsonObject("graph").getAsJsonArray("edges"), "phase0", "phase2");
        assertEquals("BROWSER_PHASE_ORDER_INVALID", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> WorkflowDefinitionValidator.validate(definition)).getMessage());
    }
}
