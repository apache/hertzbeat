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

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.BooleanSupplier;
import org.apache.hertzbeat.collector.dispatch.entrance.internal.CollectJobService;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.springframework.stereotype.Component;

/** Manager-facing gateway to the one in-process Collector browser runtime. */
@Component
public class BrowserInspectionRuntimeGateway {

    private final BrowserRuntimeRunner runner;
    private final BrowserRuntimeExecutor executor;
    private final CollectJobService collectJobService;
    private final Map<String, FutureTask<ProbeObservation>> probesByTransport = new HashMap<>();

    public BrowserInspectionRuntimeGateway(BrowserRuntimeRunner runner, BrowserRuntimeExecutor executor,
                                           CollectJobService collectJobService) {
        this.runner = runner;
        this.executor = executor;
        this.collectJobService = collectJobService;
    }

    public BrowserFlowProcess openFlow(String target, long deadline) {
        if (!CommonConstants.MAIN_COLLECTOR_NODE.equals(collectJobService.getCollectorIdentity())) {
            throw new IllegalArgumentException("NOT_IN_PROCESS_COLLECTOR");
        }
        return runner.openFlow(target, deadline);
    }

    public BrowserFlowProcess openFlow(String target, long deadline, BrowserDomainBootstrap bootstrap) {
        if (!CommonConstants.MAIN_COLLECTOR_NODE.equals(collectJobService.getCollectorIdentity())) {
            throw new IllegalArgumentException("NOT_IN_PROCESS_COLLECTOR");
        }
        return runner.openFlow(target, deadline, bootstrap);
    }

    public BrowserFlowProcess openRecording(String target, long deadline, BrowserDomainBootstrap bootstrap) {
        if (!CommonConstants.MAIN_COLLECTOR_NODE.equals(collectJobService.getCollectorIdentity())) {
            throw new IllegalArgumentException("NOT_IN_PROCESS_COLLECTOR");
        }
        return runner.openRecording(target, deadline, bootstrap);
    }

    public BrowserOperatorProcess openOperator(java.util.Map<String, Object> configuration) {
        if (!CommonConstants.MAIN_COLLECTOR_NODE.equals(collectJobService.getCollectorIdentity())) {
            throw new IllegalArgumentException("NOT_IN_PROCESS_COLLECTOR");
        }
        return runner.openOperator(configuration);
    }

    public BrowserOperatorProcess openOperator(java.util.Map<String, Object> configuration, BrowserDomainBootstrap bootstrap) {
        if (!CommonConstants.MAIN_COLLECTOR_NODE.equals(collectJobService.getCollectorIdentity())) throw new IllegalArgumentException("NOT_IN_PROCESS_COLLECTOR");
        return runner.openOperator(configuration, bootstrap);
    }

    /** Runs a local dependency and Chromium startup check without navigation, screenshots, or model access. */
    public GatewayProbe probe() {
        return probe(false);
    }

    /** Picker observations match the UI's 30-second freshness window. Launch still verifies each workspace. */
    public GatewayProbe recordingExecutorProbe() {
        return probe(true);
    }

    private GatewayProbe probe(boolean directRecording) {
        String collectorIdentity = collectJobService.getCollectorIdentity();
        if (!CommonConstants.MAIN_COLLECTOR_NODE.equals(collectorIdentity)) {
            return unavailable(collectorIdentity, "NOT_IN_PROCESS_COLLECTOR");
        }
        var task = currentProbe(runner.workspaceTransport(directRecording), directRecording);
        task.run();
        try {
            var result = task.get().result();
            return new GatewayProbe(collectorIdentity, result.ready(), result.reasonCode(), result.nodeVersion(),
                    result.playwrightLoaded(), result.midsceneLoaded(), result.chromiumStarted(), result.durationMs(),
                    result.adapter());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return unavailable(collectorIdentity, "PROBE_INTERRUPTED");
        } catch (ExecutionException failed) {
            if (failed.getCause() instanceof Error error) throw error;
            return unavailable(collectorIdentity, "RUNTIME_START_FAILED");
        }
    }

    private record ProbeObservation(BrowserRuntimeRunner.RuntimeProbe result, long completedNanos) {
        boolean recentlyReady() {
            return result.ready() && System.nanoTime() - completedNanos < TimeUnit.SECONDS.toNanos(30);
        }
    }

    /** An explicit diagnostic always starts a new probe or joins the one already running. */
    private synchronized FutureTask<ProbeObservation> currentProbe(String transport, boolean allowRecentObservation) {
        var activeProbe = probesByTransport.get(transport);
        if (activeProbe != null) {
            if (!activeProbe.isDone()) return activeProbe;
            if (allowRecentObservation && activeProbe.state() == Future.State.SUCCESS && activeProbe.resultNow().recentlyReady()) return activeProbe;
        }
        activeProbe = new FutureTask<>(() -> new ProbeObservation(runner.probe(transport), System.nanoTime()));
        probesByTransport.put(transport, activeProbe);
        return activeProbe;
    }

    private GatewayProbe unavailable(String collectorIdentity, String reason) {
        return new GatewayProbe(collectorIdentity, false, reason, null, false, false, false,
                null, runner.runtimeStatus(collectorIdentity).adapter());
    }

    /** Runs through the same in-process Collector identity and runner used by runtime readiness. */
    public BrowserVisualResult runInspection(long taskId, String runId, String targetUrl,
                                             List<BrowserInspectionStep> steps, long timeoutMs,
                                             BooleanSupplier cancelled) {
        return runInspection(taskId, runId, targetUrl, steps, null, timeoutMs, cancelled);
    }

    public BrowserVisualResult runInspection(long taskId, String runId, String targetUrl,
                                             List<BrowserInspectionStep> steps, BrowserInspectionLogin login,
                                             long timeoutMs, BooleanSupplier cancelled) {
        return runInspection(taskId, runId, targetUrl, steps, login, null, timeoutMs, cancelled);
    }

    public BrowserVisualResult runInspection(long taskId, String runId, String targetUrl,
                                             List<BrowserInspectionStep> steps, BrowserInspectionLogin login,
                                             BrowserRuntimeRunner.ModelSnapshot model, long timeoutMs,
                                             BooleanSupplier cancelled) {
        return runInspection(taskId, runId, targetUrl, steps, login, null, model, timeoutMs, cancelled);
    }

    public BrowserVisualResult runInspection(long taskId, String runId, String targetUrl,
                                             List<BrowserInspectionStep> steps, BrowserInspectionLogin login,
                                             BrowserInspectionSession session, BrowserRuntimeRunner.ModelSnapshot model,
                                             long timeoutMs, BooleanSupplier cancelled) {
        return runInspection(taskId, runId, targetUrl, steps, login, session, model, null, timeoutMs, cancelled);
    }

    public BrowserVisualResult runInspection(long taskId, String runId, String targetUrl,
                                             List<BrowserInspectionStep> steps, BrowserInspectionLogin login,
                                             BrowserInspectionSession session, BrowserRuntimeRunner.ModelSnapshot model,
                                             BrowserInspectionCache cache, long timeoutMs, BooleanSupplier cancelled) {
        String collectorIdentity = collectJobService.getCollectorIdentity();
        if (!CommonConstants.MAIN_COLLECTOR_NODE.equals(collectorIdentity)) {
            return BrowserVisualResult.runtimeFailure(runId, "NOT_IN_PROCESS_COLLECTOR");
        }
        if (timeoutMs < 1_000 || timeoutMs > 120_000) {
            return BrowserVisualResult.runtimeFailure(runId, "INVALID_INSPECTION_STEPS");
        }
        java.util.concurrent.Future<BrowserVisualResult> future;
        var stop = new java.util.concurrent.atomic.AtomicBoolean();
        try {
            future = executor.submit(() -> runner.runInspection(taskId, runId, targetUrl, steps, login, session, model, cache, timeoutMs, () -> stop.get() || cancelled.getAsBoolean()));
        } catch (RejectedExecutionException queueFull) {
            return BrowserVisualResult.runtimeFailure(runId, "RUNTIME_QUEUE_FULL");
        }
        try {
            // Runner enforces the task deadline and needs its own bounded worker/report cleanup window.
            return future.get(timeoutMs + 10_000, TimeUnit.MILLISECONDS);
        } catch (TimeoutException deadline) {
            stop.set(true);
            return awaitCleanup(future, runId, "RUNTIME_TIMEOUT");
        } catch (InterruptedException interrupted) {
            stop.set(true);
            try {
                return awaitCleanup(future, runId, "RUNTIME_CANCELLED");
            } finally {
                Thread.currentThread().interrupt();
            }
        } catch (ExecutionException failed) {
            return BrowserVisualResult.runtimeFailure(runId, "RUNTIME_FAILURE");
        }
    }

    private static BrowserVisualResult awaitCleanup(java.util.concurrent.Future<BrowserVisualResult> future,
                                                    String runId, String fallback) {
        try {
            return future.get(8, TimeUnit.SECONDS);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (ExecutionException | TimeoutException unavailable) {
            // Unknown cleanup is explicit; never claim an interrupted Future proves process exit.
        }
        future.cancel(true);
        return BrowserVisualResult.runtimeFailure(runId, fallback);
    }

    /** Sanitized runtime status returned by the Manager API. */
    public record GatewayProbe(String collectorIdentity, boolean ready, String reasonCode, String nodeVersion,
                               boolean playwrightLoaded, boolean midsceneLoaded, boolean chromiumStarted,
                               Long durationMs, String adapter) { }
}
