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
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.google.gson.Gson;
import com.google.gson.JsonParser;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class InspectionRecordingStoreTest {
    private static final String RUN = "11111111-1111-4111-8111-111111111111";
    private static final String CONTENT = "{\"name\":\"Original flow\",\"nodeId\":\"check\",\"canvas\":{\"nodes\":["
            + "{\"id\":\"check\",\"type\":\"naturalCheck\",\"meta\":{\"position\":{\"x\":80,\"y\":210}},"
            + "\"data\":{\"prompt\":\"Expected marker\"}}],\"edges\":[]}}";

    private static InspectionRecordingStore.Edit mvcEdit(String json) throws Exception {
        var input = new org.springframework.mock.http.MockHttpInputMessage(json.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        input.getHeaders().setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
        return (InspectionRecordingStore.Edit) new org.springframework.http.converter.json.JacksonJsonHttpMessageConverter()
                .read(InspectionRecordingStore.Edit.class, input);
    }

    @Test
    void validatesReviewAssertionsUsingTheExecutableStepContract() {
        for (String valid : java.util.List.of("""
                {"type":"assert","target":"Does the chart show a line?"}""",
                "{\"type\":\"assertText\",\"target\":\"Orders\"}", "{\"type\":\"assertElement\",\"target\":\"#chart\"}",
                "{\"type\":\"assertRequest\",\"target\":\"/api/orders\"}")) {
            InspectionRecordingDraft.assertion(JsonParser.parseString(valid).getAsJsonObject());
        }
        for (String invalid : java.util.List.of("{\"type\":\"tap\",\"target\":\"Next\"}",
                "{\"type\":\"assert\",\"target\":\"Chart\",\"value\":\"ignored\"}",
                "{\"type\":\"assertText\",\"target\":\" \"}", "{\"type\":\"assertRequest\",\"target\":\"https://example.com/orders\"}",
                "{\"type\":\"assertRequest\",\"target\":\"/orders\",\"value\":204}",
                "{\"type\":\"assertElement\",\"target\":\"div\",\"locator\":{}}")) {
            assertThrows(IllegalArgumentException.class, () -> InspectionRecordingDraft.assertion(JsonParser.parseString(invalid).getAsJsonObject()));
        }
    }

    @Test
    void savesTheFinalAssertionWithTheWriterAndChecksItInTheImportedGraph() {
        var fixture = fixture();
        var recordings = fixture.recordings;
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        String client = UUID.randomUUID().toString();
        String id = recordings.create(owner, new InspectionRecordingStore.Create(fixture.source.id(), 1, RUN, client)).id();
        var claimed = recordings.claim(owner, id, 1, client);
        String steps = "[{\"type\":\"navigate\",\"target\":\"/orders\"}]";
        var reviewed = recordings.edit(owner, id, new InspectionRecordingStore.Edit(claimed.revision(), client, steps, "", "root"));
        var expected = tools.jackson.databind.json.JsonMapper.builder().build().readTree("""
                {"type":"assertRequest","target":"/orders","value":"204"}
                """);
        var write = new InspectionRecordingStore.Assertion(client, reviewed.revision(), "check", expected);
        assertThrows(RuntimeException.class, () -> recordings.assertion(owner, id, new InspectionRecordingStore.Assertion(
                UUID.randomUUID().toString(), reviewed.revision(), "check", expected)));
        assertThrows(RuntimeException.class, () -> recordings.assertion(owner, id, new InspectionRecordingStore.Assertion(
                client, reviewed.revision(), "missing", expected)));
        var saved = recordings.assertion(owner, id, write);
        assertThrows(RuntimeException.class, () -> recordings.assertion(owner, id, write));
        var persisted = JsonParser.parseString(recordings.get(owner, id).editorJson()).getAsJsonObject().getAsJsonObject("recording");
        assertEquals(JsonParser.parseString(expected.toString()), persisted.get("reviewAssertion"));
        assertEquals("check", persisted.get("targetNodeId").getAsString());
        var cleared = recordings.edit(owner, id, new InspectionRecordingStore.Edit(saved.revision(), client, steps, "", "root"));
        assertFalse(JsonParser.parseString(cleared.editorJson()).getAsJsonObject().getAsJsonObject("recording").has("reviewAssertion"));
        var restored = recordings.assertion(owner, id, new InspectionRecordingStore.Assertion(client, cleared.revision(), "check", expected));
        var ready = recordings.ready(owner, id, restored.revision(), client);
        assertThrows(RuntimeException.class, () -> recordings.assertion(owner, id, new InspectionRecordingStore.Assertion(client, ready.revision(), "check", expected)));
        String receipt = JsonParser.parseString(ready.editorJson()).getAsJsonObject().getAsJsonObject("recording").get("returnId").getAsString();
        var imported = JsonParser.parseString(CONTENT).getAsJsonObject();
        var canvas = imported.getAsJsonObject("canvas");
        canvas.getAsJsonArray("nodes").add(JsonParser.parseString("""
                {"id":"recording-%s","type":"stepGroup","data":{"operations":[{"kind":"navigate","target":"/orders"}]}}
                """.formatted(receipt)));
        canvas.getAsJsonArray("edges").add(JsonParser.parseString("""
                {"sourceNodeID":"recording-%s","targetNodeID":"check"}
                """.formatted(receipt)));
        var data = canvas.getAsJsonArray("nodes").get(0).getAsJsonObject().getAsJsonObject("data");
        data.addProperty("assertionMode", "assertRequest");
        data.addProperty("assertRequest", "/orders");
        java.util.function.Supplier<String> checkpoint = () -> fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(
                null, 0, null, client, null, 0, imported.toString(), UUID.randomUUID().toString())).id();
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> recordings.acknowledge(owner, id, receipt, checkpoint.get()));
        data.addProperty("assertRequestStatus", "204");
        var done = recordings.acknowledge(owner, id, receipt, checkpoint.get());
        assertThrows(RuntimeException.class, () -> recordings.assertion(owner, id, new InspectionRecordingStore.Assertion(client, done.revision(), "check", expected)));
    }

    private static String profileJson(int revision, String client, String steps, String profile) {
        var body = new com.google.gson.JsonObject();
        body.addProperty("expectedRevision", revision);
        body.addProperty("clientId", client);
        body.addProperty("stepsJson", steps);
        body.addProperty("targetNodeId", "check");
        body.addProperty("scope", "root");
        if (profile != null) body.addProperty("replayProfile", profile);
        return body.toString();
    }

    @Test
    void rejectsAuthenticationActionValuesAndUnboundedMetadata() {
        var recording = JsonParser.parseString("{\"steps\":[],\"captureSteps\":[],\"authentication\":{\"state\":\"pending\",\"afterStep\":0}}").getAsJsonObject();
        var auth = recording.getAsJsonObject("authentication");
        for (String bad : java.util.List.of("null", "{}", "[123]", "[null]", "[\"secret-value\"]", "[{\"type\":\"password\",\"value\":\"secret\"}]")) {
            auth.add("actions", JsonParser.parseString(bad));
            assertEquals("INVALID_RECORDING_AUTHENTICATION", assertThrows(IllegalArgumentException.class,
                    () -> InspectionRecordingAuthentication.validate(recording)).getMessage());
        }
        auth.add("actions", new com.google.gson.Gson().toJsonTree(java.util.Collections.nCopies(33, "password")));
        assertThrows(IllegalArgumentException.class, () -> InspectionRecordingAuthentication.validate(recording));
    }

    @Test
    void capturesAuthenticationActionChangesWithoutAddingExecutableSteps() {
        var recording = JsonParser.parseString("{\"steps\":[],\"captureSteps\":[]}").getAsJsonObject();
        for (String actions : java.util.List.of("[\"username\"]", "[\"username\",\"password\",\"submit\"]")) {
            var boundary = org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply.RecordingAuthentication.parse(
                    JsonParser.parseString("{\"afterStep\":0,\"state\":\"pending\",\"actions\":" + actions + "}").getAsJsonObject(), 0);
            InspectionRecordingAuthentication.capture(recording,
                    new org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply(null, java.util.List.of(), null,
                            null, null, null, null, boundary));
            InspectionRecordingAuthentication.validate(recording);
            assertEquals(JsonParser.parseString(actions), recording.getAsJsonObject("authentication").get("actions"));
            assertEquals(0, recording.getAsJsonArray("steps").size());
        }
    }

    @Test
    void actualMvcConverterReadsExplicitReplayProfile() throws Exception {
        var converter = new org.springframework.http.converter.json.JacksonJsonHttpMessageConverter();
        var input = new org.springframework.mock.http.MockHttpInputMessage("""
                {"expectedRevision":30,"clientId":"11111111-1111-4111-8111-111111111111",
                 "stepsJson":"[]","targetNodeId":"check","scope":"root","replayProfile":"authorized-site-v1"}
                """.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        input.getHeaders().setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
        var edit = (InspectionRecordingStore.Edit) converter.read(InspectionRecordingStore.Edit.class, input);
        assertEquals("authorized-site-v1", edit.replayProfileValue());
    }

    @Test
    void acknowledgeRequiresMatchingProfileEvenForNavigationSupportedInBothModes() {
        var fixture = fixture();
        var content = JsonParser.parseString(CONTENT).getAsJsonObject();
        content.getAsJsonObject("canvas").getAsJsonArray("nodes").add(JsonParser.parseString("""
                {"id":"open","type":"openPage","data":{"targetUrl":"https://example.com/","replayProfile":"authorized-site-v1"}}
                """));
        var source = fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), null, 0, content.toString(), UUID.randomUUID().toString()));
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        String client = UUID.randomUUID().toString();
        var draft = fixture.recordings.create(owner, new InspectionRecordingStore.Create(source.id(), 1, RUN, UUID.randomUUID().toString()));
        var claimed = fixture.recordings.claim(owner, draft.id(), 1, client);
        String steps = "[{\"type\":\"navigate\",\"target\":\"/next\",\"sourceOrigin\":\"https://foreign.com\"}]";
        var edited = fixture.recordings.edit(owner, draft.id(), new InspectionRecordingStore.Edit(claimed.revision(), client, steps, "check", "root"));
        var ready = fixture.recordings.ready(owner, draft.id(), edited.revision(), client);
        String receipt = JsonParser.parseString(ready.editorJson()).getAsJsonObject().getAsJsonObject("recording").get("returnId").getAsString();
        var group = JsonParser.parseString("{\"id\":\"recording-" + receipt + "\",\"type\":\"stepGroup\",\"data\":{\"operations\":[]}}").getAsJsonObject();
        var operation = JsonParser.parseString(steps).getAsJsonArray().get(0).getAsJsonObject();
        operation.add("kind", operation.remove("type"));
        group.getAsJsonObject("data").getAsJsonArray("operations").add(operation);
        content.getAsJsonObject("canvas").getAsJsonArray("nodes").add(group);
        var strict = content.deepCopy();
        InspectionReplayProfile.edit(strict, "strict");
        var wrong = fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), null, 0, strict.toString(), UUID.randomUUID().toString()));
        assertEquals("RECORDING_DRAFT_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> fixture.recordings.acknowledge(owner, draft.id(), receipt, wrong.id())).getMessage());
        assertEquals(ready, fixture.recordings.get(owner, draft.id()));
        var correct = fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), null, 0, content.toString(), UUID.randomUUID().toString()));
        assertEquals("imported", JsonParser.parseString(fixture.recordings.acknowledge(owner, draft.id(), receipt, correct.id()).editorJson())
                .getAsJsonObject().getAsJsonObject("recording").get("phase").getAsString());
    }

    @Test
    void checkpointRejectsUnknownProfileAndAmbiguousOrdinaryOpening() {
        var fixture = fixture();
        var content = JsonParser.parseString(CONTENT).getAsJsonObject();
        var open = JsonParser.parseString("""
                {"id":"open","type":"openPage","data":{"targetUrl":"https://example.com/","replayProfile":"unknown"}}
                """).getAsJsonObject();
        content.getAsJsonObject("canvas").getAsJsonArray("nodes").add(open);
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.checkpoints.save("alice",
                new InspectionEditorCheckpointStore.Write(null, 0, null, UUID.randomUUID().toString(), null, 0, content.toString(), UUID.randomUUID().toString())));
        open.getAsJsonObject("data").addProperty("replayProfile", "authorized-site-v1");
        var another = open.deepCopy();
        another.addProperty("id", "second");
        content.getAsJsonObject("canvas").getAsJsonArray("nodes").add(another);
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.checkpoints.save("alice",
                new InspectionEditorCheckpointStore.Write(null, 0, null, UUID.randomUUID().toString(), null, 0, content.toString(), UUID.randomUUID().toString())));
    }

    @Test
    void explicitOrdinaryProfilePreservesSourceBaselineAndCanReturnToStrict() throws Exception {
        var fixture = fixture();
        var content = JsonParser.parseString(CONTENT).getAsJsonObject();
        content.getAsJsonObject("canvas").getAsJsonArray("nodes").add(JsonParser.parseString("""
                {"id":"open","type":"openPage","data":{"targetUrl":"https://example.com/start"}}
                """));
        var source = fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), null, 0, content.toString(), UUID.randomUUID().toString()));
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        String client = UUID.randomUUID().toString();
        var draft = fixture.recordings.create(owner, new InspectionRecordingStore.Create(source.id(), 1, RUN, UUID.randomUUID().toString()));
        var claimed = fixture.recordings.claim(owner, draft.id(), 1, client);
        String steps = """
                [{"type":"tap","target":"Next","locator":{"kind":"id","name":"Next"},"sourceOrigin":"https://example.com"}]
                """;
        var live = fixture.recordings.update(owner, draft.id(), client, claimed.revision(), r -> r.addProperty("phase", "recording"));
        var liveEdit = fixture.recordings.edit(owner, draft.id(), new InspectionRecordingStore.Edit(live.revision(), client,
                "[]", "", "", "strict"));
        assertEquals("recording", JsonParser.parseString(liveEdit.editorJson()).getAsJsonObject().getAsJsonObject("recording").get("phase").getAsString());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.recordings.edit(owner, draft.id(),
                new InspectionRecordingStore.Edit(liveEdit.revision(), client, steps, "check", "root", "authorized-site-v1")));
        claimed = fixture.recordings.update(owner, draft.id(), client, liveEdit.revision(), r -> r.addProperty("phase", "idle"));
        var strict = fixture.recordings.edit(owner, draft.id(), new InspectionRecordingStore.Edit(claimed.revision(), client, steps, "check", "root"));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.recordings.ready(owner, draft.id(), strict.revision(), client));
        var ordinary = fixture.recordings.edit(owner, draft.id(), mvcEdit(profileJson(strict.revision(), client, steps, "authorized-site-v1")));
        var doc = JsonParser.parseString(ordinary.editorJson()).getAsJsonObject();
        assertEquals("authorized-site-v1", InspectionReplayProfile.read(doc));
        assertEquals("strict", doc.getAsJsonObject("recording").get("sourceReplayProfile").getAsString());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.recordings.edit(owner, draft.id(),
                new InspectionRecordingStore.Edit(strict.revision(), client, steps, "check", "root", "strict")));
        assertEquals(ordinary, fixture.recordings.get(owner, draft.id()));
        var preserved = fixture.recordings.edit(owner, draft.id(), mvcEdit(profileJson(ordinary.revision(), client, steps, null)));
        assertEquals("authorized-site-v1", InspectionReplayProfile.read(JsonParser.parseString(preserved.editorJson()).getAsJsonObject()));
        var returned = fixture.recordings.ready(owner, draft.id(), preserved.revision(), client);
        var reset = fixture.recordings.edit(owner, draft.id(), mvcEdit(profileJson(returned.revision(), client, steps, "strict")));
        var review = JsonParser.parseString(reset.editorJson()).getAsJsonObject().getAsJsonObject("recording");
        assertEquals("review", review.get("phase").getAsString());
        assertFalse(review.has("returnId"));
        assertEquals(null, InspectionReplayProfile.read(JsonParser.parseString(reset.editorJson()).getAsJsonObject()));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.recordings.ready(owner, draft.id(), reset.revision(), client));
        assertEquals("strict", JsonParser.parseString(reset.editorJson()).getAsJsonObject().getAsJsonObject("recording").get("sourceReplayProfile").getAsString());
    }

    @Test
    void editProfileRequestDistinguishesOmissionFromNullAndRejectsUnknownValues() throws Exception {
        var absent = mvcEdit(profileJson(30, "client", "[]", null));
        assertEquals(null, absent.replayProfileValue());
        for (String value : java.util.List.of("null", "false", "12", "{}", "[]", "\"unknown\"")) {
            var edit = mvcEdit("{\"expectedRevision\":30,\"replayProfile\":" + value + "}");
            assertThrows(IllegalArgumentException.class, edit::replayProfileValue);
        }
    }

    @Test
    void rejectedOriginAwareRestartKeepsLegacyDraftEditableAndReturnable() {
        var fixture = fixture();
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        String client = UUID.randomUUID().toString();
        var draft = fixture.recordings.create(owner, new InspectionRecordingStore.Create(fixture.source.id(), 1, RUN, UUID.randomUUID().toString()));
        var claimed = fixture.recordings.claim(owner, draft.id(), 1, client);
        String steps = "[{\"type\":\"tap\",\"target\":\"Next\"}]";
        var edited = fixture.recordings.edit(owner, draft.id(), new InspectionRecordingStore.Edit(claimed.revision(), client, steps, "check", "root"));
        var runtime = new InspectionRecordingRuntime(fixture.recordings, org.mockito.Mockito.mock(InspectionBrowserFlows.class));
        assertEquals("RECORDING_LEGACY_DRAFT_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> runtime.command(owner, draft.id(), client, "root",
                        new org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand(
                                "record", "record", null, null, null, true, null, null))).getMessage());
        assertEquals(edited, fixture.recordings.get(owner, draft.id()));
        var saved = fixture.recordings.edit(owner, draft.id(), new InspectionRecordingStore.Edit(edited.revision(), client, steps, "check", "root"));
        var returned = fixture.recordings.ready(owner, draft.id(), saved.revision(), client);
        assertEquals("returned", JsonParser.parseString(returned.editorJson()).getAsJsonObject().getAsJsonObject("recording").get("phase").getAsString());
    }

    @Test
    void originAwareLatchSurvivesEmptyEditsAndRejectsDowngrade() {
        var fixture = fixture();
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        String client = UUID.randomUUID().toString();
        var draft = fixture.recordings.create(owner, new InspectionRecordingStore.Create(fixture.source.id(), 1, RUN, UUID.randomUUID().toString()));
        fixture.recordings.claim(owner, draft.id(), 1, client);
        fixture.recordings.update(owner, draft.id(), client, recording -> recording.addProperty("originAware", true));
        var current = fixture.recordings.get(owner, draft.id());
        var empty = fixture.recordings.edit(owner, draft.id(), new InspectionRecordingStore.Edit(current.revision(), client, "[]", "check", "root"));
        assertEquals("BROWSER_REPLAY_UNSUPPORTED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> fixture.recordings.edit(owner, draft.id(), new InspectionRecordingStore.Edit(empty.revision(), client,
                        "[{\"type\":\"tap\",\"target\":\"Next\"}]", "check", "root"))).getMessage());
        assertEquals(empty, fixture.recordings.get(owner, draft.id()));
    }

    @Test
    void unsupportedOriginAwareDraftCanBeEditedButNotReturned() {
        var fixture = fixture();
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        String client = UUID.randomUUID().toString();
        var draft = fixture.recordings.create(owner, new InspectionRecordingStore.Create(fixture.source.id(), 1, RUN, UUID.randomUUID().toString()));
        var claimed = fixture.recordings.claim(owner, draft.id(), 1, client);
        var edited = fixture.recordings.edit(owner, draft.id(), new InspectionRecordingStore.Edit(claimed.revision(), client,
                """
                [{"type":"tap","target":"Next","locator":{"kind":"id","name":"Next"},"sourceOrigin":"https://example.com"}]
                """, "check", "root"));
        assertEquals("BROWSER_REPLAY_UNSUPPORTED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> fixture.recordings.ready(owner, draft.id(), edited.revision(), client)).getMessage());
        assertEquals(edited, fixture.recordings.get(owner, draft.id()));
        String receipt = UUID.randomUUID().toString();
        fixture.recordings.update(owner, draft.id(), client, recording -> {
            recording.addProperty("phase", "returned");
            recording.addProperty("returnId", receipt);
        });
        var returned = fixture.recordings.get(owner, draft.id());
        assertEquals("BROWSER_REPLAY_UNSUPPORTED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> fixture.recordings.acknowledge(owner, draft.id(), receipt, UUID.randomUUID().toString())).getMessage());
        assertEquals(returned, fixture.recordings.get(owner, draft.id()));
    }

    @Test
    void recordingIsOwnerAndWorkspaceScopedAndNeverExposesTheWriterIdentity() {
        var fixture = fixture();
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        var draft = fixture.recordings.create(owner, new InspectionRecordingStore.Create(fixture.source.id(),
                fixture.source.revision(), RUN, UUID.randomUUID().toString()));
        String client = UUID.randomUUID().toString();
        var claimed = fixture.recordings.claim(owner, draft.id(), draft.revision(), client);
        assertFalse(new Gson().toJson(claimed).contains(client));
        assertFalse(new Gson().toJson(claimed).contains("editorSessionId"));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.recordings.get(
                new InspectionRecordingStore.Owner("bob", "workspace-a"), draft.id()));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.recordings.get(
                new InspectionRecordingStore.Owner("alice", "workspace-b"), draft.id()));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.checkpoints.get("alice", draft.id()));
        assertEquals(CONTENT, fixture.checkpoints.get("alice", fixture.source.id()).editorJson());
    }

    @Test
    void explicitClaimFencesTheOldDocumentAndRetainsStepsAcrossStoreRecreation() {
        var fixture = fixture();
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        var draft = fixture.recordings.create(owner, new InspectionRecordingStore.Create(fixture.source.id(), 1, RUN, UUID.randomUUID().toString()));
        String first = UUID.randomUUID().toString();
        String second = UUID.randomUUID().toString();
        var held = fixture.recordings.claim(owner, draft.id(), draft.revision(), first);
        var saved = fixture.recordings.edit(owner, draft.id(), new InspectionRecordingStore.Edit(held.revision(), first,
                "[{\"type\":\"tap\",\"target\":\"Apply\"}]", "check", "root"));
        var recreated = new InspectionRecordingStore(fixture.checkpoints);
        var transferred = recreated.claim(owner, saved.id(), saved.revision(), second);
        assertEquals(1, JsonParser.parseString(transferred.editorJson()).getAsJsonObject().getAsJsonObject("recording")
                .getAsJsonArray("steps").size());
        assertEquals("RECORDING_DOCUMENT_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> recreated.edit(owner, saved.id(), new InspectionRecordingStore.Edit(transferred.revision(), first,
                        "[]", "check", "root"))).getMessage());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> recreated.claim(owner, saved.id(), saved.revision(), first));
        assertEquals(transferred.revision(), recreated.get(owner, saved.id()).revision());
    }

    @Test
    void cannotCreateFromAnotherOwnersOrAnAdvancedSourceCheckpoint() {
        var fixture = fixture();
        var request = new InspectionRecordingStore.Create(fixture.source.id(), 1, RUN, UUID.randomUUID().toString());
        assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> fixture.recordings.create(new InspectionRecordingStore.Owner("bob", "workspace-a"), request));
        assertEquals("RECORDING_DRAFT_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> fixture.recordings.create(new InspectionRecordingStore.Owner("alice", "workspace-a"),
                        new InspectionRecordingStore.Create(fixture.source.id(), 2, RUN, UUID.randomUUID().toString()))).getMessage());
    }

    @Test
    void freezesReturnedStepsAndAcknowledgesOnlyTheirMatchingDurableImport() {
        var fixture = fixture(UUID.randomUUID().toString());
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        String client = UUID.randomUUID().toString();
        var draft = fixture.recordings.create(owner, new InspectionRecordingStore.Create(fixture.source.id(), 1, RUN, UUID.randomUUID().toString()));
        var claimed = fixture.recordings.claim(owner, draft.id(), 1, client);
        var edited = fixture.recordings.edit(owner, draft.id(), new InspectionRecordingStore.Edit(claimed.revision(), client,
                """
                [{"type":"select","target":"Region","value":"west","locator":{"kind":"role","name":"Region","role":"combobox",
                "frames":[{"kind":"title","name":"Preferences"}]}}]
                """, "check", "root"));
        var ready = fixture.recordings.ready(owner, draft.id(), edited.revision(), client);
        String receipt = JsonParser.parseString(ready.editorJson()).getAsJsonObject().getAsJsonObject("recording").get("returnId").getAsString();
        assertEquals(ready, fixture.recordings.ready(owner, draft.id(), edited.revision(), client));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.recordings.edit(owner, draft.id(),
                new InspectionRecordingStore.Edit(ready.revision(), client, "[]", "check", "root")));
        var imported = JsonParser.parseString(CONTENT).getAsJsonObject();
        var group = JsonParser.parseString("{\"id\":\"recording-" + receipt
                + "\",\"type\":\"stepGroup\",\"data\":{\"operations\":[]}}").getAsJsonObject();
        imported.getAsJsonObject("canvas").getAsJsonArray("nodes").add(group);
        var incorrect = fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), fixture.source.workflowId(), 0, imported.toString(), UUID.randomUUID().toString()));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.recordings.acknowledge(owner, draft.id(), receipt, incorrect.id()));
        group.getAsJsonObject("data").getAsJsonArray("operations").add(JsonParser.parseString("""
                {"kind":"select","target":"Region","value":"west","locator":{"kind":"role","name":"Region","role":"combobox",
                "frames":[{"kind":"title","name":"Preferences"}]}}
                """));
        var correct = fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), fixture.source.workflowId(), 0, imported.toString(), UUID.randomUUID().toString()));
        var workflows = org.mockito.Mockito.mock(InspectionWorkflowStore.class);
        var version = new java.util.concurrent.atomic.AtomicInteger(1);
        org.mockito.Mockito.when(workflows.exclusive(org.mockito.ArgumentMatchers.any())).thenAnswer(invocation ->
                ((java.util.function.Supplier<?>) invocation.getArgument(0)).get());
        org.mockito.Mockito.when(workflows.draft(fixture.source.workflowId())).thenAnswer(invocation ->
                new InspectionWorkflowStore.Draft(fixture.source.workflowId(), "Fixture", version.get(), 0, "{}"));
        fixture.recordings.setWorkflows(workflows);
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.recordings.acknowledge(owner, draft.id(), receipt, correct.id()));
        version.set(0);
        var acknowledged = fixture.recordings.acknowledge(owner, draft.id(), receipt, correct.id());
        version.set(1);
        assertEquals(acknowledged, fixture.recordings.acknowledge(owner, draft.id(), receipt, correct.id()));
        assertEquals("imported", JsonParser.parseString(acknowledged.editorJson()).getAsJsonObject().getAsJsonObject("recording").get("phase").getAsString());
        assertEquals(CONTENT, fixture.checkpoints.get("alice", fixture.source.id()).editorJson());
    }

    @Test
    void preservesExplicitOriginsThroughStorageReturnAndExactImportAcknowledgement() {
        var fixture = fixture();
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        String client = UUID.randomUUID().toString();
        var draft = fixture.recordings.create(owner, new InspectionRecordingStore.Create(fixture.source.id(), 1, RUN, UUID.randomUUID().toString()));
        var claimed = fixture.recordings.claim(owner, draft.id(), draft.revision(), client);
        String steps = """
                [{"type":"navigate","target":"/next","sourceOrigin":"https://example.org","navigationOrigin":"https://example.net"}]
                """;
        var edited = fixture.recordings.edit(owner, draft.id(), new InspectionRecordingStore.Edit(claimed.revision(), client, steps, "check", "root"));
        var ready = new InspectionRecordingStore(fixture.checkpoints).ready(owner, draft.id(), edited.revision(), client);
        var recording = JsonParser.parseString(ready.editorJson()).getAsJsonObject().getAsJsonObject("recording");
        assertEquals(JsonParser.parseString(steps), recording.get("steps"));
        String receipt = recording.get("returnId").getAsString();
        var imported = JsonParser.parseString(CONTENT).getAsJsonObject();
        var group = JsonParser.parseString("{\"id\":\"recording-" + receipt
                + "\",\"type\":\"stepGroup\",\"data\":{\"operations\":[]}}").getAsJsonObject();
        var operation = JsonParser.parseString(steps).getAsJsonArray().get(0).getAsJsonObject();
        operation.add("kind", operation.remove("type"));
        group.getAsJsonObject("data").getAsJsonArray("operations").add(operation);
        imported.getAsJsonObject("canvas").getAsJsonArray("nodes").add(group);
        operation.addProperty("navigationOrigin", "https://wrong.example");
        var wrong = fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), null, 0, imported.toString(), UUID.randomUUID().toString()));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.recordings.acknowledge(owner, draft.id(), receipt, wrong.id()));
        operation.addProperty("navigationOrigin", "https://example.net");
        var correct = fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), null, 0, imported.toString(), UUID.randomUUID().toString()));
        var result = fixture.recordings.acknowledge(owner, draft.id(), receipt, correct.id());
        assertEquals("imported", JsonParser.parseString(result.editorJson()).getAsJsonObject().getAsJsonObject("recording").get("phase").getAsString());
    }

    @Test
    void credentialAssociationRequiresServiceAndReauthorizesAtReturn() {
        var fixture = fixture();
        var content = JsonParser.parseString(CONTENT).getAsJsonObject();
        content.getAsJsonObject("canvas").getAsJsonArray("nodes").add(JsonParser.parseString("""
                {"id":"open","type":"openPage","data":{"targetUrl":"https://example.com/"}}
                """));
        var source = fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), null, 0, content.toString(), UUID.randomUUID().toString()));
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        String client = UUID.randomUUID().toString();
        var draft = fixture.recordings.create(owner, new InspectionRecordingStore.Create(source.id(), 1, RUN, UUID.randomUUID().toString()));
        var claimed = fixture.recordings.claim(owner, draft.id(), 1, client);
        String steps = "[{\"type\":\"navigate\",\"target\":\"/next\"}]";
        var edited = fixture.recordings.edit(owner, draft.id(), new InspectionRecordingStore.Edit(claimed.revision(), client, steps, "check", "root"));
        var pending = fixture.recordings.update(owner, draft.id(), client, edited.revision(), recording ->
                recording.add("authentication", JsonParser.parseString("{\"state\":\"pending\",\"afterStep\":0}")));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.recordings.attachCredential(owner, draft.id(),
                new InspectionRecordingStore.Credential(client, pending.revision(), "cred:11111111-1111-4111-8111-111111111111@1", "", "Dashboard", "ai", "", "", "")));
        var noBusiness = fixture.recordings.update(owner, draft.id(), client, pending.revision(), recording ->
                recording.add("authentication", JsonParser.parseString("{\"state\":\"complete\",\"afterStep\":1}")));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.recordings.attachCredential(owner, draft.id(),
                new InspectionRecordingStore.Credential(client, noBusiness.revision(), "cred:11111111-1111-4111-8111-111111111111@1", "", "Dashboard", "ai", "", "", "")));
        var marked = fixture.recordings.update(owner, draft.id(), client, noBusiness.revision(), recording -> {
            recording.add("authentication", JsonParser.parseString("{\"state\":\"complete\",\"afterStep\":0}"));
            recording.add("direct", JsonParser.parseString("{\"state\":\"closed\",\"targetUrl\":\"https://example.com/\",\"collectorIdentity\":\"main\"}"));
        });
        var credentials = org.mockito.Mockito.mock(org.apache.hertzbeat.manager.credential.ManagedCredentialService.class);
        fixture.recordings.setManagedCredentials(credentials);
        String reference = "cred:11111111-1111-4111-8111-111111111111@1";
        var input = new InspectionRecordingStore.Credential(client, marked.revision(), reference, "", "Dashboard", "manual", "User", "Password", "Sign in");
        var linked = fixture.recordings.attachCredential(owner, draft.id(), input);
        var auth = JsonParser.parseString(linked.editorJson()).getAsJsonObject().getAsJsonObject("recording").getAsJsonObject("authentication");
        assertEquals(reference, auth.get("credentialRef").getAsString());
        assertFalse(auth.has("sessionId"));
        org.mockito.Mockito.verify(credentials).authorize(reference, "", "https://example.com/");
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.recordings.attachCredential(owner, draft.id(), input));
        org.mockito.Mockito.doThrow(new org.apache.hertzbeat.manager.credential.ManagedCredentialService.CredentialException("CREDENTIAL_REVOKED"))
                .when(credentials).authorize(reference, "", "https://example.com/");
        assertEquals("CREDENTIAL_REVOKED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> fixture.recordings.ready(owner, draft.id(), linked.revision(), client)).getMessage());
        org.mockito.Mockito.doNothing().when(credentials).authorize(reference, "", "https://example.com/");
        var ready = fixture.recordings.ready(owner, draft.id(), linked.revision(), client);
        assertEquals("returned", JsonParser.parseString(ready.editorJson()).getAsJsonObject().getAsJsonObject("recording").get("phase").getAsString());
        org.mockito.Mockito.verify(credentials, org.mockito.Mockito.times(3)).authorize(reference, "", "https://example.com/");
        var recording = JsonParser.parseString(ready.editorJson()).getAsJsonObject().getAsJsonObject("recording");
        String receipt = recording.get("returnId").getAsString();
        var canvas = content.getAsJsonObject("canvas");
        var login = JsonParser.parseString("{\"id\":\"login\",\"type\":\"signIn\",\"data\":{}}").getAsJsonObject();
        var loginData = auth.deepCopy();
        loginData.remove("state");
        loginData.remove("afterStep");
        loginData.addProperty("sessionRef", "");
        login.add("data", loginData);
        canvas.getAsJsonArray("nodes").add(login);
        var group = JsonParser.parseString("{\"id\":\"recording-" + receipt + "\",\"type\":\"stepGroup\",\"data\":{\"operations\":[{\"kind\":\"navigate\",\"target\":\"/next\"}]}}");
        canvas.getAsJsonArray("nodes").add(group);
        canvas.add("edges", JsonParser.parseString("[{\"sourceNodeID\":\"open\",\"targetNodeID\":\"login\"}"
                + ",{\"sourceNodeID\":\"login\",\"targetNodeID\":\"recording-" + receipt + "\"}"
                + ",{\"sourceNodeID\":\"recording-" + receipt + "\",\"targetNodeID\":\"check\"}]"));
        loginData.addProperty("credentialRef", "cred:22222222-2222-4222-8222-222222222222@1");
        var forged = fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), null, 0, content.toString(), UUID.randomUUID().toString()));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.recordings.acknowledge(owner, draft.id(), receipt, forged.id()));
        loginData.addProperty("credentialRef", reference);
        var imported = fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), null, 0, content.toString(), UUID.randomUUID().toString()));
        org.mockito.Mockito.doThrow(new org.apache.hertzbeat.manager.credential.ManagedCredentialService.CredentialException("CREDENTIAL_REVOKED"))
                .when(credentials).authorize(reference, "", "https://example.com/");
        assertEquals("CREDENTIAL_REVOKED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> fixture.recordings.acknowledge(owner, draft.id(), receipt, imported.id())).getMessage());
        org.mockito.Mockito.doNothing().when(credentials).authorize(reference, "", "https://example.com/");
        var acknowledged = fixture.recordings.acknowledge(owner, draft.id(), receipt, imported.id());
        assertEquals("imported", JsonParser.parseString(acknowledged.editorJson()).getAsJsonObject().getAsJsonObject("recording").get("phase").getAsString());

    }

    @Test
    void liveDirectRecordingKeepsItsAccountWhenTheOperatorSubmits() {
        var fixture = fixture();
        var content = JsonParser.parseString(CONTENT).getAsJsonObject();
        content.getAsJsonObject("canvas").getAsJsonArray("nodes").add(JsonParser.parseString("""
                {"id":"open","type":"openPage","data":{"targetUrl":"https://example.com/"}}
                """));
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        String client = UUID.randomUUID().toString();
        var draft = fixture.recordings.createDirect(owner,
                new InspectionRecordingStore.Create(UUID.randomUUID().toString(), 1, RUN, client),
                content.toString(), "https://example.com/", "main");
        var claimed = fixture.recordings.claim(owner, draft.id(), draft.revision(), client);
        var active = fixture.recordings.update(owner, draft.id(), client, claimed.revision(), doc -> {
            doc.addProperty("scope", "direct-recording");
            doc.addProperty("phase", "recording");
            doc.getAsJsonObject("direct").addProperty("state", "started");
        });
        var credentials = org.mockito.Mockito.mock(org.apache.hertzbeat.manager.credential.ManagedCredentialService.class);
        fixture.recordings.setManagedCredentials(credentials);
        String ref = "cred:11111111-1111-4111-8111-111111111111@1";
        var linked = fixture.recordings.attachCredential(owner, draft.id(),
                new InspectionRecordingStore.Credential(client, active.revision(), ref, "", "Welcome", "ai", "", "", ""));
        var recording = JsonParser.parseString(linked.editorJson()).getAsJsonObject().getAsJsonObject("recording");
        assertEquals("recording", recording.get("phase").getAsString());
        for (String state : java.util.List.of("pending", "complete")) {
            var boundary = new org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply.RecordingAuthentication(
                    0, state, java.util.List.of("username", "password", "submit"));
            InspectionRecordingAuthentication.capture(recording, new org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply(
                    null, java.util.List.of(), null, null, null, null, null, boundary));
            var auth = recording.getAsJsonObject("authentication");
            assertEquals(ref, auth.get("credentialRef").getAsString());
            assertEquals("complete".equals(state) ? "complete" : "configured", auth.get("state").getAsString());
        }
        org.mockito.Mockito.verify(credentials).authorize(ref, "", "https://example.com/");
    }

    @Test
    void pendingLoginOnlyAssociatesWithoutClaimingVerifiedLoginAndImportsNoGroup() {
        var fixture = fixture();
        var content = JsonParser.parseString(CONTENT).getAsJsonObject();
        var canvas = content.getAsJsonObject("canvas");
        canvas.getAsJsonArray("nodes").add(JsonParser.parseString("""
                {"id":"open","type":"openPage","data":{"targetUrl":"https://example.com/"}}
                """));
        var source = fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), null, 0, content.toString(), UUID.randomUUID().toString()));
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        String client = UUID.randomUUID().toString();
        var draft = fixture.recordings.create(owner, new InspectionRecordingStore.Create(source.id(), 1, RUN, UUID.randomUUID().toString()));
        var claimed = fixture.recordings.claim(owner, draft.id(), 1, client);
        var pending = fixture.recordings.update(owner, draft.id(), client, claimed.revision(), recording -> {
            recording.addProperty("targetNodeId", "check");
            recording.add("authentication", JsonParser.parseString("{\"state\":\"pending\",\"afterStep\":0,\"actions\":[\"username\",\"password\",\"submit\"]}"));
        });
        var credentials = org.mockito.Mockito.mock(org.apache.hertzbeat.manager.credential.ManagedCredentialService.class);
        fixture.recordings.setManagedCredentials(credentials);
        String ref = "cred:11111111-1111-4111-8111-111111111111@1";
        var active = fixture.recordings.update(owner, draft.id(), client, pending.revision(), recording -> recording.addProperty("phase", "recording"));
        var activeInput = new InspectionRecordingStore.Credential(client, active.revision(), ref, "", "Dashboard", "ai", "", "", "");
        assertEquals("RECORDING_AUTHENTICATION_REQUIRED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> fixture.recordings.attachCredential(owner, draft.id(), activeInput)).getMessage());
        org.mockito.Mockito.verifyNoInteractions(credentials);
        var stopped = fixture.recordings.update(owner, draft.id(), client, active.revision(), recording -> recording.addProperty("phase", "idle"));
        var input = new InspectionRecordingStore.Credential(client, stopped.revision(), ref, "", "Dashboard", "ai", "", "", "");
        assertThrows(RuntimeException.class, () -> fixture.recordings.attachCredential(
                new InspectionRecordingStore.Owner("other", "workspace-a"), draft.id(), input));
        var linked = fixture.recordings.attachCredential(owner, draft.id(), input);
        var auth = JsonParser.parseString(linked.editorJson()).getAsJsonObject().getAsJsonObject("recording").getAsJsonObject("authentication");
        assertEquals("configured", auth.get("state").getAsString());
        assertEquals(JsonParser.parseString("[\"username\",\"password\",\"submit\"]"), auth.get("actions"));
        assertEquals(linked.editorJson(), fixture.recordings.get(owner, draft.id()).editorJson());
        assertThrows(RuntimeException.class, () -> fixture.recordings.attachCredential(owner, draft.id(), input));
        var positioned = fixture.recordings.edit(owner, draft.id(), new InspectionRecordingStore.Edit(
                linked.revision(), client, "[]", "check", "root"));
        assertEquals("review", JsonParser.parseString(positioned.editorJson()).getAsJsonObject()
                .getAsJsonObject("recording").get("phase").getAsString());
        // Earlier versions saved an otherwise returnable login-only draft as idle after a target edit.
        var previous = fixture.recordings.update(owner, draft.id(), client, positioned.revision(),
                recording -> recording.addProperty("phase", "idle"));
        org.mockito.Mockito.doThrow(new org.apache.hertzbeat.manager.credential.ManagedCredentialService.CredentialException("CREDENTIAL_REVOKED"))
                .when(credentials).authorize(ref, "", "https://example.com/");
        assertEquals("CREDENTIAL_REVOKED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> fixture.recordings.ready(owner, draft.id(), previous.revision(), client)).getMessage());
        org.mockito.Mockito.doNothing().when(credentials).authorize(ref, "", "https://example.com/");
        var ready = fixture.recordings.ready(owner, draft.id(), previous.revision(), client);
        var recording = JsonParser.parseString(ready.editorJson()).getAsJsonObject().getAsJsonObject("recording");
        String receipt = recording.get("returnId").getAsString();
        var login = JsonParser.parseString("{\"id\":\"login\",\"type\":\"signIn\",\"data\":{}}").getAsJsonObject();
        var data = auth.deepCopy();
        data.remove("state");
        data.remove("afterStep");
        data.remove("actions");
        data.addProperty("sessionRef", "");
        login.add("data", data);
        canvas.getAsJsonArray("nodes").add(login);
        canvas.add("edges", JsonParser.parseString("""
                [{"sourceNodeID":"open","targetNodeID":"login"},{"sourceNodeID":"login","targetNodeID":"check"}]
                """));
        canvas.getAsJsonArray("nodes").get(1).getAsJsonObject().getAsJsonObject("data").addProperty("targetUrl", "https://other.example/");
        var foreign = fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), null, 0, content.toString(), UUID.randomUUID().toString()));
        assertThrows(RuntimeException.class, () -> fixture.recordings.acknowledge(owner, draft.id(), receipt, foreign.id()));
        canvas.getAsJsonArray("nodes").get(1).getAsJsonObject().getAsJsonObject("data").addProperty("targetUrl", "https://example.com/");
        var imported = fixture.checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), null, 0, content.toString(), UUID.randomUUID().toString()));
        var done = fixture.recordings.acknowledge(owner, draft.id(), receipt, imported.id());
        assertEquals("imported", JsonParser.parseString(done.editorJson()).getAsJsonObject().getAsJsonObject("recording").get("phase").getAsString());
    }

    @Test
    void credentialMetadataRejectsSecretsMixedSessionAndMissingManualLabels() {
        var recording = JsonParser.parseString("""
                {"steps":[{}],"captureSteps":[],"authentication":{"state":"complete","afterStep":0,
                "credentialRef":"cred:11111111-1111-4111-8111-111111111111@1","credentialBindingRef":"",
                "loginMode":"ai","readyText":"Dashboard","usernameLabel":"","passwordLabel":"","submitLabel":""}}
                """).getAsJsonObject();
        InspectionRecordingAuthentication.validate(recording);
        var auth = recording.getAsJsonObject("authentication");
        auth.addProperty("state", "configured");
        InspectionRecordingAuthentication.validate(recording);
        auth.addProperty("password", "synthetic-not-stored");
        assertThrows(IllegalArgumentException.class, () -> InspectionRecordingAuthentication.validate(recording));
        auth.remove("password");
        auth.addProperty("sessionId", UUID.randomUUID().toString());
        assertThrows(IllegalArgumentException.class, () -> InspectionRecordingAuthentication.validate(recording));
        auth.remove("sessionId");
        auth.remove("credentialRef");
        auth.addProperty("sessionId", UUID.randomUUID().toString());
        assertThrows(IllegalArgumentException.class, () -> InspectionRecordingAuthentication.validate(recording));
        auth.remove("sessionId");
        auth.addProperty("credentialRef", "cred:11111111-1111-4111-8111-111111111111@1");
        auth.addProperty("loginMode", "manual");
        assertThrows(IllegalArgumentException.class, () -> InspectionRecordingAuthentication.validate(recording));
        auth.addProperty("loginMode", "ai");
        auth.addProperty("usernameLabel", "Unexpected manual label");
        assertThrows(IllegalArgumentException.class, () -> InspectionRecordingAuthentication.validate(recording));
        auth.addProperty("usernameLabel", "");
        auth.addProperty("readyText", "https://example.com/?token=fixture");
        assertThrows(IllegalArgumentException.class, () -> InspectionRecordingAuthentication.validate(recording));
        auth.addProperty("readyText", "Dashboard");
        auth.addProperty("state", "pending");
        assertThrows(IllegalArgumentException.class, () -> InspectionRecordingAuthentication.validate(recording));
        recording.add("authentication", JsonParser.parseString("{\"state\":\"configured\",\"afterStep\":0}"));
        assertThrows(IllegalArgumentException.class, () -> InspectionRecordingAuthentication.validate(recording));
    }

    @Test
    void originalSessionMetadataRemainsValidButCannotCarryCredentialOnlyFields() {
        var recording = JsonParser.parseString("""
                {"steps":[{}],"captureSteps":[],"authentication":{"state":"complete","afterStep":0,
                "sessionId":"11111111-1111-4111-8111-111111111111",
                "sessionRequestId":"22222222-2222-4222-8222-222222222222","sessionGeneration":1,
                "sessionName":"Synthetic saved session","readyText":"Dashboard","actions":["username","password","submit"]}}
                """).getAsJsonObject();
        InspectionRecordingAuthentication.validate(recording);
        var sessionAuth = recording.getAsJsonObject("authentication");
        sessionAuth.addProperty("state", "configured");
        assertThrows(IllegalArgumentException.class, () -> InspectionRecordingAuthentication.validate(recording));
        sessionAuth.addProperty("state", "complete");
        for (String field : java.util.List.of("credentialBindingRef", "loginMode", "usernameLabel", "passwordLabel", "submitLabel")) {
            recording.getAsJsonObject("authentication").addProperty(field, "");
            assertThrows(IllegalArgumentException.class, () -> InspectionRecordingAuthentication.validate(recording));
            recording.getAsJsonObject("authentication").remove(field);
        }
        InspectionRecordingAuthentication.validate(recording);
    }

    private static Fixture fixture() {
        return fixture(null);
    }

    private static Fixture fixture(String workflowId) {
        var checkpoints = InspectionRecordingCheckpointTest.store(InspectionRecordingCheckpointTest.source());
        var source = checkpoints.save("alice", new InspectionEditorCheckpointStore.Write(null, 0, null,
                UUID.randomUUID().toString(), workflowId, 0, CONTENT, UUID.randomUUID().toString()));
        return new Fixture(checkpoints, source, new InspectionRecordingStore(checkpoints));
    }

    private record Fixture(InspectionEditorCheckpointStore checkpoints, InspectionEditorCheckpointStore.Checkpoint source,
                           InspectionRecordingStore recordings) { }
}
