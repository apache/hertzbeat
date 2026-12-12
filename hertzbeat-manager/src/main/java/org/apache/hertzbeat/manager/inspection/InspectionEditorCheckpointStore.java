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

import static org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore.error;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.security.MessageDigest;
import java.util.Set;
import java.util.UUID;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** Private incomplete authoring state, independent of executable workflow drafts and releases. */
@Service
public class InspectionEditorCheckpointStore {
    private final JdbcTemplate sql;
    private final TransactionTemplate transactions;
    private InspectionWorkflowStore workflows;

    @org.springframework.beans.factory.annotation.Autowired
    public void setWorkflows(InspectionWorkflowStore workflows) { this.workflows = workflows; }


    public InspectionEditorCheckpointStore(JdbcTemplate sql, TransactionTemplate transactions) {
        this.sql = sql;
        this.transactions = transactions;
    }

    public Checkpoint get(String owner, String id) {
        actor(owner);
        uuid(id);
        return sql.query("select * from hzb_inspection_editor_checkpoint where id=? and owner_id=?", (row, index) -> {
            if (!owner.equals(row.getString("owner_id"))) throw error("EDITOR_CHECKPOINT_NOT_FOUND");
            return new Checkpoint(row.getString("id"), row.getInt("revision"), row.getString("editor_session_id"),
                    row.getString("workflow_id"), row.getInt("base_draft_version"), row.getString("editor_json"), row.getLong("updated_at"));
        }, id, owner)
                .stream().findFirst().orElseThrow(() -> error("EDITOR_CHECKPOINT_NOT_FOUND"));
    }

    public Checkpoint save(String owner, Write write) {
        return workflows == null ? saveLocked(owner, write, false) : workflows.exclusive(() -> saveLocked(owner, write, false));
    }

    /** Direct-session retries only read the advanced receipt; they never restore its original document or execute it. */
    Checkpoint createForRecording(String owner, Write write) {
        if (write == null || write.id() != null || write.workflowId() != null || write.baseDraftVersion() != 0) {
            throw error("INVALID_EDITOR_CHECKPOINT");
        }
        return workflows == null ? saveLocked(owner, write, true) : workflows.exclusive(() -> saveLocked(owner, write, true));
    }

    private Checkpoint saveLocked(String owner, Write write, boolean recordingReplay) {
        actor(owner);
        if (write == null || write.baseDraftVersion() < 0 || write.expectedRevision() < 0) throw error("INVALID_EDITOR_CHECKPOINT");
        uuid(write.editorSessionId());
        if (write.workflowId() != null) uuid(write.workflowId());
        validate(write.editorJson());
        if (write.id() == null) {
            if (write.expectedRevision() != 0 || write.expectedEditorSessionId() != null) throw error("EDITOR_CHECKPOINT_CONFLICT");
            InspectionCheckpointCreateAttempt.requestId(write.createRequestId());
            return create(owner, write, recordingReplay);
        }
        if (write.createRequestId() != null) throw error("INVALID_EDITOR_CHECKPOINT");
        uuid(write.id());
        uuid(write.expectedEditorSessionId());
        return transactions.execute(status -> {
            get(owner, write.id());
            requireWorkflow(write);
            if (sql.update("update hzb_inspection_editor_checkpoint set revision=revision+1,editor_session_id=?,workflow_id=?,base_draft_version=?,editor_json=?,updated_at=?"
                            + " where id=? and owner_id=? and revision=? and editor_session_id=?",
                    write.editorSessionId(), write.workflowId(), write.baseDraftVersion(), write.editorJson(), System.currentTimeMillis(),
                    write.id(), owner, write.expectedRevision(), write.expectedEditorSessionId()) != 1) throw error("EDITOR_CHECKPOINT_CONFLICT");
            return get(owner, write.id());
        });
    }

    private Checkpoint create(String owner, Write write, boolean recordingReplay) {
        byte[] ownerKey = InspectionCheckpointCreateAttempt.owner(owner);
        byte[] fingerprint = InspectionCheckpointCreateAttempt.fingerprint(write);
        Checkpoint replay = replay(owner, write, ownerKey, fingerprint, recordingReplay);
        if (replay != null) return replay;
        try {
            return transactions.execute(status -> {
                requireWorkflow(write);
                String id = UUID.randomUUID().toString();
                long now = System.currentTimeMillis();
                sql.update("insert into hzb_inspection_editor_checkpoint(id,owner_id,revision,editor_session_id,workflow_id,base_draft_version,editor_json,updated_at)"
                        + " values(?,?,1,?,?,?,?,?)", id, owner, write.editorSessionId(), write.workflowId(), write.baseDraftVersion(), write.editorJson(), now);
                sql.update("insert into hzb_inspection_checkpoint_create(owner_key,request_id,fingerprint_version,request_fingerprint,checkpoint_id,created_at)"
                        + " values(?,?,1,?,?,?)", ownerKey, write.createRequestId(), fingerprint, id, now);
                return get(owner, id);
            });
        } catch (DataIntegrityViolationException failed) {
            // A duplicate-key loser must roll back its checkpoint before reading the committed winner (PostgreSQL).
            replay = replay(owner, write, ownerKey, fingerprint, recordingReplay);
            if (replay != null) return replay;
            throw failed;
        }
    }

    private Checkpoint replay(String owner, Write write, byte[] ownerKey, byte[] fingerprint, boolean recordingReplay) {
        var receipts = sql.query("select fingerprint_version,request_fingerprint,checkpoint_id from hzb_inspection_checkpoint_create where owner_key=? and request_id=?",
                (row, index) -> new CreateReceipt(row.getInt(1), row.getBytes(2), row.getString(3)), ownerKey, write.createRequestId());
        if (receipts.isEmpty()) return null;
        var receipt = receipts.getFirst();
        if (receipt.version() != 1 || !MessageDigest.isEqual(receipt.fingerprint(), fingerprint)) throw error("EDITOR_CHECKPOINT_CREATE_REQUEST_CONFLICT");
        if (receipt.checkpointId() == null) throw error("EDITOR_CHECKPOINT_CREATE_RETIRED");
        Checkpoint checkpoint;
        try { checkpoint = get(owner, receipt.checkpointId()); }
        catch (InspectionWorkflowStore.WorkflowException missing) {
            if ("EDITOR_CHECKPOINT_NOT_FOUND".equals(missing.getMessage())) throw error("EDITOR_CHECKPOINT_CREATE_RETIRED");
            throw missing;
        }
        if (checkpoint.revision() != 1 && !recordingReplay) throw error("EDITOR_CHECKPOINT_CREATE_ADVANCED_CONFLICT");
        return checkpoint;
    }

    private void requireWorkflow(Write write) {
        if (write.workflowId() != null && workflows != null) workflows.draft(write.workflowId());
    }

    private record CreateReceipt(int version, byte[] fingerprint, String checkpointId) { }

    static void validate(String value) {
        if (value == null || value.length() > 262_144) throw error("INVALID_EDITOR_CHECKPOINT");
        try {
            JsonObject content = InspectionWorkflowStore.object(value);
            if (!Set.of("name", "canvas", "nodeId", "viewport", "authoring", "recording").containsAll(content.keySet())
                    || content.get("name").getAsString().length() > 100 || content.get("nodeId").getAsString().length() > 128) throw error("INVALID_EDITOR_CHECKPOINT");
            JsonObject canvas = content.getAsJsonObject("canvas");
            if (canvas.getAsJsonArray("nodes").size() > 128 || canvas.getAsJsonArray("edges").size() > 512) throw error("INVALID_EDITOR_CHECKPOINT");
            if (content.has("authoring")) validateAuthoring(content.getAsJsonObject("authoring"));
            if (content.has("recording")) InspectionRecordingDraft.validate(content.getAsJsonObject("recording"));
            InspectionReplayProfile.read(content);
            InspectionSecretBoundary.validate(content);
            scan(content, 0);
        } catch (RuntimeException invalid) {
            throw error("INVALID_EDITOR_CHECKPOINT");
        }
    }

    private static void validateAuthoring(JsonObject value) {
        if (!value.keySet().equals(Set.of("instruction", "model", "vision", "scope"))) throw error("INVALID_EDITOR_CHECKPOINT");
        for (var field : value.entrySet()) {
            if (!field.getValue().isJsonPrimitive() || !field.getValue().getAsJsonPrimitive().isString()
                    || field.getValue().getAsString().length() > ("instruction".equals(field.getKey()) ? 4000 : 128)) {
                throw error("INVALID_EDITOR_CHECKPOINT");
            }
        }
    }

    private static void scan(JsonElement value, int depth) {
        if (depth > 32) throw error("INVALID_EDITOR_CHECKPOINT");
        if (value.isJsonObject()) {
            for (var entry : value.getAsJsonObject().entrySet()) {
                String key = entry.getKey().replace("_", "").replace("-", "").toLowerCase(java.util.Locale.ROOT);
                if (Set.of("password", "username", "apikey", "secret", "token", "cookie", "cookies", "storagestate", "authorization").contains(key)) {
                    throw error("INVALID_EDITOR_CHECKPOINT");
                }
                if (key.equals("credentialref") && !entry.getValue().getAsString().matches("(?:|[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}|cred:[a-f0-9-]{36}@[1-9][0-9]{0,6})")) {
                    throw error("INVALID_EDITOR_CHECKPOINT");
                }
                scan(entry.getValue(), depth + 1);
            }
        } else if (value.isJsonArray()) {
            if (value.getAsJsonArray().size() > 1024) throw error("INVALID_EDITOR_CHECKPOINT");
            for (JsonElement item : value.getAsJsonArray()) scan(item, depth + 1);
        } else if (value.isJsonPrimitive() && value.getAsString().length() > 16_384) throw error("INVALID_EDITOR_CHECKPOINT");
    }

    private static void actor(String owner) {
        if (owner == null || owner.isBlank() || owner.length() > 256) throw error("INSPECTION_ADMIN_REQUIRED");
    }

    private static void uuid(String value) {
        if (value == null || !value.matches("[a-f0-9-]{36}")) throw error("INVALID_EDITOR_CHECKPOINT");
    }

    /** No executable workflow validation is performed at this incomplete authoring boundary. */
    public record Write(String id, int expectedRevision, String expectedEditorSessionId, String editorSessionId,
                        String workflowId, int baseDraftVersion, String editorJson, String createRequestId) { }

    /** Owner is deliberately excluded from the response. */
    public record Checkpoint(String id, int revision, String editorSessionId, String workflowId,
                             int baseDraftVersion, String editorJson, long updatedAt) { }
}
