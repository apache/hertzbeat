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

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import org.apache.hertzbeat.collector.runtime.browser.BrowserVisualResult;

/** Durable run result with an immutable plan-version snapshot and sanitized per-node execution states. */
@Entity
@Table(name = "browser_inspection_plan_run", indexes = {
        @Index(name = "idx_browser_inspection_plan_run_time", columnList = "plan_id,started_at")
})
public class BrowserInspectionPlanRun {

    @Id
    @Column(length = 36, nullable = false)
    private String id;

    @Column(name = "plan_id", nullable = false)
    private long planId;

    @Column(name = "plan_version", nullable = false)
    private int planVersion;

    @Column(name = "definition_snapshot", nullable = false, columnDefinition = "TEXT")
    private String definitionSnapshot;

    @Column(name = "started_at", nullable = false)
    private long startedAt;

    @Column(name = "finished_at")
    private Long finishedAt;

    @Column(length = 24, nullable = false)
    private String status;

    @Column(name = "duration_ms")
    private Long durationMs;

    @Column(name = "failure_kind", length = 48)
    private String failureKind;

    @Column(length = 32)
    private String stage;

    @Column(name = "step_results_json", columnDefinition = "TEXT")
    private String stepResultsJson;

    @Column(name = "screenshot_run_id", length = 64)
    private String screenshotRunId;

    @Column(name = "artifact_status", length = 32)
    private String artifactStatus;

    @Column(name = "report_status", length = 32)
    private String reportStatus;

    @Column(name = "cleanup_status", length = 32)
    private String cleanupStatus;

    @Column(name = "config_revision", length = 64)
    private String configRevision;

    @Column(name = "execution_mode", length = 32)
    private String executionMode;

    @Column(name = "model_requests_used")
    private Integer modelRequestsUsed;

    @Column(name = "model_request_budget")
    private Integer modelRequestBudget;

    protected BrowserInspectionPlanRun() { }

    public BrowserInspectionPlanRun(String id, BrowserInspectionPlan plan, String definitionSnapshot, long startedAt) {
        this.id = id;
        this.planId = plan.getId();
        this.planVersion = plan.getPlanVersion();
        this.definitionSnapshot = definitionSnapshot;
        this.startedAt = startedAt;
        this.status = "RUNNING";
        this.artifactStatus = "MISSING";
        this.reportStatus = "NOT_STARTED";
        this.cleanupStatus = "PENDING";
    }

    public void fail(long finishedAt, String errorCode, String stage) {
        this.finishedAt = finishedAt;
        this.durationMs = Math.max(0, finishedAt - startedAt);
        this.status = "ERROR";
        this.failureKind = errorCode;
        this.stage = stage;
        this.cleanupStatus = "COMPLETE";
        this.reportStatus = "NOT_STARTED";
    }

    public void complete(long finishedAt, BrowserVisualResult result, String stepResultsJson,
                         boolean artifactAvailable) {
        this.finishedAt = finishedAt;
        this.durationMs = result.durationMs();
        this.status = result.passed() ? "PASSED" : "FAILED";
        this.failureKind = result.failureKind();
        this.stage = result.stage();
        this.stepResultsJson = stepResultsJson;
        this.screenshotRunId = artifactAvailable ? result.screenshotRunId() : null;
        this.artifactStatus = artifactAvailable ? "COMPLETE" : "MISSING";
        this.reportStatus = result.reportStatus();
        this.cleanupStatus = result.cleanupStatus();
        this.configRevision = result.configRevision();
        this.executionMode = result.executionMode();
        this.modelRequestsUsed = result.modelRequestsUsed();
        this.modelRequestBudget = result.modelRequestBudget();
    }

    public String getId() { return id; }

    public long getPlanId() { return planId; }

    public int getPlanVersion() { return planVersion; }

    public String getDefinitionSnapshot() { return definitionSnapshot; }

    public long getStartedAt() { return startedAt; }

    public Long getFinishedAt() { return finishedAt; }

    public String getStatus() { return status; }

    public Long getDurationMs() { return durationMs; }

    public String getFailureKind() { return failureKind; }

    public String getStage() { return stage; }

    public String getStepResultsJson() { return stepResultsJson; }

    public String getScreenshotRunId() { return screenshotRunId; }

    public String getArtifactStatus() { return artifactStatus; }

    public String getReportStatus() { return reportStatus; }

    public String getCleanupStatus() { return cleanupStatus; }

    public String getConfigRevision() { return configRevision; }

    public String getExecutionMode() { return executionMode; }

    public Integer getModelRequestsUsed() { return modelRequestsUsed; }

    public Integer getModelRequestBudget() { return modelRequestBudget; }
}
