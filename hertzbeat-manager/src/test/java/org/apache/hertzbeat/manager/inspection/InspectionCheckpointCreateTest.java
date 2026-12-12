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
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.gson.JsonObject;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.TransactionSystemException;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Real separate JDBC connections, lost acknowledgements and deletion; no provider or shared database. */
@Timeout(20)
class InspectionCheckpointCreateTest {
    private static final String SESSION = "12345678-1234-4234-8234-123456789012";
    private static final String EDITOR = "{\"name\":\"\",\"nodeId\":\"\",\"canvas\":{\"nodes\":[],\"edges\":[]}}";
    private DriverManagerDataSource source;
    private JdbcTemplate sql;
    private InspectionEditorCheckpointStore store;

    @BeforeEach
    void database() throws Exception {
        source = PublicB200Schema.fresh("checkpoint-create");
        sql = new JdbcTemplate(source);
        store = store(sql);
    }

    @AfterEach
    void close() { sql.execute("SHUTDOWN"); }

    @Test
    void sameCreateReplaysTheCommittedAcknowledgementWithoutAnotherRow() throws Exception {
        var write = request(UUID.randomUUID().toString());
        var first = store.save("alice", write);
        assertEquals(first, store.save("alice", write));
        assertEquals(1, count("hzb_inspection_editor_checkpoint"));
        assertEquals(1, count("hzb_inspection_checkpoint_create"));
    }

    @Test
    void distinctRequestKeysAreIndependentOfTheEditorSession() throws Exception {
        var first = store.save("alice", request(UUID.randomUUID().toString()));
        var second = store.save("alice", request(UUID.randomUUID().toString()));
        assertNotEquals(first.id(), second.id());
        assertEquals(2, count("hzb_inspection_checkpoint_create"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "not-a-uuid", "12345678-1234-4234-8234-12345678901F"})
    void createRequiresAnExactRequestUuid(String key) throws Exception {
        var write = request(key);
        assertCode("INVALID_EDITOR_CHECKPOINT_CREATE_REQUEST_ID", () -> store.save("alice", write));
        assertEquals(0, count("hzb_inspection_editor_checkpoint"));
    }

    @Test
    void omittedCreateKeyIsRejected() throws Exception {
        var value = json(null);
        value.remove("createRequestId");
        var write = read(value);
        assertCode("INVALID_EDITOR_CHECKPOINT_CREATE_REQUEST_ID", () -> store.save("alice", write));
    }

    @ParameterizedTest
    @ValueSource(strings = {"editorSessionId", "workflowId", "baseDraftVersion", "editorJson"})
    void consumedKeyRejectsEveryChangedPayloadField(String field) throws Exception {
        String key = UUID.randomUUID().toString();
        store.save("alice", request(key));
        var changed = json(key);
        if (field.equals("baseDraftVersion")) changed.addProperty(field, 1);
        else changed.addProperty(field, field.equals("editorJson") ? " " + EDITOR : UUID.randomUUID().toString());
        var write = read(changed);
        assertCode("EDITOR_CHECKPOINT_CREATE_REQUEST_CONFLICT", () -> store.save("alice", write));
        assertEquals(1, count("hzb_inspection_editor_checkpoint"));
    }

    @Test
    void ownerIdentityRemainsExactUnderCaseInsensitiveSql() throws Exception {
        sql.execute("alter table hzb_inspection_editor_checkpoint alter column owner_id varchar_ignorecase(256) not null");
        var write = request(UUID.randomUUID().toString());
        var first = store.save("alice", write);
        var second = store.save("Alice", write);
        assertNotEquals(first.id(), second.id());
        assertCode("EDITOR_CHECKPOINT_NOT_FOUND", () -> store.get("ALICE", first.id()));
        var update = json(null);
        update.addProperty("id", first.id());
        update.addProperty("expectedRevision", 1);
        update.addProperty("expectedEditorSessionId", SESSION);
        var foreign = read(update);
        assertCode("EDITOR_CHECKPOINT_NOT_FOUND", () -> store.save("ALICE", foreign));
        assertEquals(first, store.get("alice", first.id()));
    }

    @Test
    void replayAfterAnUpdateIsAnExplicitConflict() throws Exception {
        String key = UUID.randomUUID().toString();
        var first = store.save("alice", request(key));
        var update = json(null);
        update.addProperty("id", first.id());
        update.addProperty("expectedRevision", 1);
        update.addProperty("expectedEditorSessionId", SESSION);
        store.save("alice", read(update));
        var replay = request(key);
        assertCode("EDITOR_CHECKPOINT_CREATE_ADVANCED_CONFLICT", () -> store.save("alice", replay));
        assertEquals(1, count("hzb_inspection_editor_checkpoint"));
    }

    @Test
    void deletionKeepsTheConsumedKeyWithoutRetainingEditorContent() throws Exception {
        var write = request(UUID.randomUUID().toString());
        var first = store.save("alice", write);
        sql.update("delete from hzb_inspection_editor_checkpoint where id=?", first.id());
        assertCode("EDITOR_CHECKPOINT_CREATE_RETIRED", () -> store.save("alice", write));
        var changed = json(write.createRequestId());
        changed.addProperty("baseDraftVersion", 1);
        var different = read(changed);
        assertCode("EDITOR_CHECKPOINT_CREATE_REQUEST_CONFLICT", () -> store.save("alice", different));
        assertEquals(0, count("hzb_inspection_editor_checkpoint"));
        assertEquals(1, count("hzb_inspection_checkpoint_create"));
        assertNull(sql.queryForObject("select checkpoint_id from hzb_inspection_checkpoint_create", String.class));
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void databaseUniquenessArbitratesTwoConnectionsAndRollsBackTheLosingCheckpoint(boolean different) throws Exception {
        var inserted = new CountDownLatch(2);
        Set<Integer> connections = ConcurrentHashMap.newKeySet();
        var barrier = new JdbcTemplate(source) {
            @Override public int update(String statement, Object... args) {
                int result = super.update(statement, args);
                if (statement.startsWith("insert into hzb_inspection_editor_checkpoint(")) {
                    connections.add(execute((ConnectionCallback<Integer>) connection -> System.identityHashCode(connection)));
                    inserted.countDown();
                    try { assertTrue(inserted.await(5, TimeUnit.SECONDS)); }
                    catch (InterruptedException failure) { throw new AssertionError(failure); }
                }
                return result;
            }
        };
        var left = store(barrier);
        var right = store(barrier);
        String key = UUID.randomUUID().toString();
        var a = request(key);
        var changed = json(key);
        if (different) changed.addProperty("baseDraftVersion", 1);
        var b = read(changed);
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var one = workers.submit(() -> outcome(left, a));
            var two = workers.submit(() -> outcome(right, b));
            var results = List.of(one.get(10, TimeUnit.SECONDS), two.get(10, TimeUnit.SECONDS));
            assertEquals(different ? 1 : 2, results.stream().filter(InspectionEditorCheckpointStore.Checkpoint.class::isInstance).count());
            if (different) assertEquals(1, results.stream().filter("EDITOR_CHECKPOINT_CREATE_REQUEST_CONFLICT"::equals).count());
            else assertEquals(results.getFirst(), results.getLast());
        }
        assertEquals(2, connections.size());
        assertEquals(1, count("hzb_inspection_editor_checkpoint"));
        assertEquals(1, count("hzb_inspection_checkpoint_create"));
    }

    @Test
    void failedReceiptInsertionRollsBackTheCheckpoint() throws Exception {
        var failing = store(new JdbcTemplate(source) {
            @Override public int update(String statement, Object... args) {
                if (statement.startsWith("insert into hzb_inspection_checkpoint_create")) {
                    throw new DataIntegrityViolationException("Synthetic receipt insert failure");
                }
                return super.update(statement, args);
            }
        });
        var write = request(UUID.randomUUID().toString());
        assertThrows(DataIntegrityViolationException.class, () -> failing.save("alice", write));
        assertEquals(0, count("hzb_inspection_editor_checkpoint"));
        assertEquals(0, count("hzb_inspection_checkpoint_create"));
    }

    @Test
    void committedTransactionCanReplayAfterItsCommitAcknowledgementThrows() throws Exception {
        var failOnce = new AtomicBoolean(true);
        var manager = new DataSourceTransactionManager(source) {
            @Override protected void doCommit(DefaultTransactionStatus status) {
                // A pre-commit exception would test rollback rather than an unknown committed outcome.
                super.doCommit(status);
                if (failOnce.compareAndSet(true, false)) throw new TransactionSystemException("Synthetic post-commit failure");
            }
        };
        var uncertain = new InspectionEditorCheckpointStore(sql, new TransactionTemplate(manager));
        var write = request(UUID.randomUUID().toString());
        assertThrows(TransactionSystemException.class, () -> uncertain.save("alice", write));
        assertEquals(1, count("hzb_inspection_editor_checkpoint"));
        assertEquals(1, count("hzb_inspection_checkpoint_create"));
        var id = sql.queryForObject("select checkpoint_id from hzb_inspection_checkpoint_create", String.class);
        var committed = store.get("alice", id);
        assertEquals(1, committed.revision());
        assertEquals(write.editorJson(), committed.editorJson());
        assertEquals(committed, uncertain.save("alice", write));
        assertEquals(1, count("hzb_inspection_editor_checkpoint"));
        assertEquals(1, count("hzb_inspection_checkpoint_create"));
    }

    @Test
    void winnerReadFailureAfterActualDuplicateRollbackKeepsTheOriginalKeyRecoverable() throws Exception {
        var absent = new CountDownLatch(1);
        var winnerCommitted = new CountDownLatch(1);
        var reads = new AtomicInteger();
        var duplicate = new AtomicBoolean();
        var rolledBack = new AtomicBoolean();
        var losingId = new AtomicReference<String>();
        var failing = new JdbcTemplate(source) {
            @Override public <T> List<T> query(String statement, RowMapper<T> mapper, Object... args) {
                if (!statement.startsWith("select fingerprint_version,")) return super.query(statement, mapper, args);
                int read = reads.incrementAndGet();
                if (read == 2) {
                    assertTrue(duplicate.get());
                    assertTrue(rolledBack.get());
                    assertFalse(TransactionSynchronizationManager.isActualTransactionActive());
                    throw new DataAccessResourceFailureException("Synthetic winner lookup outage");
                }
                var rows = super.query(statement, mapper, args);
                if (read == 1) {
                    assertTrue(rows.isEmpty());
                    absent.countDown();
                    await(winnerCommitted);
                }
                return rows;
            }

            @Override public int update(String statement, Object... args) {
                if (statement.startsWith("insert into hzb_inspection_editor_checkpoint(")) losingId.set((String) args[0]);
                try { return super.update(statement, args); }
                catch (DuplicateKeyException failure) {
                    assertTrue(statement.startsWith("insert into hzb_inspection_checkpoint_create("));
                    duplicate.set(true);
                    throw failure;
                }
            }
        };
        var manager = new DataSourceTransactionManager(source) {
            @Override protected void doRollback(DefaultTransactionStatus status) {
                super.doRollback(status);
                rolledBack.set(true);
            }
        };
        var loser = new InspectionEditorCheckpointStore(failing, new TransactionTemplate(manager));
        var write = request(UUID.randomUUID().toString());
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var pending = workers.submit(() -> loser.save("alice", write));
            InspectionEditorCheckpointStore.Checkpoint winner;
            try {
                assertTrue(absent.await(5, TimeUnit.SECONDS));
                winner = store.save("alice", write);
            } finally { winnerCommitted.countDown(); }
            var failed = assertThrows(ExecutionException.class, () -> pending.get(10, TimeUnit.SECONDS));
            assertInstanceOf(DataAccessResourceFailureException.class, failed.getCause());
            assertNotNull(losingId.get());
            assertNotEquals(winner.id(), losingId.get());
            assertEquals(0, sql.queryForObject("select count(*) from hzb_inspection_editor_checkpoint where id=?", Integer.class, losingId.get()));
            assertEquals(winner, loser.save("alice", write));
        }
        assertEquals(3, reads.get());
        assertEquals(1, count("hzb_inspection_editor_checkpoint"));
        assertEquals(1, count("hzb_inspection_checkpoint_create"));
    }

    private static void await(CountDownLatch latch) {
        try { assertTrue(latch.await(5, TimeUnit.SECONDS)); }
        catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new AssertionError(interrupted);
        }
    }

    private static Object outcome(InspectionEditorCheckpointStore store, InspectionEditorCheckpointStore.Write write) {
        try { return store.save("alice", write); }
        catch (InspectionWorkflowStore.WorkflowException failure) { return failure.getMessage(); }
    }

    private InspectionEditorCheckpointStore store(JdbcTemplate template) {
        return new InspectionEditorCheckpointStore(template, new TransactionTemplate(new DataSourceTransactionManager(source)));
    }

    private int count(String table) { return sql.queryForObject("select count(*) from " + table, Integer.class); }

    private static void assertCode(String code, Runnable action) {
        assertEquals(code, assertThrows(InspectionWorkflowStore.WorkflowException.class, action::run).getMessage());
    }

    private static InspectionEditorCheckpointStore.Write request(String key) throws Exception { return read(json(key)); }

    private static InspectionEditorCheckpointStore.Write read(JsonObject value) throws Exception {
        return new ObjectMapper().readValue(value.toString(), InspectionEditorCheckpointStore.Write.class);
    }

    private static JsonObject json(String key) {
        var value = new JsonObject();
        value.addProperty("id", (String) null);
        value.addProperty("createRequestId", key);
        value.addProperty("expectedRevision", 0);
        value.addProperty("expectedEditorSessionId", (String) null);
        value.addProperty("editorSessionId", SESSION);
        value.addProperty("workflowId", (String) null);
        value.addProperty("baseDraftVersion", 0);
        value.addProperty("editorJson", EDITOR);
        return value;
    }
}
