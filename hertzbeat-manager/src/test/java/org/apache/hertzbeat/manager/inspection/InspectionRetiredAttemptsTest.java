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
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

import com.google.gson.JsonObject;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import org.apache.hertzbeat.manager.controller.InspectionWorkflowControllerAdvice;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

class InspectionRetiredAttemptsTest {
    @TempDir Path home;

    @Test void deletionAndRestartCannotReadmitAnOldAttemptButNewRequestsStillWork() throws Exception {
        var source = InspectionWorkflowStoreTest.source();
        var sql = new JdbcTemplate(source);
        var transactions = new TransactionTemplate(new DataSourceTransactionManager(source));
        var store = new InspectionWorkflowStore(sql, transactions, mock(ModelProfileService.class));
        var retired = new InspectionRetiredAttempts(home);
        store.setRetiredAttempts(retired);
        String id = UUID.randomUUID().toString();
        var first = store.admitDraft(id, null, "Synthetic", 0, InspectionWorkflowStoreTest.definition(), new JsonObject(), 5000);
        store.finish(id, "SUCCEEDED", null, new JsonObject(), true);
        retired.retire(id);
        retired.retire(id);
        sql.update("delete from hzb_inspection_workflow_run where id=?", id);
        sql.update("delete from hzb_inspection_workflow_version where workflow_id=?", first.run().workflowId());
        sql.update("delete from hzb_inspection_workflow where id=?", first.run().workflowId());
        var restarted = new InspectionWorkflowStore(sql, transactions, mock(ModelProfileService.class));
        restarted.setRetiredAttempts(new InspectionRetiredAttempts(home));
        var error = assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> restarted.admitDraft(id, null, "Synthetic", 0, InspectionWorkflowStoreTest.definition(), new JsonObject(), 5000));
        assertEquals("TRIAL_REQUEST_RETIRED", error.getMessage());
        assertEquals("TRIAL_REQUEST_RETIRED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> restarted.admitDraft(id, null, "", 0, new JsonObject(), new JsonObject(), 0)).getMessage());
        assertEquals(410, new InspectionWorkflowControllerAdvice().domain(error).getStatusCode().value());
        assertEquals(0, sql.queryForObject("select count(*) from hzb_inspection_workflow_run", Integer.class));
        assertTrue(restarted.admitDraft(UUID.randomUUID().toString(), null, "New synthetic", 0,
                InspectionWorkflowStoreTest.definition(), new JsonObject(), 5000).created());
    }

    @Test void admissionAndRetirementAreExclusiveAcrossServiceInstances() throws Exception {
        var first = new InspectionRetiredAttempts(home);
        var second = new InspectionRetiredAttempts(home);
        String id = UUID.randomUUID().toString();
        var entered = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        var attempted = new java.util.concurrent.CountDownLatch(1);
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var admission = pool.submit(() -> first.exclusive(() -> {
                first.requireActive(id);
                entered.countDown();
                try { release.await(); } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException(interrupted);
                }
                return true;
            }));
            assertTrue(entered.await(5, java.util.concurrent.TimeUnit.SECONDS));
            var retirement = pool.submit(() -> {
                attempted.countDown();
                second.retire(id);
                return true;
            });
            assertTrue(attempted.await(5, java.util.concurrent.TimeUnit.SECONDS));
            try {
                assertThrows(java.util.concurrent.TimeoutException.class,
                        () -> retirement.get(100, java.util.concurrent.TimeUnit.MILLISECONDS));
            } finally { release.countDown(); }
            assertTrue(admission.get(5, java.util.concurrent.TimeUnit.SECONDS));
            assertTrue(retirement.get(5, java.util.concurrent.TimeUnit.SECONDS));
            assertEquals("TRIAL_REQUEST_RETIRED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> first.exclusive(() -> {
                        first.requireActive(id);
                        return true;
                    })).getMessage());
        }
    }

    @Test void invalidIdsAndUnusableStorageFailClosed() throws Exception {
        var retired = new InspectionRetiredAttempts(home);
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> retired.requireActive("../unknown"));
        Files.createDirectories(home.resolve("data"));
        Files.writeString(home.resolve("data/inspection-retired-attempts"), "unavailable");
        assertEquals("TRIAL_RETIREMENT_UNAVAILABLE", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> retired.requireActive(UUID.randomUUID().toString())).getMessage());
    }
}
