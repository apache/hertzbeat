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

package org.apache.hertzbeat.collector.runtime.browser;

import java.util.List;

/** Bounded result returned by the external browser worker. */
public record BrowserVisualResult(
        String runId,
        boolean passed,
        String failureKind,
        long durationMs,
        boolean screenshotAvailable,
        String executionMode,
        String stage,
        List<BrowserStepResult> steps,
        String reportStatus,
        String artifactStatus,
        String cleanupStatus,
        String configRevision,
        String screenshotRunId,
        Integer modelRequestsUsed,
        Integer modelRequestBudget,
        String locatorCacheStatus) {

    public BrowserVisualResult(String runId, boolean passed, String failureKind, long durationMs,
            boolean screenshotAvailable, String executionMode, String stage, List<BrowserStepResult> steps,
            String reportStatus, String artifactStatus, String cleanupStatus, String configRevision,
            String screenshotRunId, Integer modelRequestsUsed, Integer modelRequestBudget) {
        this(runId, passed, failureKind, durationMs, screenshotAvailable, executionMode, stage, steps,
                reportStatus, artifactStatus, cleanupStatus, configRevision, screenshotRunId,
                modelRequestsUsed, modelRequestBudget, "OFF");
    }

    public BrowserVisualResult(String runId, boolean passed, String failureKind, long durationMs,
                               boolean screenshotAvailable, String executionMode) {
        this(runId, passed, failureKind, durationMs, screenshotAvailable, executionMode, "UNKNOWN", List.of(),
                "NOT_STARTED", screenshotAvailable ? "COMPLETE" : "MISSING", "UNKNOWN", "legacy", null, null, null);
    }

    public static BrowserVisualResult runtimeFailure(String runId) {
        return new BrowserVisualResult(runId, false, "RUNTIME_UNAVAILABLE", 0, false, "UNAVAILABLE");
    }

    public static BrowserVisualResult runtimeFailure(String runId, String failureKind) {
        return new BrowserVisualResult(runId, false, failureKind, 0, false, "UNAVAILABLE");
    }
}
