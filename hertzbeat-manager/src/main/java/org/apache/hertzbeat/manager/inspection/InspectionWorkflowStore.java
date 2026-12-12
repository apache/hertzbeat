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

import com.google.gson.Gson;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.apache.hertzbeat.manager.inspection.runtime.GraphonProcessDriver;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** Manager-owned immutable workflow releases and durable execution journal. No graph scheduling occurs here. */
@Service
public class InspectionWorkflowStore {
    private static final Gson GSON = new Gson();
    private static final Set<String> TERMINAL = Set.of("SUCCEEDED", "FAILED", "CANCELLED", "TIMED_OUT", "UNKNOWN");
    private final JdbcTemplate sql;
    private final TransactionTemplate transactions;
    private final ModelProfileService models;
    private final org.apache.hertzbeat.manager.variable.SharedVariableStore variables;

    private InspectionRetiredAttempts retiredAttempts;

    /** Server-only scheduled admission. Never called from draft or ordinary HTTP submission. */
    Run enqueueScheduled(String reference, JsonObject inputs, int timeoutMs, String grant) {
        if (timeoutMs < 100 || timeoutMs > 3_600_000 || inputs == null) throw error("INVALID_RUN_REQUEST");
        InspectionSecretBoundary.validatePublic(inputs);
        var version = executableVersion(reference);
        requireSchedulableProfiles(object(version.snapshotJson()).getAsJsonObject("profiles"));
        return enqueue(version, inputs, timeoutMs, UUID.randomUUID().toString());
    }

    /** Checked throughout the process lifetime, including cancellation polling between host calls. */
    boolean scheduledExecutionAllowed(Run run) {
        try {
            requireSchedulableProfiles(object(run.snapshotJson()).getAsJsonObject("profiles"));
            return true;
        } catch (RuntimeException denied) { return false; }
    }

    @org.springframework.beans.factory.annotation.Autowired
    public void setRetiredAttempts(InspectionRetiredAttempts retiredAttempts) { this.retiredAttempts = retiredAttempts; }

    public InspectionWorkflowStore(JdbcTemplate sql, TransactionTemplate transactions, ModelProfileService models) {
        this(sql, transactions, models, null);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public InspectionWorkflowStore(JdbcTemplate sql, TransactionTemplate transactions, ModelProfileService models,
            org.apache.hertzbeat.manager.variable.SharedVariableStore variables) {
        this.sql = sql;
        this.transactions = transactions;
        this.models = models;
        this.variables = variables;
    }

    public List<Draft> list() {
        return sql.query("select * from hzb_inspection_workflow where draft_version>0 order by updated_at desc limit 100", this::draftRow);
    }

    public Draft draft(String id) {
        return sql.query("select * from hzb_inspection_workflow where id=?", this::draftRow, id).stream()
                .findFirst().orElseThrow(() -> error("WORKFLOW_NOT_FOUND"));
    }

    public Draft saveDraft(String id, String name, int expectedVersion, JsonObject definition) {
        return exclusive(() -> saveDraftLocked(id, name, expectedVersion, definition));
    }

    public <T> T exclusive(java.util.function.Supplier<T> operation) {
        return retiredAttempts == null ? operation.get() : retiredAttempts.exclusive(operation);
    }

    private Draft saveDraftLocked(String id, String name, int expectedVersion, JsonObject definition) {
        if (name == null || name.isBlank() || name.length() > 100 || definition == null) throw error("INVALID_WORKFLOW");
        WorkflowDefinitionValidator.validate(definition);
        if (variables != null) variables.bind(definition);
        String document = bounded(definition, 262_144);
        InspectionSecretBoundary.validate(definition);
        WorkflowDefinitionValidator.validate(definition);
        if (id == null) {
            if (expectedVersion != 0) throw error("WORKFLOW_VERSION_CONFLICT");
            id = UUID.randomUUID().toString();
            sql.update("insert into hzb_inspection_workflow (id,name,draft_version,published_version,definition_json,updated_at) values (?,?,1,0,?,?)",
                    id, name.strip(), document, System.currentTimeMillis());
        } else if (sql.update("update hzb_inspection_workflow set name=?,draft_version=draft_version+1,definition_json=?,updated_at=? where id=? and draft_version=?",
                name.strip(), document, System.currentTimeMillis(), id, expectedVersion) != 1) {
            throw error("WORKFLOW_VERSION_CONFLICT");
        }
        return draft(id);
    }

    public Published publish(String id, int expectedDraftVersion) {
        return exclusive(() -> publishLocked(id, expectedDraftVersion));
    }

    private Published publishLocked(String id, int expectedDraftVersion) {
        return transactions.execute(status -> {
            Draft draft = draft(id);
            if (expectedDraftVersion < 1 || draft.draftVersion() != expectedDraftVersion || sql.update("update hzb_inspection_workflow set published_version=published_version+1"
                    + " where id=? and draft_version=? and published_version=?",
                    id, expectedDraftVersion, draft.publishedVersion()) != 1) throw error("WORKFLOW_VERSION_CONFLICT");
            int version = draft.publishedVersion() + 1;
            String reference = id + "@" + version;
            String frozen = freeze(reference, object(draft.definitionJson()));
            long now = System.currentTimeMillis();
            sql.update("insert into hzb_inspection_workflow_version (reference,workflow_id,revision_number,draft_version,name,snapshot_json,created_at) values (?,?,?,?,?,?,?)",
                    reference, id, version, expectedDraftVersion, draft.name(), frozen, now);
            return new Published(reference, id, version, draft.name(), frozen, now);
        });
    }

    private String freeze(String reference, JsonObject definition) {
        WorkflowDefinitionValidator.validateExecution(definition);
        JsonObject definitions = new JsonObject();
        JsonObject profiles = new JsonObject();
        definitions.add(reference, definition);
        for (JsonElement node : definition.getAsJsonObject("graph").getAsJsonArray("nodes")) {
            JsonObject data = node.getAsJsonObject().getAsJsonObject("data");
            String type = string(data, "type");
            if (("hb.call".equals(type) || "hb.foreach".equals(type))) {
                JsonObject child = object(executableVersion(string(data, "workflowRef")).snapshotJson());
                merge(definitions, child.getAsJsonObject("definitions"));
                merge(profiles, child.getAsJsonObject("profiles"));
            } else if ("hb.action".equals(type) && data.has("modelProfile")) {
                String modelId = string(data, "modelProfile");
                var model = models.view(modelId);
                if (model == null || model.credentialRevoked() || !model.capability().equals(string(data, "capability"))) {
                    throw error("MODEL_CAPABILITY_OR_REVISION_UNAVAILABLE");
                }
                JsonObject profile = new JsonObject();
                profile.addProperty("capability", model.capability());
                profile.addProperty("revision", model.version());
                profiles.add(modelId, profile);
            }
        }
        if (definitions.size() > 128) throw error("WORKFLOW_DEPENDENCY_LIMIT");
        checkDependencies(reference, definitions, new HashSet<>());
        JsonObject snapshot = new JsonObject();
        snapshot.addProperty("schemaVersion", 1);
        snapshot.addProperty("root", reference);
        snapshot.add("definitions", definitions);
        snapshot.add("profiles", profiles);
        return bounded(snapshot, 786_432);
    }

    private static void merge(JsonObject target, JsonObject source) {
        source.entrySet().forEach(entry -> {
            if (target.has(entry.getKey()) && !target.get(entry.getKey()).equals(entry.getValue())) throw error("SNAPSHOT_REVISION_CONFLICT");
            target.add(entry.getKey(), entry.getValue().deepCopy());
        });
    }

    private static void checkDependencies(String reference, JsonObject definitions, Set<String> ancestors) {
        String workflowId = reference.split("@", 2)[0];
        if (ancestors.size() >= 8 || !ancestors.add(workflowId)) throw error("WORKFLOW_DEPENDENCY_CYCLE");
        for (JsonElement node : definitions.getAsJsonObject(reference).getAsJsonObject("graph").getAsJsonArray("nodes")) {
            JsonObject data = node.getAsJsonObject().getAsJsonObject("data");
            if (("hb.call".equals(string(data, "type")) || "hb.foreach".equals(string(data, "type")))) checkDependencies(string(data, "workflowRef"), definitions, new HashSet<>(ancestors));
        }
    }

    public Published version(String reference) {
        if (reference == null || !reference.matches("[a-f0-9-]{36}@[1-9][0-9]{0,8}")) throw error("INVALID_WORKFLOW_REVISION");
        return runVersion(reference);
    }

    /** Internal release provenance is separate from the mutable editor revision and public version DTO. */
    public int publishedDraftVersion(String reference) {
        version(reference);
        return sql.queryForObject("select draft_version from hzb_inspection_workflow_version where reference=?", Integer.class, reference);
    }

    Published runVersion(String reference) {
        if (reference == null || !reference.matches("[a-f0-9-]{36}@(draft-)?[1-9][0-9]{0,8}")) throw error("INVALID_WORKFLOW_REVISION");
        return sql.query("select * from hzb_inspection_workflow_version where reference=?", (row, index) ->
                new Published(row.getString("reference"), row.getString("workflow_id"), row.getInt("revision_number"),
                        row.getString("name"), row.getString("snapshot_json"), row.getLong("created_at")), reference)
                .stream().findFirst().orElseThrow(() -> error("WORKFLOW_REVISION_NOT_FOUND"));
    }

    public Run enqueue(String reference, JsonObject inputs, int timeoutMs) {
        return exclusive(() -> enqueueLocked(reference, inputs, timeoutMs));
    }

    public Published executableVersion(String reference) {
        if (retiredAttempts != null && retiredAttempts.versionRetired(reference)) throw error("WORKFLOW_REVISION_RETIRED");
        Published version = version(reference);
        validateExecution(version);
        return version;
    }

    /** Check every frozen dependency before accepting unattended execution, without binding the editing principal. */
    public Published schedulableVersion(String reference) {
        Published version = executableVersion(reference);
        requireSchedulableProfiles(object(version.snapshotJson()).getAsJsonObject("profiles"));
        return version;
    }

    private Run enqueueLocked(String reference, JsonObject inputs, int timeoutMs) {
        if (timeoutMs < 100 || timeoutMs > 3_600_000 || inputs == null) throw error("INVALID_RUN_REQUEST");
        InspectionSecretBoundary.validatePublic(inputs);
        return enqueue(executableVersion(reference), inputs, timeoutMs);
    }

    private Run enqueue(Published version, JsonObject inputs, int timeoutMs) {
        return enqueue(version, inputs, timeoutMs, UUID.randomUUID().toString());
    }

    private Run enqueue(Published version, JsonObject inputs, int timeoutMs, String id) {
        validateExecution(version);
        String reference = version.reference();
        JsonObject executionSnapshot = object(version.snapshotJson());
        try {
            sql.update("insert into hzb_inspection_workflow_run"
                    + " (id,workflow_id,workflow_ref,active_workflow,status,snapshot_json,inputs_json,timeout_ms,created_at,process_cleaned,cancel_requested)"
                    + " values (?,?,?,?,'QUEUED',?,?,?,?,false,false)",
                    id, version.workflowId(), reference, version.workflowId(), bounded(executionSnapshot, 786_432), bounded(inputs, 65_536), timeoutMs, System.currentTimeMillis());
        } catch (DuplicateKeyException conflict) {
            throw error("WORKFLOW_RUN_ACTIVE");
        }
        return run(id);
    }

    private static void validateExecution(Published version) {
        for (var definition : object(version.snapshotJson()).getAsJsonObject("definitions").entrySet()) {
            WorkflowDefinitionValidator.validateExecution(definition.getValue().getAsJsonObject());
        }
    }

    /** Negative revisions are immutable trial receipts, never publishable or schedulable releases. */
    public Run enqueueDraft(String workflowId, String name, int expectedDraftVersion, JsonObject definition,
                            JsonObject inputs, int timeoutMs) {
        return admitDraft(UUID.randomUUID().toString(), workflowId, name, expectedDraftVersion, definition, inputs, timeoutMs).run();
    }

    /** The run primary key arbitrates concurrent retries; a losing transaction rolls back its hidden container and snapshot. */
    public DraftAdmission admitDraft(String requestId, String workflowId, String name, int expectedDraftVersion,
                                     JsonObject definition, JsonObject inputs, int timeoutMs) {
        if (retiredAttempts != null) {
            return retiredAttempts.exclusive(() -> admitDraftLocked(requestId, workflowId, name,
                    expectedDraftVersion, definition, inputs, timeoutMs));
        }
        return admitDraftLocked(requestId, workflowId, name, expectedDraftVersion, definition, inputs, timeoutMs);
    }

    private DraftAdmission admitDraftLocked(String requestId, String workflowId, String name, int expectedDraftVersion,
                                            JsonObject definition, JsonObject inputs, int timeoutMs) {
        if (retiredAttempts != null) retiredAttempts.requireActive(requestId);
        if (name == null || name.isBlank() || name.length() > 100 || definition == null
                || inputs == null || timeoutMs < 100 || timeoutMs > 3_600_000) throw error("INVALID_RUN_REQUEST");
        InspectionSecretBoundary.validate(definition);
        InspectionSecretBoundary.validatePublic(inputs);
        bounded(definition, 262_144);
        bounded(inputs, 65_536);
        String fingerprint = InspectionDraftAttempt.fingerprint(requestId, workflowId, name, expectedDraftVersion, definition, inputs, timeoutMs);
        Run replay = trialReplay(requestId, fingerprint);
        if (replay != null) return new DraftAdmission(replay, false);
        try {
            return new DraftAdmission(insertDraft(requestId, fingerprint, workflowId, name, expectedDraftVersion, definition, inputs, timeoutMs), true);
        } catch (RuntimeException failed) {
            // Inspect only after rollback: another request may have committed the same run ID.
            replay = trialReplay(requestId, fingerprint);
            if (replay != null) return new DraftAdmission(replay, false);
            throw failed;
        }
    }

    private Run trialReplay(String id, String fingerprint) {
        var existing = sql.query("select * from hzb_inspection_workflow_run where id=?", this::runRow, id);
        if (existing.isEmpty()) return null;
        Run run = existing.getFirst();
        JsonObject snapshot = object(run.snapshotJson());
        if (!snapshot.has("draftRequestFingerprint") || !fingerprint.equals(snapshot.get("draftRequestFingerprint").getAsString())) {
            throw error("TRIAL_REQUEST_CONFLICT");
        }
        return run;
    }

    private void requireSchedulableProfiles(JsonObject profiles) {
        for (String revision : profiles.keySet()) {
            var model = models.view(revision);
            if (model.credentialRevoked()) {
                throw error("MODEL_CAPABILITY_OR_REVISION_UNAVAILABLE");
            }
        }
    }

    /** Authenticated admission checks retry identity before consuming any expiring explicit-start review. */
    public Run replayDraft(String requestId, String workflowId, String name, int expectedDraftVersion,
                           JsonObject definition, JsonObject inputs, int timeoutMs) {
        return trialReplay(requestId, InspectionDraftAttempt.fingerprint(requestId, workflowId, name, expectedDraftVersion, definition, inputs, timeoutMs));
    }

    /** Only a newly committed admission may enter the process queue. Replays, including UNKNOWN after restart, never dispatch. */
    public record DraftAdmission(Run run, boolean created) { }

    private Run insertDraft(String requestId, String fingerprint, String workflowId, String name, int expectedDraftVersion,
                            JsonObject definition, JsonObject inputs, int timeoutMs) {
        JsonObject copy = definition.deepCopy();
        WorkflowDefinitionValidator.validate(copy);
        if (variables != null) variables.bind(copy);
        InspectionSecretBoundary.validate(copy);
        InspectionSecretBoundary.validatePublic(inputs);
        String document = bounded(copy, 262_144);
        return transactions.execute(status -> {
            String id = workflowId;
            if (id == null) {
                if (expectedDraftVersion != 0) throw error("WORKFLOW_VERSION_CONFLICT");
                id = UUID.randomUUID().toString();
                sql.update("insert into hzb_inspection_workflow (id,name,draft_version,published_version,definition_json,updated_at) values (?,?,0,0,?,?)",
                        id, name.strip(), document, System.currentTimeMillis());
            }
            var locked = sql.query("select * from hzb_inspection_workflow where id=? for update", this::draftRow, id);
            if (locked.isEmpty() || locked.getFirst().draftVersion() != expectedDraftVersion) throw error("WORKFLOW_VERSION_CONFLICT");
            int previous = sql.queryForObject("select coalesce(min(revision_number),0) from hzb_inspection_workflow_version where workflow_id=?",
                    Integer.class, id);
            int revision = Math.min(previous, 0) - 1;
            if (revision < -999_999_999) throw error("WORKFLOW_REVISION_LIMIT");
            String reference = id + "@draft-" + -revision;
            JsonObject snapshot = object(freeze(reference, copy));
            snapshot.addProperty("draftRequestFingerprint", fingerprint);
            String frozen = bounded(snapshot, 786_432);
            long now = System.currentTimeMillis();
            sql.update("insert into hzb_inspection_workflow_version (reference,workflow_id,revision_number,draft_version,name,snapshot_json,created_at) values (?,?,?,?,?,?,?)",
                    reference, id, revision, expectedDraftVersion, name.strip(), frozen, now);
            return enqueue(new Published(reference, id, revision, name.strip(), frozen, now), inputs, timeoutMs, requestId);
        });
    }

    public boolean started(String id) {
        return sql.update("update hzb_inspection_workflow_run set status='RUNNING',started_at=? where id=? and status='QUEUED' and cancel_requested=false",
                System.currentTimeMillis(), id) == 1;
    }

    public void requestCancel(String id) {
        if (sql.update("update hzb_inspection_workflow_run set cancel_requested=true where id=? and status in ('QUEUED','RUNNING')", id) != 1) {
            throw error("WORKFLOW_RUN_NOT_ACTIVE");
        }
    }

    /**
     * Atomically resolves the run against an accepted cancellation. A cancellation committed before this transition wins.
     *
     * @return the durable terminal run, or {@code null} when another lifecycle transition already won
     */
    public Run finish(String id, String status, String errorCode, JsonObject outputs, boolean cleaned) {
        if (!TERMINAL.contains(status)) throw error("INVALID_RUN_STATUS");
        String outputsJson = InspectionSecretBoundary.publicResult(bounded(outputs, 65_536));
        return transactions.execute(transaction -> {
            var active = sql.query("select * from hzb_inspection_workflow_run where id=? and status in ('QUEUED','RUNNING') for update",
                    this::runRow, id);
            if (active.isEmpty()) return null;
            boolean cancelled = active.getFirst().cancelRequested();
            String finalStatus = cancelled ? "CANCELLED" : status;
            String finalError = cancelled ? "CANCELLED" : safe(errorCode, 80);
            String finalOutputs = cancelled ? "{}" : outputsJson;
            if (sql.update("update hzb_inspection_workflow_run set status=?,error_code=?,outputs_json=?,process_cleaned=?,"
                            + "finished_at=?,active_workflow=null where id=? and status in ('QUEUED','RUNNING')",
                    finalStatus, finalError, finalOutputs, cleaned, System.currentTimeMillis(), id) != 1) {
                throw error("WORKFLOW_RUN_TRANSITION_CONFLICT");
            }
            return run(id);
        });
    }

    boolean hasRunTable() {
        return sql.execute((ConnectionCallback<Boolean>) connection -> {
            var metadata = connection.getMetaData();
            String table = metadata.storesUpperCaseIdentifiers() ? "HZB_INSPECTION_WORKFLOW_RUN" : "hzb_inspection_workflow_run";
            try (var tables = metadata.getTables(connection.getCatalog(), connection.getSchema(), table, null)) {
                while (tables.next()) {
                    if (table.equalsIgnoreCase(tables.getString("TABLE_NAME"))) {
                        return true;
                    }
                }
                return false;
            }
        });
    }

    /**
     * Called once by the sole Manager execution owner before accepting submissions, never to replay side effects.
     * A queued run never reached the graph driver and is safe to close. A running process may survive the Manager,
     * so its cleanup remains unknown and its active-workflow guard remains held.
     */
    public int recoverInterrupted() {
        return transactions.execute(transaction -> {
            long now = System.currentTimeMillis();
            int queued = sql.update("update hzb_inspection_workflow_run set status='FAILED',"
                            + "error_code='MANAGER_RESTARTED_BEFORE_DISPATCH',outputs_json='{}',process_cleaned=true,"
                            + "finished_at=?,active_workflow=null where status='QUEUED'",
                    now);
            int running = sql.update("update hzb_inspection_workflow_run set status='UNKNOWN',"
                            + "error_code='MANAGER_RESTARTED',outputs_json='{}',process_cleaned=false,finished_at=? where status='RUNNING'",
                    now);
            return queued + running;
        });
    }

    public Run run(String id) {
        return sql.query("select * from hzb_inspection_workflow_run where id=?", this::runRow, id).stream()
                .findFirst().orElseThrow(() -> error("WORKFLOW_RUN_NOT_FOUND"));
    }

    public List<Run> runs(String workflowId) {
        draft(workflowId);
        return sql.query("select * from hzb_inspection_workflow_run where workflow_id=? order by created_at desc limit 100", this::runRow, workflowId);
    }

    public void event(String runId, JsonObject frame) {
        long sequence = frame.get("seq").getAsLong();
        if (sequence < 1 || sequence > 20_000) throw error("WORKFLOW_EVENT_LIMIT");
        String container = string(frame, "containerId");
        // The pinned Graphon engine identifies the root frame with an empty string.
        if (container != null && container.isEmpty()) container = "root";
        // Persist identifiers and state only, never SDK payloads, prompts, credentials or unfiltered exceptions.
        sql.update("insert into hzb_inspection_workflow_event (run_id,sequence_number,event_type,node_id,node_run_id,container_id,created_at) values (?,?,?,?,?,?,?)",
                runId, sequence, safe(string(frame, "event"), 80), safe(string(frame, "nodeId"), 128),
                safe(string(frame, "nodeRunId"), 128), safe(container, 128), System.currentTimeMillis());
    }

    public List<Event> events(String runId) {
        run(runId);
        return sql.query("select * from hzb_inspection_workflow_event where run_id=? order by sequence_number", (row, index) ->
                new Event(row.getLong("sequence_number"), row.getString("event_type"), row.getString("node_id"),
                        row.getString("node_run_id"), row.getString("container_id"), row.getLong("created_at")), runId);
    }

    private Draft draftRow(ResultSet row, int index) throws SQLException {
        return new Draft(row.getString("id"), row.getString("name"), row.getInt("draft_version"), row.getInt("published_version"), row.getString("definition_json"));
    }

    private Run runRow(ResultSet row, int index) throws SQLException {
        return new Run(row.getString("id"), row.getString("workflow_id"), row.getString("workflow_ref"), row.getString("status"),
                row.getString("snapshot_json"), row.getString("inputs_json"), row.getInt("timeout_ms"), InspectionSecretBoundary.publicResult(row.getString("outputs_json")),
                row.getString("error_code"), row.getBoolean("process_cleaned"), row.getBoolean("cancel_requested"), row.getLong("created_at"),
                (Long) row.getObject("started_at"), (Long) row.getObject("finished_at"));
    }

    public static JsonObject object(String json) {
        try {
            return GraphonProcessDriver.parseFrame(json);
        } catch (IOException | RuntimeException invalid) {
            throw error("INVALID_WORKFLOW_JSON");
        }
    }

    static String string(JsonObject object, String key) {
        return object.has(key) && !object.get(key).isJsonNull() ? object.get(key).getAsString() : null;
    }

    private static String bounded(JsonObject value, int maximum) {
        if (value == null) return "{}";
        String json = GSON.toJson(value);
        if (json.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > maximum) throw error("WORKFLOW_DOCUMENT_TOO_LARGE");
        return json;
    }

    private static String safe(String value, int maximum) {
        if (value != null && (value.length() > maximum || !value.matches("[A-Za-z0-9_:@.\\-]+"))) throw error("INVALID_RUNTIME_IDENTIFIER");
        return value;
    }

    static WorkflowException error(String code) { return new WorkflowException(code); }

    /** Editable document with optimistic versioning. */
    public record Draft(String id, String name, int draftVersion, int publishedVersion, String definitionJson) { }

    /** Immutable transitive workflow and model-revision closure. */
    public record Published(String reference, String workflowId, int version, String name, String snapshotJson, long createdAt) { }

    /** Durable run state; configuration references contain no resolved credentials. */
    public record Run(String id, String workflowId, String workflowRef, String status, String snapshotJson, String inputsJson,
                      int timeoutMs, String outputsJson, String errorCode, boolean processCleaned, boolean cancelRequested,
                      long createdAt, Long startedAt, Long finishedAt) { }

    /** Sanitized graph/node event with worker sequence preserved. */
    public record Event(long sequence, String type, String nodeId, String nodeRunId, String containerId, long createdAt) { }

    /** Stable public code without arbitrary engine exception details. */
    public static final class WorkflowException extends RuntimeException {
        public WorkflowException(String code) { super(code); }
    }
}
