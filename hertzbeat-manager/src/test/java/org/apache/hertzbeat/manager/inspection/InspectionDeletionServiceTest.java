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
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.gson.JsonObject;
import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.UnaryOperator;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.apache.hertzbeat.manager.controller.InspectionEditorCheckpointController;
import org.apache.hertzbeat.manager.controller.InspectionWorkflowControllerAdvice;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.support.TransactionTemplate;

@Timeout(20)
class InspectionDeletionServiceTest {
    @TempDir Path home;

    @Test void workflowDeletionRetiresItsCheckpointCreateRequest() throws Exception {
        var f = fixture();
        var draft = f.store.saveDraft(null, "Synthetic", 0, InspectionWorkflowStoreTest.definition());
        var checkpoints = new InspectionEditorCheckpointStore(f.sql, f.transactions);
        checkpoints.setWorkflows(f.store);
        var write = new InspectionEditorCheckpointStore.Write(null, 0, null, UUID.randomUUID().toString(), draft.id(), 1,
                "{\"name\":\"\",\"nodeId\":\"\",\"canvas\":{\"nodes\":[],\"edges\":[]}}", UUID.randomUUID().toString());
        checkpoints.save("alice", write);
        var preview = f.deletion.preview(draft.id());
        assertEquals(1, preview.checkpoints());
        assertEquals("DONE", f.deletion.deleteWorkflow(UUID.randomUUID().toString(), draft.id(), preview.token(), false).state());
        assertEquals("EDITOR_CHECKPOINT_CREATE_RETIRED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> checkpoints.save("alice", write)).getMessage());
        assertEquals(1, f.sql.queryForObject("select count(*) from hzb_inspection_checkpoint_create where checkpoint_id is null", Integer.class));
        assertEquals(0, f.sql.queryForObject("select count(*) from hzb_inspection_editor_checkpoint", Integer.class));
    }

    @Test void runDeletionRetiresTheCheckpointUsedAsItsDraftAdmissionId() throws Exception {
        var f = fixture();
        var checkpoints = checkpoints(f);
        var write = checkpointRequest();
        var checkpoint = checkpoints.save("alice", write);
        var run = terminalTrial(f, checkpoint.id());
        String request = UUID.randomUUID().toString();
        var deleted = f.deletion.deleteRuns(request, List.of(run.id()));
        assertEquals("DONE", deleted.state());
        assertEquals(deleted, f.deletion.deleteRuns(request, List.of(run.id())));
        assertEquals(1, f.sql.queryForObject("select count(*) from hzb_inspection_workflow_version where reference=?", Integer.class, run.workflowRef()));
        assertRetired(f, checkpoints, write, checkpoint.id());
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionEditorCheckpointController(checkpoints))
                .setControllerAdvice(new InspectionWorkflowControllerAdvice()).build();
        try (var context = mockStatic(SurenessContextHolder.class)) {
            var subject = mock(SubjectSum.class);
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(subject.getPrincipal()).thenReturn("alice");
            mvc.perform(post("/api/inspection-editor-checkpoints").contentType(MediaType.APPLICATION_JSON)
                            .content(new ObjectMapper().writeValueAsString(write)))
                    .andExpect(status().isGone()).andExpect(jsonPath("$.msg").value("EDITOR_CHECKPOINT_CREATE_RETIRED"));
        }
        assertEquals(0, f.sql.queryForObject("select count(*) from hzb_inspection_editor_checkpoint", Integer.class));
        assertEquals(1, f.sql.queryForObject("select count(*) from hzb_inspection_checkpoint_create", Integer.class));
    }

    @Test void runDeletionWaitsForAnInFlightCheckpointReplay() throws Exception {
        var f = fixture();
        var held = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var pause = new AtomicBoolean();
        var checkpoints = new InspectionEditorCheckpointStore(f.sql, f.transactions) {
            @Override public Checkpoint get(String owner, String id) {
                var value = super.get(owner, id);
                if (pause.compareAndSet(true, false)) {
                    held.countDown();
                    await(release);
                }
                return value;
            }
        };
        checkpoints.setWorkflows(f.store);
        var write = checkpointRequest();
        var checkpoint = checkpoints.save("alice", write);
        var run = terminalTrial(f, checkpoint.id());
        pause.set(true);
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var replay = workers.submit(() -> checkpoints.save("alice", write));
            var deleting = new CountDownLatch(1);
            java.util.concurrent.Future<InspectionDeletionJournal.Job> deletion;
            try {
                assertTrue(held.await(5, TimeUnit.SECONDS));
                deletion = workers.submit(() -> {
                    deleting.countDown();
                    return f.deletion.deleteRuns(UUID.randomUUID().toString(), List.of(run.id()));
                });
                assertTrue(deleting.await(5, TimeUnit.SECONDS));
                assertThrows(TimeoutException.class, () -> deletion.get(100, TimeUnit.MILLISECONDS));
                assertEquals(checkpoint.id(), f.sql.queryForObject("select checkpoint_id from hzb_inspection_checkpoint_create", String.class));
            } finally { release.countDown(); }
            assertEquals(checkpoint, replay.get(10, TimeUnit.SECONDS));
            assertEquals("DONE", deletion.get(10, TimeUnit.SECONDS).state());
        }
        assertRetired(f, checkpoints, write, checkpoint.id());
    }

    @Test void checkpointReplayWaitsForRunDeletionCommitThenSeesTheTombstone() throws Exception {
        var deleted = new CountDownLatch(1);
        var commit = new CountDownLatch(1);
        var f = fixture(template -> new JdbcTemplate(template.getDataSource()) {
            @Override public int update(String statement, Object... args) {
                int result = super.update(statement, args);
                if (statement.equals("delete from hzb_inspection_editor_checkpoint where id=?")) {
                    deleted.countDown();
                    await(commit);
                }
                return result;
            }
        });
        var checkpoints = checkpoints(f);
        var write = checkpointRequest();
        var checkpoint = checkpoints.save("alice", write);
        var run = terminalTrial(f, checkpoint.id());
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var deletion = workers.submit(() -> f.deletion.deleteRuns(UUID.randomUUID().toString(), List.of(run.id())));
            var retrying = new CountDownLatch(1);
            java.util.concurrent.Future<InspectionEditorCheckpointStore.Checkpoint> replay;
            try {
                assertTrue(deleted.await(5, TimeUnit.SECONDS));
                replay = workers.submit(() -> {
                    retrying.countDown();
                    return checkpoints.save("alice", write);
                });
                assertTrue(retrying.await(5, TimeUnit.SECONDS));
                assertThrows(TimeoutException.class, () -> replay.get(100, TimeUnit.MILLISECONDS));
                assertEquals(checkpoint.id(), f.sql.queryForObject("select checkpoint_id from hzb_inspection_checkpoint_create", String.class));
            } finally { commit.countDown(); }
            assertEquals("DONE", deletion.get(10, TimeUnit.SECONDS).state());
            var failure = assertThrows(ExecutionException.class, () -> replay.get(10, TimeUnit.SECONDS));
            assertInstanceOf(InspectionWorkflowStore.WorkflowException.class, failure.getCause());
            assertEquals("EDITOR_CHECKPOINT_CREATE_RETIRED", failure.getCause().getMessage());
        }
        assertRetired(f, checkpoints, write, checkpoint.id());
    }

    @Test void deletesOnlyTerminalReleasedRunsAndKeepsFrozenVersion() throws Exception {
        var f = fixture();
        var draft = f.store.saveDraft(null, "Synthetic", 0, InspectionWorkflowStoreTest.definition());
        var version = f.store.publish(draft.id(), 1);
        var run = f.store.enqueue(version.reference(), new JsonObject(), 5000);
        assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.deletion.deleteRuns(UUID.randomUUID().toString(), List.of(run.id())));
        f.store.finish(run.id(), "SUCCEEDED", null, new JsonObject(), true);
        Path file = home.resolve("data/inspection-artifacts").resolve(run.id()).resolve(UUID.randomUUID() + ".html");
        Files.createDirectories(file.getParent());
        Files.writeString(file, "synthetic");
        String request = UUID.randomUUID().toString();
        var job = f.deletion.deleteRuns(request, List.of(run.id()));
        assertEquals("DONE", job.state());
        assertFalse(Files.exists(file));
        assertEquals(0, f.sql.queryForObject("select count(*) from hzb_inspection_workflow_run", Integer.class));
        assertEquals(version.reference(), f.store.version(version.reference()).reference());
        assertEquals(draft.id(), f.store.draft(draft.id()).id());
        assertEquals(job, f.deletion.deleteRuns(request, List.of(run.id())));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> f.guard.requireActive(run.id()));
    }

    @Test void restartDeletesNeverDispatchedRunButPreservesUncertainRunningGuard() throws Exception {
        var f = fixture();
        var queuedDraft = f.store.saveDraft(null, "Queued", 0, InspectionWorkflowStoreTest.definition());
        var queuedVersion = f.store.publish(queuedDraft.id(), 1);
        var queued = f.store.enqueue(queuedVersion.reference(), new JsonObject(), 5000);

        var runningDraft = f.store.saveDraft(null, "Running", 0, InspectionWorkflowStoreTest.definition());
        var runningVersion = f.store.publish(runningDraft.id(), 1);
        var running = f.store.enqueue(runningVersion.reference(), new JsonObject(), 5000);
        assertTrue(f.store.started(running.id()));
        assertEquals(2, f.store.recoverInterrupted());

        assertEquals("DONE", f.deletion.deleteRuns(UUID.randomUUID().toString(), List.of(queued.id())).state());
        assertEquals("WORKFLOW_RUN_ACTIVE", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.deletion.deleteRuns(UUID.randomUUID().toString(), List.of(running.id()))).getMessage());
        assertEquals("WORKFLOW_RUN_ACTIVE", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.store.enqueue(runningVersion.reference(), new JsonObject(), 5000)).getMessage());
    }

    @Test void retirementKeepsEvidenceButPreventsNewExecution() throws Exception {
        var f = fixture();
        var draft = f.store.saveDraft(null, "Synthetic", 0, InspectionWorkflowStoreTest.definition());
        var v = f.store.publish(draft.id(), 1);
        var run = f.store.enqueue(v.reference(), new JsonObject(), 5000);
        f.store.finish(run.id(), "SUCCEEDED", null, new JsonObject(), true);
        f.deletion.retireVersion(v.reference());
        assertEquals(run.snapshotJson(), f.store.run(run.id()).snapshotJson());
        assertEquals(v.snapshotJson(), f.store.version(v.reference()).snapshotJson());
        assertTrue(f.deletion.versions(draft.id()).getFirst().retired());
        assertEquals("WORKFLOW_REVISION_RETIRED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.store.enqueue(v.reference(), new JsonObject(), 5000)).getMessage());
    }

    @Test void parentDependencyAndChangedPreviewPreventDeletion() throws Exception {
        var f = fixture();
        var child = f.store.saveDraft(null, "Child", 0, InspectionWorkflowStoreTest.definition());
        var version = f.store.publish(child.id(), 1);
        JsonObject definition = InspectionWorkflowStoreTest.definition();
        definition.getAsJsonObject("graph").getAsJsonArray("nodes").add(
                com.google.gson.JsonParser.parseString("""
                    {"id":"child","data":{"type":"hb.call","workflowRef":"%s","inputs":{"score":["start","score"]}}}
                    """.formatted(version.reference())));
        definition.getAsJsonObject("graph").add("edges", com.google.gson.JsonParser.parseString("""
                [{"source":"start","target":"child"},{"source":"child","target":"end"}]
                """));
        var parent = f.store.saveDraft(null, "Parent", 0, definition);
        assertEquals("WORKFLOW_DEPENDENCY_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.deletion.retireVersion(version.reference())).getMessage());
        f.store.publish(parent.id(), 1);
        assertEquals("WORKFLOW_DEPENDENCY_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.deletion.retireVersion(version.reference())).getMessage());
        var preview = f.deletion.preview(parent.id());
        f.store.saveDraft(parent.id(), "Changed", 1, definition);
        assertEquals("WORKFLOW_DELETE_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.deletion.deleteWorkflow(UUID.randomUUID().toString(), parent.id(), preview.token(), false)).getMessage());
    }

    @Test void failedArtifactDeletionCanRetryAfterRestartWithoutReadmittingRuns() throws Exception {
        var f = fixture();
        var draft = f.store.saveDraft(null, "Synthetic", 0, InspectionWorkflowStoreTest.definition());
        var v = f.store.publish(draft.id(), 1);
        var run = f.store.enqueue(v.reference(), new JsonObject(), 5000);
        f.store.finish(run.id(), "SUCCEEDED", null, new JsonObject(), true);
        Path runDirectory = home.resolve("data/inspection-artifacts").resolve(run.id());
        Files.createDirectories(runDirectory.getParent());
        Files.createSymbolicLink(runDirectory, home);
        var job = f.deletion.deleteRuns(UUID.randomUUID().toString(), List.of(run.id()));
        assertEquals("FILES_PENDING", job.state());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> f.guard.requireActive(run.id()));
        Files.delete(runDirectory);
        var restarted = new InspectionDeletionService(f.sql, f.transactions, f.store, f.guard,
                new InspectionDeletionJournal(home), mock(ObjectProvider.class));
        assertEquals("DONE", restarted.retry(job.id()).state());
        assertEquals(0, f.sql.queryForObject("select count(*) from hzb_inspection_workflow_run", Integer.class));
    }

    @Test void scheduleChangesInvalidateConfirmationAndRequireExplicitStop() throws Exception {
        var f = fixture();
        var draft = f.store.saveDraft(null, "Scheduled", 0, InspectionWorkflowStoreTest.definition());
        var version = f.store.publish(draft.id(), 1);
        var schedules = new InspectionScheduleStore(f.sql, f.transactions, f.store);
        schedules.save(draft.id(), new InspectionScheduleStore.Write(0, version.reference(), true, 60000, "{}", 5000), 0);
        var first = f.deletion.preview(draft.id());
        assertEquals("WORKFLOW_SCHEDULE_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.deletion.deleteWorkflow(UUID.randomUUID().toString(), draft.id(), first.token(), false)).getMessage());
        schedules.save(draft.id(), new InspectionScheduleStore.Write(1, version.reference(), true, 120000, "{}", 5000), 0);
        assertEquals("WORKFLOW_DELETE_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.deletion.deleteWorkflow(UUID.randomUUID().toString(), draft.id(), first.token(), true)).getMessage());
        var current = f.deletion.preview(draft.id());
        assertEquals("DONE", f.deletion.deleteWorkflow(UUID.randomUUID().toString(), draft.id(), current.token(), true).state());
        assertEquals(0, f.sql.queryForObject("select count(*) from hzb_inspection_workflow", Integer.class));
        assertEquals(0, f.sql.queryForObject("select count(*) from hzb_inspection_schedule", Integer.class));
    }

    @Test void workflowDeletionPreservesOtherWorkflowsAndRejectsStaleCheckpointSave() throws Exception {
        var f = fixture();
        var kept = f.store.saveDraft(null, "Keep", 0, InspectionWorkflowStoreTest.definition());
        var removed = f.store.saveDraft(null, "Remove", 0, InspectionWorkflowStoreTest.definition());
        var v = f.store.publish(removed.id(), 1);
        var run = f.store.enqueue(v.reference(), new JsonObject(), 5000);
        f.store.finish(run.id(), "CANCELLED", null, new JsonObject(), false);
        var preview = f.deletion.preview(removed.id());
        assertEquals("WORKFLOW_RUN_ACTIVE", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.deletion.deleteWorkflow(UUID.randomUUID().toString(), removed.id(), preview.token(), false)).getMessage());
        f.sql.update("update hzb_inspection_workflow_run set process_cleaned=true where id=?", run.id());
        String request = UUID.randomUUID().toString();
        var result = f.deletion.deleteWorkflow(request, removed.id(), preview.token(), false);
        assertEquals("DONE", result.state());
        assertEquals(result, f.deletion.deleteWorkflow(request, removed.id(), preview.token(), false));
        assertEquals(kept, f.store.draft(kept.id()));
        var checkpoints = new InspectionEditorCheckpointStore(f.sql, f.transactions);
        checkpoints.setWorkflows(f.store);
        assertEquals("WORKFLOW_NOT_FOUND", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> checkpoints.save("owner", new InspectionEditorCheckpointStore.Write(null, 0, null,
                        UUID.randomUUID().toString(), removed.id(), 1, "{\"name\":\"\",\"nodeId\":\"\",\"canvas\":{\"nodes\":[],\"edges\":[]}}", UUID.randomUUID().toString()))).getMessage());
        assertEquals(0, f.sql.queryForObject("select count(*) from hzb_inspection_editor_checkpoint", Integer.class));
    }

    private Fixture fixture() throws Exception {
        return fixture(UnaryOperator.identity());
    }

    @SuppressWarnings("unchecked")
    private Fixture fixture(UnaryOperator<JdbcTemplate> customize) throws Exception {
        var source = PublicB200Schema.freshFile(home.resolve("synthetic-metadata"));
        var sql = customize.apply(new JdbcTemplate(source));
        var tx = new TransactionTemplate(new DataSourceTransactionManager(source));
        var store = new InspectionWorkflowStore(sql, tx, mock(ModelProfileService.class));
        var guard = new InspectionRetiredAttempts(home);
        store.setRetiredAttempts(guard);
        return new Fixture(sql, tx, store, guard, new InspectionDeletionService(sql, tx, store, guard,
                new InspectionDeletionJournal(home), mock(ObjectProvider.class)));
    }

    private static InspectionEditorCheckpointStore checkpoints(Fixture f) {
        var store = new InspectionEditorCheckpointStore(f.sql, f.transactions);
        store.setWorkflows(f.store);
        return store;
    }

    private static InspectionEditorCheckpointStore.Write checkpointRequest() {
        return new InspectionEditorCheckpointStore.Write(null, 0, null, UUID.randomUUID().toString(), null, 0,
                "{\"name\":\"Synthetic\",\"nodeId\":\"\",\"canvas\":{\"nodes\":[],\"edges\":[]}}", UUID.randomUUID().toString());
    }

    private static InspectionWorkflowStore.Run terminalTrial(Fixture f, String checkpointId) {
        var inputs = new JsonObject();
        inputs.addProperty("score", 1);
        var run = f.store.admitDraft(checkpointId, null, "Synthetic", 0, InspectionWorkflowStoreTest.definition(), inputs, 5000).run();
        assertEquals(checkpointId, run.id());
        // Only terminal metadata is needed; this fixture does not launch an execution worker.
        f.store.finish(run.id(), "SUCCEEDED", null, new JsonObject(), true);
        return run;
    }

    private static void assertRetired(Fixture f, InspectionEditorCheckpointStore checkpoints,
                                      InspectionEditorCheckpointStore.Write write, String checkpointId) {
        assertEquals(0, f.sql.queryForObject("select count(*) from hzb_inspection_workflow_run", Integer.class));
        assertEquals(0, f.sql.queryForObject("select count(*) from hzb_inspection_editor_checkpoint", Integer.class));
        assertEquals(1, f.sql.queryForObject("select count(*) from hzb_inspection_checkpoint_create", Integer.class));
        assertNull(f.sql.queryForObject("select checkpoint_id from hzb_inspection_checkpoint_create", String.class));
        assertEquals("EDITOR_CHECKPOINT_CREATE_RETIRED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> checkpoints.save("alice", write)).getMessage());
        assertEquals("TRIAL_REQUEST_RETIRED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> terminalTrial(f, checkpointId)).getMessage());
        assertEquals(0, f.sql.queryForObject("select count(*) from hzb_inspection_editor_checkpoint", Integer.class));
        assertEquals(0, f.sql.queryForObject("select count(*) from hzb_inspection_workflow_run", Integer.class));
    }

    private static void await(CountDownLatch latch) {
        try { assertTrue(latch.await(5, TimeUnit.SECONDS)); }
        catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new AssertionError(interrupted);
        }
    }

    private record Fixture(JdbcTemplate sql, TransactionTemplate transactions, InspectionWorkflowStore store,
                           InspectionRetiredAttempts guard, InspectionDeletionService deletion) { }
}
