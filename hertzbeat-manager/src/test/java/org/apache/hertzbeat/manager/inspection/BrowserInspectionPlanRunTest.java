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

import java.lang.reflect.Field;
import java.util.List;
import org.apache.hertzbeat.collector.runtime.browser.BrowserVisualResult;
import org.junit.jupiter.api.Test;

class BrowserInspectionPlanRunTest {

    @Test
    void storesFailureStageWithoutLosingImmutablePlanSnapshot() throws Exception {
        BrowserInspectionPlan plan = plan();
        BrowserInspectionPlanRun run = new BrowserInspectionPlanRun("run-1", plan, "snapshot-v1", 1000);

        run.fail(1180, "CREDENTIAL_RESOLVER_UNAVAILABLE", "PLAN_ADAPT");

        assertEquals("snapshot-v1", run.getDefinitionSnapshot());
        assertEquals("ERROR", run.getStatus());
        assertEquals("CREDENTIAL_RESOLVER_UNAVAILABLE", run.getFailureKind());
        assertEquals("PLAN_ADAPT", run.getStage());
        assertEquals(180L, run.getDurationMs());
        assertEquals("COMPLETE", run.getCleanupStatus());
    }

    @Test
    void mapsWorkerOutcomeAndOnlyPublishesManagerAvailableScreenshot() throws Exception {
        BrowserInspectionPlanRun run = new BrowserInspectionPlanRun("run-2", plan(), "snapshot-v1", 1000);
        BrowserVisualResult result = new BrowserVisualResult("run-2", false, "ASSERTION_FAILED", 750,
                true, "REAL_MIDSCENE", "ASSERT", List.of(), "COMPLETE", "COMPLETE", "COMPLETE", "rev-2",
                "artifact-2", 2, 4);

        run.complete(1750, result, "[]", false);

        assertEquals("FAILED", run.getStatus());
        assertEquals("ASSERTION_FAILED", run.getFailureKind());
        assertEquals("MISSING", run.getArtifactStatus());
        assertEquals(null, run.getScreenshotRunId());
        assertEquals("REAL_MIDSCENE", run.getExecutionMode());
        assertEquals(2, run.getModelRequestsUsed());
    }

    private static BrowserInspectionPlan plan() throws Exception {
        BrowserInspectionPlan plan = BrowserInspectionPlan.create("Plan", "https://fixture.example/", 1, 30_000,
                BrowserInspectionPlanAdapterTest.workflow(""), 1_000);
        Field id = BrowserInspectionPlan.class.getDeclaredField("id");
        id.setAccessible(true);
        id.set(plan, 9L);
        return plan;
    }
}
