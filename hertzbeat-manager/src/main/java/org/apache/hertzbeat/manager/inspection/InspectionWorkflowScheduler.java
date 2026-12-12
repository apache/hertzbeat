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

import java.io.IOException;
import org.apache.hertzbeat.common.runtime.BusinessRuntimeGate;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Single-Manager trigger owner; graph/node scheduling remains exclusively in Graphon. */
@Component
public class InspectionWorkflowScheduler {
    private final InspectionScheduleStore schedules;
    private final ObjectProvider<InspectionGraphExecutionService> executor;
    private final InspectionActionStore actions;
    private final boolean maintenanceActive;
    private final boolean enabled;

    public InspectionWorkflowScheduler(InspectionScheduleStore schedules, ObjectProvider<InspectionGraphExecutionService> executor,
                                       @Value("${hertzbeat.inspection.schedule.enabled:false}") boolean enabled,
                                       InspectionWorkflowStore workflows, InspectionActionStore actions, BusinessRuntimeGate runtime,
                                       @Value("${spring.flyway.enabled:true}") boolean migrationsEnabled) {
        this.schedules = schedules;
        this.executor = executor;
        this.actions = actions;
        this.maintenanceActive = runtime.isOpen() && (migrationsEnabled || workflows.hasRunTable());
        this.enabled = maintenanceActive && enabled;
        if (maintenanceActive) {
            workflows.recoverInterrupted();
            actions.recoverInterrupted();
            schedules.recoverDispatches();
        }
    }

    @Scheduled(fixedDelayString = "${hertzbeat.inspection.artifact.cleanup-ms:3600000}")
    public void cleanupExpired() throws IOException {
        if (maintenanceActive) {
            actions.cleanupExpired();
        }
    }

    public boolean enabled() { return enabled && executor.getIfAvailable() != null; }

    @Scheduled(fixedDelayString = "${hertzbeat.inspection.schedule.poll-ms:1000}")
    public synchronized void tick() {
        if (!enabled()) return;
        for (var dispatch : schedules.claimDue(System.currentTimeMillis())) {
            try {
                var run = executor.getObject().submitScheduled(dispatch);
                schedules.complete(dispatch.id(), "SUBMITTED", run.id(), null);
            } catch (InspectionWorkflowStore.WorkflowException unavailable) {
                String code = unavailable.getMessage();
                schedules.complete(dispatch.id(), "WORKFLOW_RUN_ACTIVE".equals(code) ? "SKIPPED_ACTIVE" : "FAILED", null, code);
            } catch (org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.PolicyException denied) {
                schedules.complete(dispatch.id(), "FAILED", null, denied.getMessage());
            } catch (org.apache.hertzbeat.manager.model.ModelProfileService.ProfileException denied) {
                schedules.complete(dispatch.id(), "FAILED", null, denied.code());
            } catch (RuntimeException failed) {
                // A host failure may occur after enqueue. Keep UNKNOWN rather than retrying the dispatch.
                schedules.complete(dispatch.id(), "UNKNOWN", null, "DISPATCH_OUTCOME_UNKNOWN");
            }
        }
    }
}
