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

import com.google.gson.JsonObject;
import java.time.Duration;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.apache.hertzbeat.manager.inspection.runtime.GraphonProcessDriver;

/** Bounded root admission only. The sole Graphon driver schedules all graph and child-workflow nodes. */
public final class InspectionGraphExecutionService implements AutoCloseable {
    private final InspectionWorkflowStore store;
    private final GraphonProcessDriver driver;
    private final GraphonProcessDriver.ActionHandler actions;
    private org.apache.hertzbeat.manager.inspection.domain.BrowserRunAuthorization authorization;
    private InspectionScheduleStore schedules;

    @org.springframework.beans.factory.annotation.Autowired
    public void setSchedules(InspectionScheduleStore schedules) { this.schedules = schedules; }

    /** Timers enter only with a claimed database occurrence, never an HTTP/draft-provided grant. */
    public InspectionWorkflowStore.Run submitScheduled(InspectionScheduleStore.Dispatch dispatch) {
        if (schedules == null) throw InspectionWorkflowStore.error("SCHEDULE_DISPATCH_REVOKED");
        var run = schedules.withCurrentDispatch(dispatch, () -> {
            var version = store.executableVersion(dispatch.workflowRef());
            var inputs = InspectionWorkflowStore.object(dispatch.inputsJson());
            var manifest = authorization == null ? null : authorization.reviewed(
                    authorization.schedule(version.workflowId()).owner(), version, inputs, "UNATTENDED");
            var accepted = store.enqueueScheduled(dispatch.workflowRef(), inputs, dispatch.timeoutMs(), dispatch.chatgptGrantJson());
            if (manifest != null) authorization.bind(accepted.id(), accepted.workflowId(), manifest);
            schedules.admitted(dispatch, accepted);
            return accepted;
        });
        // Enqueue only after the plan lock/transaction commits the run and its domain manifest.
        return schedule(run);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public void setAuthorization(org.apache.hertzbeat.manager.inspection.domain.BrowserRunAuthorization authorization) {
        this.authorization = authorization;
    }

    private final ConcurrentHashMap<String, AtomicBoolean> cancellation = new ConcurrentHashMap<>();
    private final ThreadPoolExecutor queue = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(8), Thread.ofPlatform().daemon().name("inspection-graph-", 0).factory(),
            new ThreadPoolExecutor.AbortPolicy());

    public InspectionGraphExecutionService(InspectionWorkflowStore store, GraphonProcessDriver driver,
                                          GraphonProcessDriver.ActionHandler actions) {
        this.store = store;
        this.driver = driver;
        this.actions = actions;
    }

    public InspectionWorkflowStore.Run submit(String reference, JsonObject inputs, int timeoutMs) {
        if (authorization != null) throw org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.failure("BROWSER_TARGET_AUTHORIZATION_REQUIRED");
        return schedule(store.enqueue(reference, inputs, timeoutMs));
    }

    public InspectionWorkflowStore.Run submit(InspectionRecordingStore.Owner owner, String reference, JsonObject inputs, int timeoutMs, String mode) {
        if (authorization == null) throw org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.failure("BROWSER_TARGET_EGRESS_UNVERIFIED");
        return store.exclusive(() -> {
            var manifest = authorization.reviewed(owner, "UNATTENDED".equals(mode)
                    ? store.schedulableVersion(reference) : store.executableVersion(reference), inputs, mode);
            var run = store.enqueue(reference, inputs, timeoutMs);
            return bindAndSchedule(run, manifest);
        });
    }

    public InspectionWorkflowStore.Run submitDraft(InspectionRecordingStore.Owner owner, String requestId, String workflowId, String name,
            int expectedDraftVersion, JsonObject definition, JsonObject inputs, int timeoutMs, String startReviewId) {
        if (authorization == null) throw org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.failure("BROWSER_TARGET_EGRESS_UNVERIFIED");
        return store.exclusive(() -> {
            var replay = store.replayDraft(requestId, workflowId, name, expectedDraftVersion, definition, inputs, timeoutMs);
            if (replay != null) {
                authorization.requireOwner(owner, replay.id());
                return replay;
            }
            var manifest = authorization.explicit(owner, workflowId, expectedDraftVersion, definition, inputs, startReviewId);
            var admitted = store.admitDraft(requestId, workflowId, name, expectedDraftVersion, definition, inputs, timeoutMs);
            if (!admitted.created()) {
                authorization.requireOwner(owner, admitted.run().id());
                return admitted.run();
            }
            return bindAndSchedule(admitted.run(), manifest);
        });
    }

    private InspectionWorkflowStore.Run bindAndSchedule(InspectionWorkflowStore.Run run,
            org.apache.hertzbeat.manager.inspection.domain.BrowserRunAuthorization.Manifest manifest) {
        try { authorization.bind(run.id(), run.workflowId(), manifest); }
        catch (RuntimeException denied) {
            store.finish(run.id(), "FAILED", "BROWSER_TARGET_AUTHORIZATION_REQUIRED", new JsonObject(), true);
            throw denied;
        }
        return schedule(run);
    }

    public InspectionWorkflowStore.Run submitDraft(String workflowId, String name, int expectedDraftVersion,
                                                   JsonObject definition, JsonObject inputs, int timeoutMs) {
        if (authorization != null) throw org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.failure("BROWSER_TARGET_AUTHORIZATION_REQUIRED");
        return schedule(store.enqueueDraft(workflowId, name, expectedDraftVersion, definition, inputs, timeoutMs));
    }

    public InspectionWorkflowStore.Run submitDraft(String requestId, String workflowId, String name, int expectedDraftVersion,
                                                   JsonObject definition, JsonObject inputs, int timeoutMs) {
        if (authorization != null) throw org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.failure("BROWSER_TARGET_AUTHORIZATION_REQUIRED");
        var admission = store.admitDraft(requestId, workflowId, name, expectedDraftVersion, definition, inputs, timeoutMs);
        return admission.created() ? schedule(admission.run()) : admission.run();
    }

    private InspectionWorkflowStore.Run schedule(InspectionWorkflowStore.Run run) {
        AtomicBoolean cancelled = new AtomicBoolean();
        cancellation.put(run.id(), cancelled);
        try {
            queue.execute(() -> execute(run, cancelled));
        } catch (RejectedExecutionException full) {
            cancellation.remove(run.id());
            store.finish(run.id(), "FAILED", "GRAPH_QUEUE_FULL", new JsonObject(), true);
        }
        return store.run(run.id());
    }

    public void cancel(String id) {
        store.requestCancel(id);
        AtomicBoolean flag = cancellation.get(id);
        if (flag != null) flag.set(true);
    }

    public boolean isExecuting(String id) {
        return cancellation.containsKey(id);
    }

    private void execute(InspectionWorkflowStore.Run run, AtomicBoolean cancelled) {
        try {
            if (!store.scheduledExecutionAllowed(run)) {
                store.finish(run.id(), "FAILED", "MODEL_CAPABILITY_OR_REVISION_UNAVAILABLE", new JsonObject(), true);
                return;
            }
            if (cancelled.get() || !store.started(run.id())) {
                store.finish(run.id(), "CANCELLED", "CANCELLED", new JsonObject(), true);
                return;
            }
            // Queue time consumes the same root deadline; children cannot obtain a fresh timeout budget.
            long remaining = run.timeoutMs() - Math.max(0, System.currentTimeMillis() - run.createdAt());
            if (remaining < 100) {
                store.finish(run.id(), "TIMED_OUT", "TIMED_OUT", new JsonObject(), true);
                return;
            }
            var result = driver.execute(run.id(), InspectionWorkflowStore.object(run.snapshotJson()),
                    InspectionWorkflowStore.object(run.inputsJson()), Duration.ofMillis(remaining), actions,
                    event -> store.event(run.id(), event), () -> cancelled.get() || !store.scheduledExecutionAllowed(run));
            boolean browserCleaned = actions.release(run.id());
            boolean authorized = store.scheduledExecutionAllowed(run);
            String status = authorized ? result.status() : "FAILED";
            String code = authorized ? result.errorCode() : "MODEL_CAPABILITY_OR_REVISION_UNAVAILABLE";
            var terminal = store.finish(run.id(), status, code, result.outputs(), result.processCleaned() && browserCleaned);
            if (terminal == null) {
                // Shutdown or another lifecycle transition already owns the durable outcome.
                actions.settle(run.id());
                return;
            }
            actions.settle(run.id(), terminal.status());
            actions.terminal(run.id(), terminal.status(), terminal.errorCode());
        } catch (RuntimeException failed) {
            // A persistence/host failure cannot be claimed as a business failure or silently retried.
            store.finish(run.id(), "UNKNOWN", "GRAPH_HOST_FAILURE", new JsonObject(), false);
        } finally {
            try {
                actions.release(run.id());
                actions.settle(run.id());
            } finally {
                cancellation.remove(run.id());
            }
        }
    }

    @Override
    public void close() {
        cancellation.forEach((id, flag) -> flag.set(true));
        queue.shutdown();
        try {
            if (!queue.awaitTermination(5, TimeUnit.SECONDS)) queue.shutdownNow();
        } catch (InterruptedException interrupted) {
            queue.shutdownNow();
            Thread.currentThread().interrupt();
        }
        cancellation.forEach((id, flag) -> store.finish(id, "UNKNOWN", "MANAGER_STOPPING", new JsonObject(), false));
    }
}
