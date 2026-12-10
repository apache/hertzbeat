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
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class InspectionSelectReplayAdmissionTest {

    private static final String STEPS = """
            [{"type":"select","target":"Region","value":"west","locator":{"kind":"label","name":"Region"},"sourceOrigin":"https://example.org"}]
            """;

    @Test
    void executionUsesUniqueOpenIndependentOfNodeArrayOrder() {
        var definition = InspectionBrowserPhaseOrderTest.chain("browserOpen", "browserReady", "browserCheck", "browserClose");
        var nodes = definition.getAsJsonObject("graph").getAsJsonArray("nodes");
        var open = nodes.get(1).getAsJsonObject().getAsJsonObject("data").getAsJsonObject("parameters");
        nodes.get(2).getAsJsonObject().getAsJsonObject("data").getAsJsonObject("parameters").addProperty("readyText", "Ready");
        var check = nodes.get(3).getAsJsonObject().getAsJsonObject("data").getAsJsonObject("parameters");
        check.add("steps", JsonParser.parseString(STEPS));
        open.addProperty("url", "HTTPS://EXAMPLE.ORG:443/start");
        assertDoesNotThrow(() -> WorkflowDefinitionValidator.validateExecution(definition));
        var first = nodes.remove(1);
        nodes.add(first);
        assertDoesNotThrow(() -> WorkflowDefinitionValidator.validateExecution(definition));
        for (String target : java.util.List.of("https://foreign.org", "", "file:///tmp")) {
            open.addProperty("url", target);
            assertEquals("BROWSER_REPLAY_UNSUPPORTED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> WorkflowDefinitionValidator.validateExecution(definition)).getMessage());
        }
        check.getAsJsonArray("steps").get(0).getAsJsonObject().remove("sourceOrigin");
        assertDoesNotThrow(() -> WorkflowDefinitionValidator.validateExecution(definition));
    }


    @Test
    void recordedSelectUnknownOrForeignTargetStaysEditableButCannotReturn() {
        for (String target : new String[] {null, "https://foreign.org"}) {
            var checkpoints = InspectionRecordingCheckpointTest.store(InspectionRecordingCheckpointTest.source());
            var source = checkpoints.save("alice", write(content(target)));
            var store = new InspectionRecordingStore(checkpoints);
            var owner = new InspectionRecordingStore.Owner("alice", "test");
            String client = UUID.randomUUID().toString();
            var draft = store.create(owner, new InspectionRecordingStore.Create(source.id(), 1,
                    "11111111-1111-4111-8111-111111111111", UUID.randomUUID().toString()));
            var claimed = store.claim(owner, draft.id(), draft.revision(), client);
            var edited = store.edit(owner, draft.id(), new InspectionRecordingStore.Edit(claimed.revision(), client, STEPS, "check", "root"));
            assertEquals("BROWSER_REPLAY_UNSUPPORTED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> store.ready(owner, draft.id(), edited.revision(), client)).getMessage());
            assertEquals(edited, store.get(owner, draft.id()));
        }
    }


    @Test
    void acknowledgementChecksDestinationTargetWithoutChangingOriginalDraft() {
        var checkpoints = InspectionRecordingCheckpointTest.store(InspectionRecordingCheckpointTest.source());
        var source = checkpoints.save("alice", write(content("https://example.org/start")));
        var store = new InspectionRecordingStore(checkpoints);
        var owner = new InspectionRecordingStore.Owner("alice", "test");
        String client = UUID.randomUUID().toString();
        var draft = store.create(owner, new InspectionRecordingStore.Create(source.id(), 1,
                "11111111-1111-4111-8111-111111111111", UUID.randomUUID().toString()));
        var claimed = store.claim(owner, draft.id(), draft.revision(), client);
        var edited = store.edit(owner, draft.id(), new InspectionRecordingStore.Edit(claimed.revision(), client, STEPS, "check", "root"));
        var returned = store.ready(owner, draft.id(), edited.revision(), client);
        String receipt = JsonParser.parseString(returned.editorJson()).getAsJsonObject().getAsJsonObject("recording").get("returnId").getAsString();
        var imported = content("https://foreign.org");
        var group = JsonParser.parseString("{\"id\":\"recording-" + receipt + "\",\"type\":\"stepGroup\",\"data\":{\"operations\":[]}}").getAsJsonObject();
        var operation = JsonParser.parseString(STEPS).getAsJsonArray().get(0).getAsJsonObject();
        operation.add("kind", operation.remove("type"));
        group.getAsJsonObject("data").getAsJsonArray("operations").add(operation);
        imported.getAsJsonObject("canvas").getAsJsonArray("nodes").add(group);
        var wrong = checkpoints.save("alice", write(imported));
        assertEquals("BROWSER_REPLAY_UNSUPPORTED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.acknowledge(owner, draft.id(), receipt, wrong.id())).getMessage());
        assertEquals(returned, store.get(owner, draft.id()));
        imported.getAsJsonObject("canvas").getAsJsonArray("nodes").get(1).getAsJsonObject().getAsJsonObject("data").addProperty("targetUrl", "https://example.org/start");
        var correct = checkpoints.save("alice", write(imported));
        assertDoesNotThrow(() -> store.acknowledge(owner, draft.id(), receipt, correct.id()));
    }

    private static JsonObject content(String target) {
        var content = JsonParser.parseString("{\"name\":\"Fixture\",\"nodeId\":\"check\",\"canvas\":{\"nodes\":[{\"id\":\"check\",\"type\":\"naturalCheck\",\"data\":{\"prompt\":\"Expected\"}}],"
                + "\"edges\":[]}}").getAsJsonObject();
        if (target != null) {
            var node = JsonParser.parseString("{\"id\":\"open\",\"type\":\"openPage\",\"data\":{}}").getAsJsonObject();
            node.getAsJsonObject("data").addProperty("targetUrl", target);
            content.getAsJsonObject("canvas").getAsJsonArray("nodes").add(node);
        }
        return content;
    }

    private static InspectionEditorCheckpointStore.Write write(JsonObject value) {
        return new InspectionEditorCheckpointStore.Write(null, 0, null, UUID.randomUUID().toString(), null, 0, value.toString(), UUID.randomUUID().toString());
    }
}
