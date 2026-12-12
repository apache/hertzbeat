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
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

class InspectionExecutionAdmissionTest {
    @Test
    void acceptsExplicitReadinessAndHoistedLoginReferencesOnly() {
        for (String readiness : java.util.List.of("readyText", "readySelector", "readyRequestPath")) {
            var definition = InspectionBrowserPhaseOrderTest.chain("browserOpen", "browserLogin", "browserReady", "browserClose");
            var nodes = definition.getAsJsonObject("graph").getAsJsonArray("nodes");
            var open = nodes.get(1).getAsJsonObject().getAsJsonObject("data").getAsJsonObject("parameters");
            var login = nodes.get(2).getAsJsonObject().getAsJsonObject("data").getAsJsonObject("parameters");
            var ready = nodes.get(3).getAsJsonObject().getAsJsonObject("data").getAsJsonObject("parameters");
            ready.addProperty(readiness, "Synthetic readiness");
            login.addProperty("credentialRef", "synthetic-misplaced");
            assertEquals("LOGIN_REFERENCE_REQUIRED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> WorkflowDefinitionValidator.validateExecution(definition)).getMessage());
            for (String reference : java.util.List.of("credentialRef", "sessionRef")) {
                open.addProperty(reference, "synthetic-reference");
                assertDoesNotThrow(() -> WorkflowDefinitionValidator.validateExecution(definition));
                open.remove(reference);
            }
            open.addProperty("credentialRef", "   ");
            assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> WorkflowDefinitionValidator.validateExecution(definition));
        }
    }

    @Test
    void publicPageWithoutLoginCanPublishReloadAndQueue() throws Exception {
        var store = InspectionWorkflowStoreTest.store();
        var definition = InspectionBrowserPhaseOrderTest.chain("browserOpen", "browserReady", "browserClose");
        definition.getAsJsonObject("graph").getAsJsonArray("nodes").get(2).getAsJsonObject()
                .getAsJsonObject("data").getAsJsonObject("parameters").addProperty("readyText", "Synthetic data ready");
        // This is persistence/admission only, not a browser execution or model call.
        for (var node : definition.getAsJsonObject("graph").getAsJsonArray("nodes")) {
            node.getAsJsonObject().getAsJsonObject("data").remove("modelProfile");
        }
        var draft = store.saveDraft(null, "Public synthetic", 0, definition);
        var version = store.publish(draft.id(), 1);
        assertEquals(version.snapshotJson(), store.version(version.reference()).snapshotJson());
        assertEquals("QUEUED", store.enqueue(version.reference(), new JsonObject(), 90000).status());
    }

    @Test
    void incompleteDraftsSaveButCannotPublishOrTrial() throws Exception {
        for (String code : java.util.List.of("LOGIN_REFERENCE_REQUIRED", "BROWSER_READINESS_REQUIRED")) {
            var source = InspectionWorkflowStoreTest.source();
            var sql = new JdbcTemplate(source);
            var store = new InspectionWorkflowStore(sql,
                    new TransactionTemplate(new DataSourceTransactionManager(source)), mock(ModelProfileService.class));
            var definition = incomplete(code);
            var draft = store.saveDraft(null, "Incomplete synthetic", 0, definition);
            assertEquals(code, assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> store.publish(draft.id(), 1)).getMessage());
            assertEquals(code, assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> store.enqueueDraft(null, "Incomplete trial", 0, definition, new JsonObject(), 90000)).getMessage());
            assertEquals(0, store.draft(draft.id()).publishedVersion());
            assertEquals(1, sql.queryForObject("select count(*) from hzb_inspection_workflow", Integer.class));
            assertEquals(0, sql.queryForObject("select count(*) from hzb_inspection_workflow_version", Integer.class));
            assertEquals(0, sql.queryForObject("select count(*) from hzb_inspection_workflow_run", Integer.class));
        }
    }

    @Test
    void historicalSnapshotsCannotBypassRunOrScheduleAdmission() throws Exception {
        var source = InspectionWorkflowStoreTest.source();
        var sql = new JdbcTemplate(source);
        var transactions = new TransactionTemplate(new DataSourceTransactionManager(source));
        var store = new InspectionWorkflowStore(sql, transactions, mock(ModelProfileService.class));
        var schedules = new InspectionScheduleStore(sql, transactions, store);
        var draft = store.saveDraft(null, "Historical synthetic", 0, InspectionWorkflowStoreTest.definition());
        var version = store.publish(draft.id(), 1);
        for (String code : java.util.List.of("LOGIN_REFERENCE_REQUIRED", "BROWSER_READINESS_REQUIRED")) {
            var snapshot = JsonParser.parseString(version.snapshotJson()).getAsJsonObject();
            // Include an invalid child to prove validation covers every frozen definition.
            snapshot.getAsJsonObject("definitions").add("synthetic-child@1", incomplete(code));
            sql.update("update hzb_inspection_workflow_version set snapshot_json=? where reference=?",
                    snapshot.toString(), version.reference());
            assertEquals(code, assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> store.enqueue(version.reference(), new JsonObject(), 90000)).getMessage());
            assertEquals(code, assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> schedules.save(draft.id(), new InspectionScheduleStore.Write(
                            0, version.reference(), true, 60000, "{}", 90000), 0)).getMessage());
            assertEquals(snapshot.toString(), store.version(version.reference()).snapshotJson());
            assertEquals(0, sql.queryForObject("select count(*) from hzb_inspection_workflow_run", Integer.class));
            assertEquals(0, sql.queryForObject("select count(*) from hzb_inspection_schedule", Integer.class));
        }
        sql.update("update hzb_inspection_workflow_version set snapshot_json=? where reference=?",
                version.snapshotJson(), version.reference());
        schedules.save(draft.id(), new InspectionScheduleStore.Write(0, version.reference(), true, 60000, "{}", 90000), 0);
        var invalid = JsonParser.parseString(version.snapshotJson()).getAsJsonObject();
        invalid.getAsJsonObject("definitions").add(version.reference(), incomplete("BROWSER_READINESS_REQUIRED"));
        sql.update("update hzb_inspection_workflow_version set snapshot_json=? where reference=?",
                invalid.toString(), version.reference());
        assertDoesNotThrow(() -> schedules.save(draft.id(),
                new InspectionScheduleStore.Write(1, version.reference(), false, 60000, "{}", 90000), 0));
        assertEquals(false, schedules.get(draft.id()).enabled());
        assertEquals(0, schedules.claimDue(120000).size());
    }

    private static JsonObject incomplete(String code) {
        if ("BROWSER_READINESS_REQUIRED".equals(code)) {
            return InspectionBrowserPhaseOrderTest.chain("browserOpen", "browserReady", "browserCheck");
        }
        var definition = InspectionBrowserPhaseOrderTest.chain("browserOpen", "browserLogin", "browserReady", "browserCheck");
        definition.getAsJsonObject("graph").getAsJsonArray("nodes").get(3).getAsJsonObject()
                .getAsJsonObject("data").getAsJsonObject("parameters").addProperty("readyText", "Synthetic data ready");
        return definition;
    }
}
