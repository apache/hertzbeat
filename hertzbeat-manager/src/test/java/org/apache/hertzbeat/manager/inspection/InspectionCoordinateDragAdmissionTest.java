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

import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

class InspectionCoordinateDragAdmissionTest {
    @Test void executionAdmitsOnlyExplicitSameOriginMainFrameCoordinateDrag() {
        var definition = InspectionBrowserPhaseOrderTest.chain("browserOpen", "browserReady", "browserCheck", "browserClose");
        var nodes = definition.getAsJsonObject("graph").getAsJsonArray("nodes");
        var open = nodes.get(1).getAsJsonObject().getAsJsonObject("data").getAsJsonObject("parameters");
        var check = nodes.get(3).getAsJsonObject().getAsJsonObject("data").getAsJsonObject("parameters");
        nodes.get(2).getAsJsonObject().getAsJsonObject("data").getAsJsonObject("parameters").addProperty("readyText", "Ready");
        open.addProperty("url", "https://example.org/start");
        var step = JsonParser.parseString("""
                {"type":"drag","target":"Slider","locator":{"kind":"id","name":"Slider"},"dx":10,"dy":20,"sourceOrigin":"https://example.org"}
                """).getAsJsonObject();
        var steps = new com.google.gson.JsonArray();
        steps.add(step);
        check.add("steps", steps);
        assertDoesNotThrow(() -> WorkflowDefinitionValidator.validate(definition));
        rejected(definition);
        open.addProperty("replayProfile", "authorized-site-v1");
        check.addProperty("replayProfile", "authorized-site-v1");
        assertDoesNotThrow(() -> WorkflowDefinitionValidator.validateExecution(definition));
        step.addProperty("sourceOrigin", "https://foreign.org");
        rejected(definition);
        step.addProperty("sourceOrigin", "https://example.org");
        step.getAsJsonObject("locator").add("frames", JsonParser.parseString("[{\"kind\":\"id\",\"name\":\"frame\"}]"));
        rejected(definition);
        step.getAsJsonObject("locator").remove("frames");
        step.addProperty("type", "dragdrop");
        step.remove("dx");
        step.remove("dy");
        step.add("destination", JsonParser.parseString("{\"kind\":\"id\",\"name\":\"Destination\"}"));
        rejected(definition);
        step.remove("sourceOrigin");
        assertDoesNotThrow(() -> WorkflowDefinitionValidator.validateExecution(definition));
    }

    private static void rejected(com.google.gson.JsonObject definition) {
        assertEquals("BROWSER_REPLAY_UNSUPPORTED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> WorkflowDefinitionValidator.validateExecution(definition)).getMessage());
    }
}
