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

import com.google.gson.Gson;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** Administrative lifecycle operations for the sole Manager execution owner. No model or browser calls. */
@Service
public class InspectionDeletionService {
    private final JdbcTemplate sql;
    private final TransactionTemplate transactions;
    private final InspectionWorkflowStore workflows;
    private final InspectionRetiredAttempts retired;
    private final InspectionDeletionJournal journal;
    private final ObjectProvider<InspectionGraphExecutionService> execution;

    public InspectionDeletionService(JdbcTemplate sql, TransactionTemplate transactions, InspectionWorkflowStore workflows,
            InspectionRetiredAttempts retired, InspectionDeletionJournal journal, ObjectProvider<InspectionGraphExecutionService> execution) {
        this.sql = sql;
        this.transactions = transactions;
        this.workflows = workflows;
        this.retired = retired;
        this.journal = journal;
        this.execution = execution;
    }

    public Preview preview(String id) {
        return retired.exclusive(() -> previewLocked(id));
    }

    private Preview previewLocked(String id) {
        var draft = workflows.draft(id);
        var runs = runIds(id);
        var versions = sql.queryForList("select reference from hzb_inspection_workflow_version where workflow_id=? order by reference", String.class, id);
        var checkpoints = checkpointIds(id);
        boolean enabled = count("select count(*) from hzb_inspection_schedule where workflow_id=? and enabled=true", id) > 0;
        var schedule = sql.queryForList("select config_version,workflow_ref,enabled from hzb_inspection_schedule where workflow_id=?", id);
        var revisions = sql.queryForList("select id,revision from hzb_inspection_editor_checkpoint where workflow_id=? order by id", id);
        if (runs.size() + checkpoints.size() > 5000) throw error("INSPECTION_DELETE_BATCH_LIMIT");
        String token = digest(new Gson().toJson(List.of(draft, runs, versions, revisions, schedule)));
        return new Preview(id, draft.name(), runs.size(), versions.size(), checkpoints.size(), enabled, token);
    }

    public List<Version> versions(String id) {
        workflows.draft(id);
        return sql.query("select reference,revision_number,name,created_at from hzb_inspection_workflow_version"
                        + " where workflow_id=? and revision_number>0 order by revision_number desc", (r, index) ->
                new Version(r.getString(1), r.getInt(2), r.getString(3), r.getLong(4), retired.versionRetired(r.getString(1))), id);
    }

    public History history(String id, int page) {
        if (page < 1 || page > 100000) throw error("INVALID_HISTORY_PAGE");
        workflows.draft(id);
        var items = sql.query("select id,status,process_cleaned,created_at from hzb_inspection_workflow_run"
                + " where workflow_id=? order by created_at desc,id desc limit 20 offset ?",
                (row, index) -> new HistoryRun(row.getString(1), row.getString(2), row.getBoolean(3), row.getLong(4)), id, (page - 1) * 20);
        return new History(items, count("select count(*) from hzb_inspection_workflow_run where workflow_id=?", id));
    }

    public void retireVersion(String reference) {
        retired.exclusive(() -> {
            workflows.version(reference);
            requireNoReferences(List.of(reference), null);
            retired.retireVersion(reference);
            return null;
        });
    }

    public InspectionDeletionJournal.Job deleteWorkflow(String requestId, String id, String token, boolean stopSchedule) {
        return retired.exclusive(() -> {
            var existing = journal.find(requestId);
            if (existing != null) {
                if (!"WORKFLOW".equals(existing.kind()) || !id.equals(existing.workflowId()) || !token.equals(existing.previewToken())
                        || stopSchedule != existing.stopSchedule()) throw error("INSPECTION_DELETE_REQUEST_CONFLICT");
                return apply(existing);
            }
            var preview = previewLocked(id);
            if (!preview.token().equals(token)) throw error("WORKFLOW_DELETE_CONFLICT");
            var job = new InspectionDeletionJournal.Job(requestId, "WORKFLOW", id, token, stopSchedule, runIds(id), checkpointIds(id), "PREPARED");
            validate(job);
            return apply(journal.save(job));
        });
    }

    public InspectionDeletionJournal.Job deleteRuns(String requestId, List<String> ids) {
        return retired.exclusive(() -> {
            if (ids == null || ids.isEmpty() || ids.size() > 100 || ids.stream().distinct().count() != ids.size()) throw error("INVALID_DELETE_REQUEST");
            ids.forEach(InspectionDeletionJournal::uuid);
            var ordered = ids.stream().sorted().toList();
            var existing = journal.find(requestId);
            if (existing != null) {
                if (!"RUNS".equals(existing.kind()) || !ordered.equals(existing.runIds())) throw error("INSPECTION_DELETE_REQUEST_CONFLICT");
                return apply(existing);
            }
            ordered.forEach(workflows::run);
            var job = new InspectionDeletionJournal.Job(requestId, "RUNS", null, null, false, ordered, List.of(), "PREPARED");
            validate(job);
            return apply(journal.save(job));
        });
    }

    public List<InspectionDeletionJournal.Job> pending() { return retired.exclusive(journal::pending); }

    public InspectionDeletionJournal.Job retry(String id) {
        return retired.exclusive(() -> {
            var job = journal.find(id);
            if (job == null) throw error("INSPECTION_DELETE_NOT_FOUND");
            return apply(job);
        });
    }

    private InspectionDeletionJournal.Job apply(InspectionDeletionJournal.Job job) {
        if ("DONE".equals(job.state())) return job;
        if ("PREPARED".equals(job.state())) {
            var prepared = job;
            transactions.executeWithoutResult(status -> {
                validate(prepared);
                for (String id : prepared.runIds()) retire(id);
                for (String id : prepared.checkpointIds()) retire(id);
                for (String id : prepared.runIds()) {
                    sql.update("update hzb_inspection_schedule_occurrence set run_id=null where run_id=?", id);
                    sql.update("delete from hzb_inspection_workflow_event where run_id=?", id);
                    sql.update("delete from hzb_inspection_action where run_id=?", id);
                    sql.update("delete from hzb_inspection_workflow_run where id=?", id);
                    sql.update("delete from hzb_inspection_editor_checkpoint where id=?", id);
                }
                if ("WORKFLOW".equals(prepared.kind())) deleteWorkflowRows(prepared);
            });
            job = journal.save(job.state("FILES_PENDING"));
        }
        try { journal.deleteArtifacts(job.runIds()); }
        catch (java.io.IOException failed) { return job; }
        return journal.save(job.state("DONE"));
    }

    private void deleteWorkflowRows(InspectionDeletionJournal.Job job) {
        String id = job.workflowId();
        sql.update("delete from hzb_inspection_schedule_occurrence where workflow_id=?", id);
        sql.update("delete from hzb_inspection_schedule where workflow_id=?", id);
        for (String checkpoint : job.checkpointIds()) sql.update("delete from hzb_inspection_editor_checkpoint where id=?", checkpoint);
        sql.update("delete from hzb_inspection_workflow_version where workflow_id=?", id);
        sql.update("delete from hzb_inspection_workflow where id=?", id);
    }

    private void validate(InspectionDeletionJournal.Job job) {
        for (String id : job.runIds()) {
            if (count("select count(*) from hzb_inspection_workflow_run where id=?", id) == 0) continue;
            var run = workflows.run(id);
            var executor = execution.getIfAvailable();
            if (!Set.of("SUCCEEDED", "FAILED", "CANCELLED", "TIMED_OUT", "UNKNOWN").contains(run.status())
                    || !run.processCleaned() || executor != null && executor.isExecuting(id)) throw error("WORKFLOW_RUN_ACTIVE");
        }
        if (!"WORKFLOW".equals(job.kind()) || count("select count(*) from hzb_inspection_workflow where id=?", job.workflowId()) == 0) return;
        var preview = previewLocked(job.workflowId());
        if (!preview.token().equals(job.previewToken())) throw error("WORKFLOW_DELETE_CONFLICT");
        if (preview.scheduleEnabled() && !job.stopSchedule()) throw error("WORKFLOW_SCHEDULE_CONFLICT");
        if (count("select count(*) from hzb_inspection_schedule_occurrence where workflow_id=? and status='DISPATCHING'", job.workflowId()) > 0) throw error("WORKFLOW_RUN_ACTIVE");
        var refs = sql.queryForList("select reference from hzb_inspection_workflow_version where workflow_id=?", String.class, job.workflowId());
        requireNoReferences(refs, job.workflowId());
    }

    private void requireNoReferences(List<String> references, String deletingOwner) {
        for (String reference : references) {
            if (count("select count(*) from hzb_inspection_schedule where workflow_ref=?" + (deletingOwner == null ? "" : " and workflow_id<>?"),
                    deletingOwner == null ? new Object[]{reference} : new Object[]{reference, deletingOwner}) > 0) throw error("WORKFLOW_SCHEDULE_CONFLICT");
        }
        for (var row : sql.queryForList("select id,definition_json from hzb_inspection_workflow where draft_version>0")) {
            if (!row.get("id").equals(deletingOwner)
                    && references(InspectionWorkflowStore.object((String) row.get("definition_json")), references)) {
                throw error("WORKFLOW_DEPENDENCY_CONFLICT");
            }
        }
        for (var row : sql.queryForList("select workflow_id,reference,snapshot_json from hzb_inspection_workflow_version where revision_number>0")) {
            if (row.get("workflow_id").equals(deletingOwner)) continue;
            var definitions = InspectionWorkflowStore.object((String) row.get("snapshot_json")).getAsJsonObject("definitions");
            for (String reference : references) {
                if (!reference.equals(row.get("reference")) && definitions.has(reference)) throw error("WORKFLOW_DEPENDENCY_CONFLICT");
            }
        }
    }

    private boolean references(com.google.gson.JsonElement value, List<String> references) {
        if (value.isJsonObject()) {
            for (var field : value.getAsJsonObject().entrySet()) {
                if ("workflowRef".equals(field.getKey()) && field.getValue().isJsonPrimitive()
                        && references.contains(field.getValue().getAsString())) return true;
                if (references(field.getValue(), references)) return true;
            }
        } else if (value.isJsonArray()) {
            for (var child : value.getAsJsonArray()) if (references(child, references)) return true;
        }
        return false;
    }

    private void retire(String id) {
        try { retired.retire(id); }
        catch (java.io.IOException unavailable) { throw error("INSPECTION_DELETE_STORAGE_UNAVAILABLE"); }
    }

    private List<String> runIds(String id) {
        return sql.queryForList("select id from hzb_inspection_workflow_run where workflow_id=? order by id", String.class, id);
    }

    private List<String> checkpointIds(String id) {
        return sql.queryForList("select id from hzb_inspection_editor_checkpoint where workflow_id=? order by id", String.class, id);
    }

    private long count(String query, Object... values) { return sql.queryForObject(query, Long.class, values); }

    private static String digest(String value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); }
        catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    /** Paginated execution metadata without snapshots or resolved secrets. */
    public record History(List<HistoryRun> items, long total) { }

    /** Execution metadata used for history maintenance. */
    public record HistoryRun(String id, String status, boolean processCleaned, long createdAt) { }

    /** Counts and optimistic confirmation token for a workflow deletion. */
    public record Preview(String id, String name, int runs, int versions, int checkpoints, boolean scheduleEnabled, String token) { }

    /** Published revision metadata, including its execution eligibility. */
    public record Version(String reference, int version, String name, long createdAt, boolean retired) { }
}
