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
import com.google.gson.JsonObject;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** Fixed-version, skip-missed interval triggers. Claim before dispatch; never replay an uncertain occurrence. */
@Service
public class InspectionScheduleStore {
    private static final Gson GSON = new Gson();
    private static final int MAX_INPUT_BYTES = 65_536;
    private final JdbcTemplate sql;
    private final TransactionTemplate transactions;
    private final InspectionWorkflowStore workflows;
    private org.apache.hertzbeat.manager.inspection.domain.BrowserRunAuthorization authorization;

    /** Read-only review pins the next configuration before an unattended timer is enabled. */
    public Preview preview(InspectionRecordingStore.Owner owner, String workflowId, Write write) {
        validateWrite(write);
        String reference = write.workflowRef();
        if (get(workflowId).version() != write.expectedVersion()) throw error("SCHEDULE_VERSION_CONFLICT");
        var version = workflows.executableVersion(reference);
        if (!workflowId.equals(version.workflowId())) throw error("SCHEDULE_VERSION_MISMATCH");
        workflows.schedulableVersion(reference);
        return new Preview(false, "", reference, get(workflowId).version() + 1, List.of());
    }

    @org.springframework.beans.factory.annotation.Autowired
    public void setAuthorization(org.apache.hertzbeat.manager.inspection.domain.BrowserRunAuthorization authorization) { this.authorization = authorization; }

    public InspectionScheduleStore(JdbcTemplate sql, TransactionTemplate transactions, InspectionWorkflowStore workflows) {
        this.sql = sql;
        this.transactions = transactions;
        this.workflows = workflows;
    }

    public Schedule get(String workflowId) {
        workflows.draft(workflowId);
        return sql.query("select * from hzb_inspection_schedule where workflow_id=?", (row, index) ->
                new Schedule(workflowId, row.getInt("config_version"), row.getString("workflow_ref"), row.getBoolean("enabled"),
                        row.getLong("interval_ms"), row.getString("inputs_json"), row.getInt("timeout_ms"),
                        row.getObject("next_fire_at", Long.class)), workflowId).stream().findFirst()
                .orElse(new Schedule(workflowId, 0, "", false, 60_000, "{}", 30_000, null));
    }

    public Schedule save(String workflowId, Write write, long now) {
        if (authorization != null && write != null && write.enabled()) throw org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.failure("BROWSER_TARGET_AUTHORIZATION_REQUIRED");
        validateWrite(write);
        return workflows.exclusive(() -> saveLocked(workflowId, write, now, false));
    }

    public Schedule saveOwned(InspectionRecordingStore.Owner owner, String workflowId, Write write, long now) {
        var inputs = validateWrite(write);
        return workflows.exclusive(() -> transactions.execute(status -> {
            var version = write.enabled() ? workflows.executableVersion(write.workflowRef()) : workflows.version(write.workflowRef());
            if (!workflowId.equals(version.workflowId())) throw error("SCHEDULE_VERSION_MISMATCH");
            if (write.enabled()) workflows.schedulableVersion(write.workflowRef());
            var manifest = write.enabled() ? authorization.reviewed(owner, version, inputs, "UNATTENDED") : null;
            var result = saveLocked(workflowId, write, now, true);
            if (manifest != null) authorization.bindSchedule(workflowId, manifest);
            return result;
        }));
    }

    private Schedule saveLocked(String workflowId, Write write, long now, boolean reviewed) {
        // Pausing remains possible even when an old frozen configuration is no longer executable.
        var version = write.enabled() ? reviewed ? workflows.executableVersion(write.workflowRef())
                : workflows.schedulableVersion(write.workflowRef()) : workflows.version(write.workflowRef());
        if (!workflowId.equals(version.workflowId())) throw error("SCHEDULE_VERSION_MISMATCH");
        return transactions.execute(status -> {
            Schedule previous = get(workflowId);
            if (previous.version() != write.expectedVersion()) throw error("SCHEDULE_VERSION_CONFLICT");
            Long next = write.enabled() ? Math.addExact(now, write.intervalMs()) : null;
            if (previous.version() == 0) {
                try {
                    sql.update("insert into hzb_inspection_schedule (workflow_id,config_version,workflow_ref,enabled,interval_ms,inputs_json,timeout_ms,next_fire_at)"
                        + " values (?,1,?,?,?,?,?,?)", workflowId, write.workflowRef(), write.enabled(), write.intervalMs(),
                        write.inputsJson(), write.timeoutMs(), next);
                } catch (org.springframework.dao.DuplicateKeyException conflict) {
                    throw error("SCHEDULE_VERSION_CONFLICT");
                }
            } else if (sql.update("update hzb_inspection_schedule set config_version=config_version+1,workflow_ref=?,enabled=?,interval_ms=?,inputs_json=?,timeout_ms=?,next_fire_at=?"
                    + " where workflow_id=? and config_version=?", write.workflowRef(), write.enabled(), write.intervalMs(),
                    write.inputsJson(), write.timeoutMs(), next, workflowId, write.expectedVersion()) != 1) {
                throw error("SCHEDULE_VERSION_CONFLICT");
            }
            return get(workflowId);
        });
    }

    private static JsonObject validateWrite(Write write) {
        if (write == null || write.expectedVersion() < 0 || write.workflowRef() == null
                || write.intervalMs() < 60_000 || write.intervalMs() > 2_592_000_000L
                || write.timeoutMs() < 1000 || write.timeoutMs() > 3_600_000
                || write.inputsJson() == null || write.inputsJson().length() > MAX_INPUT_BYTES) throw error("INVALID_SCHEDULE");
        var inputs = InspectionWorkflowStore.object(write.inputsJson());
        InspectionSecretBoundary.validatePublic(inputs);
        if (write.enabled() && GSON.toJson(inputs).getBytes(StandardCharsets.UTF_8).length > MAX_INPUT_BYTES) throw error("INVALID_SCHEDULE");
        return inputs;
    }

    public List<Dispatch> claimDue(long now) {
        return workflows.exclusive(() -> claimDueLocked(now));
    }

    private List<Dispatch> claimDueLocked(long now) {
        return transactions.execute(status -> {
            var result = new ArrayList<Dispatch>();
            var due = sql.queryForList("select workflow_id from hzb_inspection_schedule where enabled=true and next_fire_at<=? order by next_fire_at limit 100", String.class, now);
            for (String id : due) {
                Schedule schedule = get(id);
                if (!schedule.enabled() || schedule.nextFireAt() == null || schedule.nextFireAt() > now) continue;
                if (sql.update("update hzb_inspection_schedule set next_fire_at=? where workflow_id=? and config_version=? and enabled=true and next_fire_at=?",
                        Math.addExact(now, schedule.intervalMs()), id, schedule.version(), schedule.nextFireAt()) != 1) continue;
                String occurrence = UUID.randomUUID().toString();
                sql.update("insert into hzb_inspection_schedule_occurrence (id,workflow_id,workflow_ref,scheduled_at,status) values (?,?,?,?,'DISPATCHING')",
                        occurrence, id, schedule.workflowRef(), schedule.nextFireAt());
                result.add(new Dispatch(occurrence, schedule.workflowRef(), schedule.inputsJson(), schedule.timeoutMs(), schedule.version(), null));
            }
            return List.copyOf(result);
        });
    }

    /** Locks the current plan while admitting exactly its claimed, frozen occurrence. */
    public <T> T withCurrentDispatch(Dispatch dispatch, java.util.function.Supplier<T> operation) {
        return workflows.exclusive(() -> transactions.execute(status -> {
            String workflowId = dispatch.workflowRef().split("@", 2)[0];
            sql.queryForList("select workflow_id from hzb_inspection_schedule where workflow_id=? for update", workflowId);
            var current = get(workflowId);
            Integer occurrence = sql.queryForObject("select count(*) from hzb_inspection_schedule_occurrence where id=? and workflow_id=? and workflow_ref=? and status='DISPATCHING'",
                    Integer.class, dispatch.id(), workflowId, dispatch.workflowRef());
            if (!current.enabled() || current.version() != dispatch.configVersion() || !current.workflowRef().equals(dispatch.workflowRef())
                    || !current.inputsJson().equals(dispatch.inputsJson()) || current.timeoutMs() != dispatch.timeoutMs()
                    || occurrence == null || occurrence != 1) throw error("SCHEDULE_DISPATCH_REVOKED");
            return operation.get();
        }));
    }

    /** Called inside dispatch admission so a committed occurrence can never enqueue a second run. */
    void admitted(Dispatch dispatch, InspectionWorkflowStore.Run run) {
        if (!run.workflowRef().equals(dispatch.workflowRef())
                || sql.update("update hzb_inspection_schedule_occurrence set status='SUBMITTED',run_id=? where id=? and workflow_ref=? and status='DISPATCHING'",
                run.id(), dispatch.id(), dispatch.workflowRef()) != 1) throw error("SCHEDULE_DISPATCH_REVOKED");
    }

    public void complete(String id, String status, String runId, String errorCode) {
        if (!List.of("SUBMITTED", "SKIPPED_ACTIVE", "FAILED", "UNKNOWN").contains(status)) throw error("INVALID_SCHEDULE_STATUS");
        sql.update("update hzb_inspection_schedule_occurrence set status=?,run_id=?,error_code=? where id=? and status='DISPATCHING'",
                status, runId, errorCode, id);
    }

    public int recoverDispatches() {
        return sql.update("update hzb_inspection_schedule_occurrence set status='UNKNOWN',error_code='MANAGER_RESTARTED' where status='DISPATCHING'");
    }

    public List<Occurrence> occurrences(String workflowId) {
        workflows.draft(workflowId);
        return sql.query("select * from hzb_inspection_schedule_occurrence where workflow_id=? order by scheduled_at desc limit 100", (row, index) ->
                new Occurrence(row.getString("id"), row.getString("workflow_ref"), row.getLong("scheduled_at"),
                        row.getString("status"), row.getString("run_id"), row.getString("error_code")), workflowId);
    }

    /** Operator changes take effect after one full interval; publishing a newer workflow does not rebind a timer. */
    public record Write(int expectedVersion, String workflowRef, boolean enabled, long intervalMs, String inputsJson, int timeoutMs,
                        Boolean chatgptAuthorizationConfirmed, String chatgptAuthorizationFingerprint) {
        public Write(int expectedVersion, String workflowRef, boolean enabled, long intervalMs, String inputsJson, int timeoutMs) {
            this(expectedVersion, workflowRef, enabled, intervalMs, inputsJson, timeoutMs, false, null);
        }
    }

    /** Persisted operator configuration, independent of graph publication. */
    public record Schedule(String workflowId, int version, String workflowRef, boolean enabled, long intervalMs,
                           String inputsJson, int timeoutMs, Long nextFireAt) { }

    /** Claimed occurrence awaiting exactly one dispatch attempt. */
    public record Dispatch(String id, String workflowRef, String inputsJson, int timeoutMs, int configVersion, String chatgptGrantJson) { }

    /** Safe schedule review. Generic configured profiles require no extra connection confirmation. */
    public record Preview(boolean required, String fingerprint, String workflowRef, int configVersion,
                          List<org.apache.hertzbeat.manager.model.ModelProfileRevision.View> profiles) { }

    /** Durable timer receipt; UNKNOWN occurrences are never replayed. */
    public record Occurrence(String id, String workflowRef, long scheduledAt, String status, String runId, String errorCode) { }
}
