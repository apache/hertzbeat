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

package org.apache.hertzbeat.manager.controller;

import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.inspection.BrowserInspectionPlanExecutionService;
import org.apache.hertzbeat.manager.inspection.BrowserInspectionPlanRun;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** Manual execution, cancellation, and run-history API for independent plans. */
@RestController
@RequestMapping("/api/browser-inspections/plans/{planId}/runs")
public class BrowserInspectionPlanRunController {

    private final BrowserInspectionPlanExecutionService execution;

    public BrowserInspectionPlanRunController(BrowserInspectionPlanExecutionService execution) {
        this.execution = execution;
    }

    @GetMapping
    public Message<List<RunView>> list(@PathVariable long planId) {
        return Message.success(execution.list(planId).stream().map(RunView::from).toList());
    }

    @GetMapping("/{runId}")
    public Message<RunView> get(@PathVariable long planId, @PathVariable String runId) {
        return Message.success(RunView.from(execution.requireRun(planId, runId)));
    }

    @PostMapping
    public Message<RunView> run(@PathVariable long planId, @RequestBody RunWrite request) {
        return Message.success(RunView.from(execution.execute(planId, request.expectedPlanVersion())));
    }

    @PostMapping("/cancel")
    public Message<Boolean> cancel(@PathVariable long planId) {
        execution.cancel(planId);
        return Message.success(Boolean.TRUE);
    }

    /** Execute the exact saved revision selected by the operator. */
    public record RunWrite(int expectedPlanVersion) { }

    /** Sanitized persisted run state and per-node result snapshot. */
    public record RunView(String id, long planId, int planVersion, long startedAt, Long finishedAt, String status,
                          Long durationMs, String failureKind, String stage, String stepResultsJson,
                          String definitionSnapshot, String screenshotRunId, String artifactStatus,
                          String reportStatus, String cleanupStatus, String configRevision, String executionMode,
                          Integer modelRequestsUsed, Integer modelRequestBudget) {
        static RunView from(BrowserInspectionPlanRun run) {
            return new RunView(run.getId(), run.getPlanId(), run.getPlanVersion(), run.getStartedAt(),
                    run.getFinishedAt(), run.getStatus(), run.getDurationMs(), run.getFailureKind(), run.getStage(),
                    run.getStepResultsJson(), run.getDefinitionSnapshot(), run.getScreenshotRunId(),
                    run.getArtifactStatus(), run.getReportStatus(), run.getCleanupStatus(), run.getConfigRevision(),
                    run.getExecutionMode(), run.getModelRequestsUsed(), run.getModelRequestBudget());
        }
    }
}
