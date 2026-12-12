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

import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Isolated schema-210-compatible projection; never opens the development database. */
class InspectionCatalogQueryTest {
    @Test
    void pagesLatestEvidenceWithoutConfusingBusinessFailureWithSuccessfulExecution() throws Exception {
        var sql = database();
        var store = new InspectionWorkflowStore(sql, new TransactionTemplate(new DataSourceTransactionManager(sql.getDataSource())),
                mock(ModelProfileService.class));
        var first = store.saveDraft(null, "Synthetic latest", 0, InspectionWorkflowStoreTest.definition());
        var untouched = store.saveDraft(null, "Synthetic never run", 0, InspectionWorkflowStoreTest.definition());
        var version = store.publish(first.id(), 1);
        var older = store.enqueue(version.reference(), new com.google.gson.JsonObject(), 5000);
        store.finish(older.id(), "SUCCEEDED", null, new com.google.gson.JsonObject(), true);
        var latest = store.enqueue(version.reference(), new com.google.gson.JsonObject(), 5000);
        store.finish(latest.id(), "SUCCEEDED", null, new com.google.gson.JsonObject(), true);
        sql.update("update hzb_inspection_workflow_run set created_at=? where id=?", 1000L, older.id());
        sql.update("update hzb_inspection_workflow_run set created_at=? where id=?", 2000L, latest.id());
        sql.update("update hzb_inspection_workflow set updated_at=3000 where id=?", first.id());
        sql.update("update hzb_inspection_workflow set updated_at=1000 where id=?", untouched.id());
        sql.update("insert into hzb_inspection_action"
                        + "(run_id,node_run_id,node_id,action_type,state,detail_json,created_at,finished_at)"
                        + " values (?,?,?,?,?,?,?,?)", older.id(), "old", "check", "browserCheck",
                "COMPLETED", "{\"outputs\":{\"passed\":true}}", 1000L, 1001L);
        sql.update("insert into hzb_inspection_action"
                        + "(run_id,node_run_id,node_id,action_type,state,detail_json,created_at,finished_at)"
                        + " values (?,?,?,?,?,?,?,?)", latest.id(), "new", "check", "browserCheck",
                "COMPLETED", "{\"outputs\":{\"passed\":false},\"private\":\"never-export\"}", 2000L, 2001L);
        sql.update("insert into hzb_inspection_schedule"
                        + "(workflow_id,config_version,workflow_ref,enabled,interval_ms,inputs_json,timeout_ms,next_fire_at)"
                        + " values (?,?,?,?,?,?,?,?)", first.id(), 1, version.reference(), true, 60000L, "{}", 5000, 6000L);
        var query = new InspectionCatalogQuery(sql);
        var page = query.page(0, 1, "Synthetic");
        assertEquals(2, page.total());
        assertEquals(latest.id(), page.items().getFirst().recentRun().id());
        assertEquals("SUCCEEDED", page.items().getFirst().recentRun().status());
        assertEquals("FAILED", page.items().getFirst().recentRun().checkOutcome());
        assertTrue(page.items().getFirst().schedule().enabled());
        assertFalse(page.toString().contains("never-export"));
        assertNull(query.page(1, 1, "Synthetic").items().getFirst().recentRun());
        assertNull(query.page(1, 1, "Synthetic").items().getFirst().schedule());
        assertTrue(query.page(0, 10, "%").items().isEmpty());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> query.page(-1, 10, ""));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> query.page(0, 51, ""));
    }

    @Test
    void incompleteSampleTakesPrecedenceOverPassButNotAnObservedFailure() throws Exception {
        var sql = database();
        var store = new InspectionWorkflowStore(sql, new TransactionTemplate(new DataSourceTransactionManager(sql.getDataSource())),
                mock(ModelProfileService.class));
        var draft = store.saveDraft(null, "Sample outcomes", 0, InspectionWorkflowStoreTest.definition());
        var run = store.enqueue(store.publish(draft.id(), 1).reference(), new com.google.gson.JsonObject(), 5000);
        var query = new InspectionCatalogQuery(sql);
        String insert = "insert into hzb_inspection_action (run_id,node_run_id,node_id,action_type,state,detail_json,created_at,finished_at)"
                + " values (?,?,?,?,'COMPLETED',?,1000,1001)";
        sql.update(insert, run.id(), "browser", "browser", "browserCheck", "{\"outputs\":{\"passed\":true}}");
        sql.update(insert, run.id(), "missing", "missing", "readCheck", "{\"outputs\":{\"passed\":false,\"state\":\"MISSING\"}}");
        assertEquals("INCOMPLETE", query.page(0, 10, "").items().getFirst().recentRun().checkOutcome());
        sql.update(insert, run.id(), "threshold", "threshold", "readCheck", "{\"outputs\":{\"passed\":false,\"state\":\"ASSERTION_FAILED\"}}");
        assertEquals("FAILED", query.page(0, 10, "").items().getFirst().recentRun().checkOutcome());
    }

    @Test
    void truncatedEvidenceCannotProduceAnAllPassedSummary() throws Exception {
        var sql = database();
        var store = new InspectionWorkflowStore(sql, new TransactionTemplate(new DataSourceTransactionManager(sql.getDataSource())),
                mock(ModelProfileService.class));
        var draft = store.saveDraft(null, "Synthetic bounded", 0, InspectionWorkflowStoreTest.definition());
        var run = store.enqueue(store.publish(draft.id(), 1).reference(), new com.google.gson.JsonObject(), 5000);
        for (int index = 0; index < 2001; index++) {
            sql.update("insert into hzb_inspection_action"
                            + "(run_id,node_run_id,node_id,action_type,state,detail_json,created_at,finished_at)"
                            + " values (?,?,?,?,?,?,?,?)", run.id(), "check-" + index, "check", "browserCheck",
                    "COMPLETED", "{\"outputs\":{\"passed\":true}}", 1000L, 1001L);
        }
        assertEquals("UNAVAILABLE", new InspectionCatalogQuery(sql).page(0, 10, "").items().getFirst().recentRun().checkOutcome());
    }

    @Test
    void scopeOnlyExposesOriginsAndReferenceCount() {
        var scope = InspectionCatalogQuery.scope("""
                {"graph":{"nodes":[{"data":{"type":"hb.action","parameters":{"url":"https://user:secret@example.test/path?token=secret#private"}}},
                {"data":{"type":"hb.call","workflowRef":"private-reference"}},
                {"data":{"type":"hb.action","parameters":{"url":"https://example.test/other"}}}]}}
                """);
        assertEquals(java.util.List.of("https://example.test"), scope.origins());
        assertEquals(1, scope.references());
        assertFalse(scope.toString().contains("secret"));
    }

    @Test
    void missingAndNonBooleanCheckEvidenceNeverPasses() {
        assertEquals("INCOMPLETE", InspectionReportProjection.outcome("readCheck", "COMPLETED", InspectionReportProjection.object("{\"outputs\":{\"passed\":false}}")));
        assertEquals("INCOMPLETE", InspectionReportProjection.outcome("browserCheck", "COMPLETED", InspectionReportProjection.object("{}")));
        assertEquals("INCOMPLETE", InspectionReportProjection.outcome("browserCheck", "FAILED", InspectionReportProjection.object("{\"outputs\":{\"passed\":true}}")));
        assertEquals("INCOMPLETE", InspectionReportProjection.outcome("browserCheck", "COMPLETED", InspectionReportProjection.object("{\"outputs\":{\"passed\":\"true\"}}")));
    }

    private JdbcTemplate database() throws Exception {
        var source = InspectionWorkflowStoreTest.source();
        return new JdbcTemplate(source);
    }
}
