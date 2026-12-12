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
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

import com.google.gson.JsonObject;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

class InspectionDraftIdempotencyTest {
    @Test
    void concurrentRetriesCommitOnceAndSurviveStoreRestartWithoutReAdmission() throws Exception {
        var source = InspectionWorkflowStoreTest.source();
        var sql = new JdbcTemplate(source);
        var transactions = new TransactionTemplate(new DataSourceTransactionManager(source));
        var store = new InspectionWorkflowStore(sql, transactions, mock(ModelProfileService.class));
        String request = UUID.randomUUID().toString();
        var gate = new CountDownLatch(1);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var tasks = new java.util.ArrayList<java.util.concurrent.Future<InspectionWorkflowStore.DraftAdmission>>();
            for (int i = 0; i < 6; i++) tasks.add(pool.submit(() -> {
                gate.await();
                return store.admitDraft(request, null, "Unsaved", 0, InspectionWorkflowStoreTest.definition(), new JsonObject(), 5000);
            }));
            gate.countDown();
            int admitted = 0;
            for (var task : tasks) {
                var result = task.get(10, TimeUnit.SECONDS);
                assertEquals(request, result.run().id());
                admitted += result.created() ? 1 : 0;
            }
            assertEquals(1, admitted);
        }
        assertEquals(1, sql.queryForObject("select count(*) from hzb_inspection_workflow", Integer.class));
        assertEquals(1, sql.queryForObject("select count(*) from hzb_inspection_workflow_version", Integer.class));
        assertEquals(1, sql.queryForObject("select count(*) from hzb_inspection_workflow_run", Integer.class));
        var restarted = new InspectionWorkflowStore(sql, transactions, mock(ModelProfileService.class));
        restarted.recoverInterrupted();
        var replay = restarted.admitDraft(request, null, "Unsaved", 0, InspectionWorkflowStoreTest.definition(), new JsonObject(), 5000);
        assertFalse(replay.created());
        assertEquals("FAILED", replay.run().status());
        assertEquals("MANAGER_RESTARTED_BEFORE_DISPATCH", replay.run().errorCode());
        assertTrue(replay.run().processCleaned());
        assertEquals("TRIAL_REQUEST_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> restarted.admitDraft(request, null, "Different", 0, InspectionWorkflowStoreTest.definition(), new JsonObject(), 5000)).getMessage());
    }

    @Test
    void sameAttemptAfterCompletionReturnsHistoryAndCannotAlterInputs() throws Exception {
        var store = InspectionWorkflowStoreTest.store();
        String request = UUID.randomUUID().toString();
        var first = store.admitDraft(request, null, "Trial", 0, InspectionWorkflowStoreTest.definition(), new JsonObject(), 5000);
        store.finish(request, "SUCCEEDED", null, new JsonObject(), true);
        var replay = store.admitDraft(request, null, "Trial", 0, InspectionWorkflowStoreTest.definition(), new JsonObject(), 5000);
        assertFalse(replay.created());
        assertEquals(first.run().workflowId(), replay.run().workflowId());
        assertEquals("SUCCEEDED", replay.run().status());
        var changed = new JsonObject();
        changed.addProperty("score", 3);
        assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.admitDraft(request, null, "Trial", 0, InspectionWorkflowStoreTest.definition(), changed, 5000));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.requestCancel(request));
        assertEquals("SUCCEEDED", store.run(request).status());
    }
}
