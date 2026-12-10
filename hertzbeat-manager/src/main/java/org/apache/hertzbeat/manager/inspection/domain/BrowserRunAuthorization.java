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

package org.apache.hertzbeat.manager.inspection.domain;

import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.failure;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import java.util.List;
import java.util.Set;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Captures authenticated authority before queue handoff; executable graph data can never manufacture a root admission. */
@Service
public final class BrowserRunAuthorization {
    private static final Gson JSON = new Gson();
    private final JdbcTemplate sql;
    private final BrowserFlowAuthorization reviews;

    public BrowserRunAuthorization(JdbcTemplate sql, BrowserFlowAuthorization reviews) {
        this.sql = sql;
        this.reviews = reviews;
    }

    /** Internal journal data, not part of the public Run DTO or graph snapshot. */
    @com.fasterxml.jackson.annotation.JsonIgnoreType
    public record Manifest(Owner owner, String rootFlowId, String source, String executionMode, boolean persistable,
                           String realmFingerprint, List<BrowserFlowAuthorization.Root> roots, List<BrowserTargetPolicyStore.Requirement> requirements) {
        public Manifest(Owner owner, String rootFlowId, String source, String executionMode, boolean persistable,
                String realmFingerprint, List<BrowserFlowAuthorization.Root> roots) {
            this(owner, rootFlowId, source, executionMode, persistable, realmFingerprint, roots, List.of());
        }

        public Manifest {
            if (owner == null || !Set.of("EXPLICIT_USER_START", "REVIEWED_FLOW").contains(source)
                    || !Set.of("INTERACTIVE", "UNATTENDED").contains(executionMode) || roots == null || roots.size() > 64
                    || "REVIEWED_FLOW".equals(source) && (realmFingerprint == null || !realmFingerprint.matches("[a-f0-9]{64}"))) {
                throw failure("BROWSER_TARGET_BINDING_INVALID");
            }
            roots = List.copyOf(roots);
            requirements = List.copyOf(requirements);
            if (requirements.size() > 128) throw failure("BROWSER_TARGET_LIMIT");
        }

        @Override public String toString() { return "BrowserRunAuthorization[redacted]"; }
    }

    public Manifest explicit(Owner owner, String flow, int version, JsonObject definition, JsonObject inputs, String startReviewId) {
        var roots = reviews.requireExplicitStart(owner, flow, version, definition, inputs, startReviewId);
        return new Manifest(owner, flow, "EXPLICIT_USER_START", "INTERACTIVE", flow != null, null, roots);
    }

    public Manifest reviewed(Owner owner, InspectionWorkflowStore.Published version, JsonObject inputs, String mode) {
        var snapshot = InspectionWorkflowStore.object(version.snapshotJson());
        var definition = snapshot.getAsJsonObject("definitions").getAsJsonObject(version.reference());
        var requirements = reviews.reviewedRequirements(owner, version, inputs);
        var roots = reviews.roots(version.workflowId(), definition, inputs);
        String realm = roots.isEmpty() ? null : reviews.reviewedSubject(owner, version.workflowId()).realmFingerprint();
        return new Manifest(owner, version.workflowId(), roots.isEmpty() ? "EXPLICIT_USER_START" : "REVIEWED_FLOW", mode, true, realm, roots, requirements);
    }

    public void bind(String runId, String actualFlow, Manifest manifest) {
        var bound = new Manifest(manifest.owner(), actualFlow, manifest.source(), manifest.executionMode(), manifest.persistable(),
                manifest.realmFingerprint(), manifest.roots(), manifest.requirements());
        String encoded = JSON.toJson(bound);
        if (encoded.length() > 524_288 || sql.update("update hzb_inspection_workflow_run set authorization_owner_principal=?,authorization_workspace_id=?,"
                + "execution_mode=?,authorization_manifest_json=? where id=? and authorization_owner_principal is null",
                bound.owner().principal(), bound.owner().workspace(), bound.executionMode(), encoded, runId) != 1) throw failure("BROWSER_TARGET_BINDING_INVALID");
    }

    public Manifest manifest(String runId) {
        return sql.query("select authorization_owner_principal,authorization_workspace_id,authorization_manifest_json from hzb_inspection_workflow_run where id=?",
                (row, index) -> decode(row.getString(1), row.getString(2), row.getString(3)), runId).stream().findFirst()
                .orElseThrow(() -> failure("BROWSER_TARGET_FORBIDDEN"));
    }

    public void requireOwner(Owner owner, String runId) {
        if (!manifest(runId).owner().equals(owner)) throw failure("BROWSER_TARGET_FORBIDDEN");
    }

    public BrowserTargetScopeService.Admission admission(String runId, String actualFlow, String workflowRef, String nodeId, String url) {
        var manifest = manifest(runId);
        if (actualFlow.startsWith(BrowserDirectRecordingIdentity.PREFIX)) throw failure("BROWSER_TARGET_BINDING_INVALID");
        if (!manifest.rootFlowId().equals(actualFlow)) throw failure("BROWSER_TARGET_BINDING_INVALID");
        String target = BrowserFlowAuthorization.targetId(actualFlow, workflowRef, nodeId);
        String origin = BrowserFlowAuthorization.origin(url);
        var root = manifest.roots().stream().filter(value -> value.targetId().equals(target) && value.origin().equals(origin)).findFirst()
                .orElseThrow(() -> failure("BROWSER_TARGET_AUTHORIZATION_REQUIRED"));
        return new BrowserTargetScopeService.Admission(manifest.owner(), actualFlow, target, root.executorZone(), manifest.source(),
                manifest.executionMode(), manifest.persistable(), manifest.realmFingerprint(), manifest.requirements());
    }

    public void bindSchedule(String workflowId, Manifest manifest) {
        if (sql.update("update hzb_inspection_schedule set authorization_owner_principal=?,authorization_workspace_id=?,authorization_manifest_json=? where workflow_id=?",
                manifest.owner().principal(), manifest.owner().workspace(), JSON.toJson(manifest), workflowId) != 1) throw failure("BROWSER_TARGET_BINDING_INVALID");
    }

    public Manifest schedule(String workflowId) {
        return sql.query("select authorization_owner_principal,authorization_workspace_id,authorization_manifest_json from hzb_inspection_schedule where workflow_id=?",
                (row, index) -> decode(row.getString(1), row.getString(2), row.getString(3)), workflowId).stream().findFirst()
                .orElseThrow(() -> failure("BROWSER_TARGET_AUTHORIZATION_REQUIRED"));
    }

    private static Manifest decode(String principal, String workspace, String encoded) {
        if (principal == null || workspace == null || encoded == null || encoded.length() > 524_288) throw failure("BROWSER_TARGET_AUTHORIZATION_REQUIRED");
        try {
            // The journal is server-owned. Strict frame parsing still rejects duplicate fields and trailing content.
            var parsed = InspectionWorkflowStore.object(encoded);
            if (!parsed.keySet().equals(Set.of("owner", "rootFlowId", "source", "executionMode", "persistable", "realmFingerprint", "roots", "requirements"))
                    && !parsed.keySet().equals(Set.of("owner", "rootFlowId", "source", "executionMode", "persistable", "roots", "requirements"))) {
                throw failure("BROWSER_TARGET_BINDING_INVALID");
            }
            var value = JSON.fromJson(parsed, Manifest.class);
            if (!value.owner().equals(new Owner(principal, workspace))) throw failure("BROWSER_TARGET_BINDING_INVALID");
            return value;
        } catch (RuntimeException corrupt) { throw failure("BROWSER_TARGET_BINDING_INVALID"); }
    }
}
