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
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.UUID;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

/** Real H2 publication and durable run contracts, using only synthetic workflow data. */
class InspectionWorkflowStoreTest {
    @Test
    void explicitOrdinaryProfilePublishesOnlyWhenOpenCheckAndOriginsAgree() throws Exception {
        var definition = InspectionBrowserPhaseOrderTest.chain("browserOpen", "browserReady", "browserCheck", "browserClose");
        JsonObject check = null;
        for (var item : definition.getAsJsonObject("graph").getAsJsonArray("nodes")) {
            var data = item.getAsJsonObject().getAsJsonObject("data");
            data.remove("modelProfile");
            data.remove("capability");
            if (!data.has("action")) continue;
            String action = data.get("action").getAsString();
            var parameters = data.getAsJsonObject("parameters");
            parameters.addProperty("url", "https://example.com/start");
            if ("browserReady".equals(action)) parameters.addProperty("readyText", "Ready");
            if (java.util.Set.of("browserOpen", "browserCheck").contains(action)) parameters.addProperty("replayProfile", "authorized-site-v1");
            if ("browserCheck".equals(action)) {
                check = parameters;
                parameters.add("steps", JsonParser.parseString("""
                        [{"type":"tap","target":"Next","locator":{"kind":"id","name":"Next"},"sourceOrigin":"https://example.com"}]
                        """));
            }
        }
        var store = store();
        var draft = store.saveDraft(null, "Explicit ordinary", 0, definition);
        var published = store.publish(draft.id(), draft.draftVersion());
        assertTrue(published.snapshotJson().contains("authorized-site-v1"));
        var nodes = definition.getAsJsonObject("graph").getAsJsonArray("nodes");
        var reversed = new com.google.gson.JsonArray();
        for (int i = nodes.size() - 1; i >= 0; i--) reversed.add(nodes.get(i));
        definition.getAsJsonObject("graph").add("nodes", reversed);
        WorkflowDefinitionValidator.validateExecution(definition);
        check.remove("replayProfile");
        assertThrows(RuntimeException.class, () -> WorkflowDefinitionValidator.validateExecution(definition));
        check.addProperty("replayProfile", "future-profile");
        assertThrows(RuntimeException.class, () -> WorkflowDefinitionValidator.validateExecution(definition));
        check.addProperty("replayProfile", "authorized-site-v1");
        check.getAsJsonArray("steps").get(0).getAsJsonObject().addProperty("sourceOrigin", "https://foreign.com");
        assertEquals("BROWSER_REPLAY_UNSUPPORTED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> WorkflowDefinitionValidator.validateExecution(definition)).getMessage());
    }

    static JsonObject definition() {
        return JsonParser.parseString("""
                {"inputSchema":{"type":"object","properties":{"score":{"type":"integer"}},"required":["score"],"additionalProperties":false},
                 "outputSchema":{"type":"object","properties":{"score":{"type":"integer"}},"required":["score"],"additionalProperties":false},
                 "graph":{"nodes":[{"id":"start","data":{"type":"start","variables":[]}},
                    {"id":"end","data":{"type":"end","outputs":[{"variable":"score","value_selector":["start","score"]}]}}],
                    "edges":[{"source":"start","target":"end"}]}}
                """).getAsJsonObject();
    }

    static InspectionWorkflowStore store() throws Exception {
        var source = source();
        return new InspectionWorkflowStore(new JdbcTemplate(source),
                new TransactionTemplate(new DataSourceTransactionManager(source)), mock(ModelProfileService.class));
    }

    static DriverManagerDataSource source() throws Exception {
        return PublicB200Schema.fresh("workflow");
    }

    @Test
    void originAwareInputRemainsEditableButCannotPublishTrialOrRunStoredVersions() throws Exception {
        var source = source();
        var jdbc = new JdbcTemplate(source);
        var store = new InspectionWorkflowStore(jdbc,
                new TransactionTemplate(new DataSourceTransactionManager(source)), mock(ModelProfileService.class));
        var definition = InspectionBrowserPhaseOrderTest.chain("browserOpen", "browserReady", "browserCheck", "browserClose");
        for (var element : definition.getAsJsonObject("graph").getAsJsonArray("nodes")) {
            var data = element.getAsJsonObject().getAsJsonObject("data");
            data.remove("modelProfile");
            data.remove("capability");
            if (data.has("action") && "browserReady".equals(data.get("action").getAsString())) {
                data.getAsJsonObject("parameters").addProperty("readyText", "Ready");
            }
        }
        var check = definition.getAsJsonObject("graph").getAsJsonArray("nodes").get(3).getAsJsonObject().getAsJsonObject("data");
        check.remove("modelProfile");
        check.remove("capability");
        check.getAsJsonObject("parameters").add("steps", JsonParser.parseString("""
                [{"type":"tap","target":"Next","locator":{"kind":"id","name":"Next"},"sourceOrigin":"https://example.com"}]
                """));
        var draft = store.saveDraft(null, "Recording draft", 0, definition);
        assertEquals(definition, JsonParser.parseString(store.draft(draft.id()).definitionJson()));
        assertEquals("BROWSER_REPLAY_UNSUPPORTED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.publish(draft.id(), 1)).getMessage());
        assertEquals("BROWSER_REPLAY_UNSUPPORTED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.admitDraft(UUID.randomUUID().toString(), draft.id(), "Recording draft", 1,
                        definition, new JsonObject(), 5000)).getMessage());
        var legacy = definition.deepCopy();
        legacy.getAsJsonObject("graph").getAsJsonArray("nodes").get(3).getAsJsonObject().getAsJsonObject("data")
                .getAsJsonObject("parameters").getAsJsonArray("steps").get(0).getAsJsonObject().remove("sourceOrigin");
        var old = store.saveDraft(null, "Legacy recording", 0, legacy);
        var version = store.publish(old.id(), 1);
        var snapshot = JsonParser.parseString(version.snapshotJson()).getAsJsonObject();
        snapshot.getAsJsonObject("definitions").add(version.reference(), definition);
        jdbc.update("UPDATE hzb_inspection_workflow_version SET snapshot_json=? WHERE reference=?", snapshot.toString(), version.reference());
        assertEquals("BROWSER_REPLAY_UNSUPPORTED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.enqueue(version.reference(), new JsonObject(), 5000)).getMessage());
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM hzb_inspection_workflow_run", Integer.class));
        assertEquals(snapshot.toString(), store.version(version.reference()).snapshotJson());
    }

    @Test
    void savesRecordedIframeActionsWithoutChangingTheirPayload() throws Exception {
        var store = store();
        var definition = InspectionBrowserPhaseOrderTest.chain("browserOpen", "browserReady", "browserCheck", "browserClose");
        var steps = JsonParser.parseString("""
                [{"type":"select","target":"Region","value":"west","locator":{"kind":"role","name":"Region","role":"combobox",
                  "frames":[{"kind":"title","name":"Preferences"}]}},
                 {"type":"check","target":"Enabled","checked":false,"locator":{"kind":"id","name":"Enabled"}},
                 {"type":"dragdrop","target":"Source","locator":{"kind":"id","name":"Source"},
                  "destination":{"kind":"id","name":"Destination","frames":[{"kind":"testId","name":"Board"}]}}]
                """);
        definition.getAsJsonObject("graph").getAsJsonArray("nodes").get(3).getAsJsonObject()
                .getAsJsonObject("data").getAsJsonObject("parameters").add("steps", steps);
        var draft = store.saveDraft(null, "Recorded iframe flow", 0, definition);
        assertEquals(definition, JsonParser.parseString(store.draft(draft.id()).definitionJson()));
        steps.getAsJsonArray().get(0).getAsJsonObject().addProperty("selector", "#region");
        assertEquals("INVALID_BROWSER_ACTION", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.saveDraft(draft.id(), "Invalid recorded flow", draft.draftVersion(), definition)).getMessage());
    }

    @Test
    void freezesIndependentChildVersionsAndRejectsStaleDraftPublication() throws Exception {
        var store = store();
        var child = store.saveDraft(null, "Child", 0, definition());
        var childVersion = store.publish(child.id(), child.draftVersion());
        JsonObject parentDefinition = definition();
        var nodes = parentDefinition.getAsJsonObject("graph").getAsJsonArray("nodes");
        nodes.add(JsonParser.parseString("""
                {"id":"child","data":{"type":"hb.call","workflowRef":"%s","inputs":{"score":["start","score"]}}}
                """.formatted(childVersion.reference())));
        parentDefinition.getAsJsonObject("graph").add("edges", JsonParser.parseString("""
                [{"source":"start","target":"child"},{"source":"child","target":"end"}]
                """));
        var parent = store.saveDraft(null, "Parent", 0, parentDefinition);
        var published = store.publish(parent.id(), 1);
        var updated = store.saveDraft(child.id(), "Changed child", 1, definition());
        store.publish(child.id(), updated.draftVersion());
        var frozen = JsonParser.parseString(published.snapshotJson()).getAsJsonObject();
        assertEquals(2, frozen.getAsJsonObject("definitions").size());
        assertTrue(frozen.getAsJsonObject("definitions").has(childVersion.reference()));
        assertEquals(1, store.version(childVersion.reference()).version());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.publish(child.id(), 1));
        assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.saveDraft(parent.id(), "Stale", 0, definition()));
    }

    @Test
    void rejectsStoredImplicitExecutionBeforeCreatingRun() throws Exception {
        var source = source();
        var jdbc = new JdbcTemplate(source);
        var store = new InspectionWorkflowStore(jdbc,
                new TransactionTemplate(new DataSourceTransactionManager(source)), mock(ModelProfileService.class));
        var draft = store.saveDraft(null, "Synthetic historical flow", 0, definition());
        var version = store.publish(draft.id(), 1);
        var snapshot = JsonParser.parseString(version.snapshotJson()).getAsJsonObject();
        var nodes = snapshot.getAsJsonObject("definitions").getAsJsonObject(version.reference())
                .getAsJsonObject("graph").getAsJsonArray("nodes");
        nodes.add(JsonParser.parseString("""
                {"id":"old-check","data":{"type":"hb.action","action":"inspection"}}
                """));
        jdbc.update("UPDATE hzb_inspection_workflow_version SET snapshot_json=? WHERE reference=?",
                snapshot.toString(), version.reference());
        var failure = assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.enqueue(version.reference(), new JsonObject(), 5000));
        assertEquals("LEGACY_WORKFLOW_REBUILD_REQUIRED", failure.getMessage());
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM hzb_inspection_workflow_run", Integer.class));
        assertEquals(snapshot.toString(), store.version(version.reference()).snapshotJson());
    }

    @Test
    void rejectsStoredReadinessBeforeLoginWithoutMutatingHistory() throws Exception {
        var source = source();
        var jdbc = new JdbcTemplate(source);
        var store = new InspectionWorkflowStore(jdbc,
                new TransactionTemplate(new DataSourceTransactionManager(source)), mock(ModelProfileService.class));
        var invalid = InspectionBrowserPhaseOrderTest.chain(
                "browserOpen", "browserReady", "browserLogin", "browserReady", "browserCheck");
        assertEquals("BROWSER_PHASE_ORDER_INVALID", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.saveDraft(null, "Invalid order", 0, invalid)).getMessage());
        var draft = store.saveDraft(null, "Synthetic frozen order", 0, definition());
        var version = store.publish(draft.id(), 1);
        var snapshot = JsonParser.parseString(version.snapshotJson()).getAsJsonObject();
        snapshot.getAsJsonObject("definitions").add(version.reference(), invalid);
        jdbc.update("UPDATE hzb_inspection_workflow_version SET snapshot_json=? WHERE reference=?",
                snapshot.toString(), version.reference());
        assertEquals("BROWSER_PHASE_ORDER_INVALID", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.enqueue(version.reference(), new JsonObject(), 5000)).getMessage());
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM hzb_inspection_workflow_run", Integer.class));
        assertEquals(snapshot.toString(), store.version(version.reference()).snapshotJson());
    }

    @Test
    void durableRunsKeepIdentityTerminalStateAndCrashUncertainty() throws Exception {
        var store = store();
        var draft = store.saveDraft(null, "Synthetic", 0, definition());
        var version = store.publish(draft.id(), 1);
        var run = store.enqueue(version.reference(), JsonParser.parseString("{\"score\":8}").getAsJsonObject(), 5000);
        assertEquals("QUEUED", run.status());
        assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.enqueue(version.reference(), new JsonObject(), 5000));
        store.started(run.id());
        store.event(run.id(), JsonParser.parseString("""
                {"seq":1,"event":"NodeRunStartedEvent","nodeId":"start","nodeRunId":"node-1","containerId":"",
                 "secret":"must-not-be-recorded"}
                """).getAsJsonObject());
        assertEquals(1, store.events(run.id()).size());
        assertEquals("root", store.events(run.id()).getFirst().containerId());
        assertTrue(!store.events(run.id()).toString().contains("must-not-be-recorded"));
        var outputs = JsonParser.parseString("{\"score\":8,\"result\":\"pass=RUN_SAMPLE\"}").getAsJsonObject();
        var finished = store.finish(run.id(), "SUCCEEDED", null, outputs, true);
        assertEquals("SUCCEEDED", finished.status());
        var visible = JsonParser.parseString(finished.outputsJson()).getAsJsonObject();
        assertEquals(8, visible.get("score").getAsInt());
        assertEquals("[redacted]", visible.get("result").getAsString());
        assertNull(store.finish(run.id(), "FAILED", "LATE_CALLBACK", new JsonObject(), false));
        assertEquals("SUCCEEDED", store.run(run.id()).status());
        var interrupted = store.enqueue(version.reference(), new JsonObject(), 5000);
        store.started(interrupted.id());
        assertEquals(1, store.recoverInterrupted());
        assertEquals("UNKNOWN", store.run(interrupted.id()).status());
        assertEquals("MANAGER_RESTARTED", store.run(interrupted.id()).errorCode());
        assertTrue(!store.run(interrupted.id()).processCleaned());
    }

    @Test
    void restartClosesNeverDispatchedQueueButKeepsRunningCleanupUncertain() throws Exception {
        var store = store();
        var queuedDraft = store.saveDraft(null, "Queued at restart", 0, definition());
        var queuedVersion = store.publish(queuedDraft.id(), 1);
        var queued = store.enqueue(queuedVersion.reference(), JsonParser.parseString("{\"score\":1}").getAsJsonObject(), 5000);

        var runningDraft = store.saveDraft(null, "Running at restart", 0, definition());
        var runningVersion = store.publish(runningDraft.id(), 1);
        var running = store.enqueue(runningVersion.reference(), JsonParser.parseString("{\"score\":2}").getAsJsonObject(), 5000);
        assertTrue(store.started(running.id()));

        assertEquals(2, store.recoverInterrupted());
        var recoveredQueued = store.run(queued.id());
        assertEquals("FAILED", recoveredQueued.status());
        assertEquals("MANAGER_RESTARTED_BEFORE_DISPATCH", recoveredQueued.errorCode());
        assertTrue(recoveredQueued.processCleaned());

        var recoveredRunning = store.run(running.id());
        assertEquals("UNKNOWN", recoveredRunning.status());
        assertEquals("MANAGER_RESTARTED", recoveredRunning.errorCode());
        assertFalse(recoveredRunning.processCleaned());

        assertEquals("WORKFLOW_RUN_ACTIVE", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.enqueue(runningVersion.reference(), JsonParser.parseString("{\"score\":3}").getAsJsonObject(), 5000))
                .getMessage());
        assertEquals("QUEUED", store.enqueue(queuedVersion.reference(),
                JsonParser.parseString("{\"score\":4}").getAsJsonObject(), 5000).status());
    }

    @Test
    void acceptedCancellationWinsTheAtomicTerminalTransition() throws Exception {
        var store = store();
        var draft = store.saveDraft(null, "Cancellation race", 0, definition());
        var version = store.publish(draft.id(), 1);
        var run = store.enqueue(version.reference(), JsonParser.parseString("{\"score\":8}").getAsJsonObject(), 5000);
        assertTrue(store.started(run.id()));
        store.requestCancel(run.id());

        var terminal = store.finish(run.id(), "SUCCEEDED", null,
                JsonParser.parseString("{\"score\":8}").getAsJsonObject(), true);
        assertEquals("CANCELLED", terminal.status());
        assertEquals("CANCELLED", terminal.errorCode());
        assertEquals("{}", terminal.outputsJson());
        assertTrue(terminal.processCleaned());
        assertEquals("WORKFLOW_RUN_NOT_ACTIVE", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.requestCancel(run.id())).getMessage());
    }
}
