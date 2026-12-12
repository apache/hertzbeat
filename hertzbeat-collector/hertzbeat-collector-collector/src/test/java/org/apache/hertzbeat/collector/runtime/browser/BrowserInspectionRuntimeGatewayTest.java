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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.collector.dispatch.entrance.internal.CollectJobService;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.junit.jupiter.api.Test;

class BrowserInspectionRuntimeGatewayTest {

    private static BrowserRuntimeRunner screenshotRunner() {
        var runner = mock(BrowserRuntimeRunner.class);
        when(runner.workspaceTransport(anyBoolean())).thenReturn("screenshot");
        return runner;
    }

    @Test
    void probesOnlyTheInProcessMainCollector() {
        BrowserRuntimeRunner runner = screenshotRunner();
        CollectJobService collectJobService = mock(CollectJobService.class);
        when(collectJobService.getCollectorIdentity()).thenReturn(CommonConstants.MAIN_COLLECTOR_NODE);
        when(runner.probe("screenshot")).thenReturn(new BrowserRuntimeRunner.RuntimeProbe(true, "READY", "midscene",
                "v22.23.4", true, true, true, 1200L));

        BrowserInspectionRuntimeGateway gateway = new BrowserInspectionRuntimeGateway(runner,
                new BrowserRuntimeExecutor(new BrowserRuntimeProperties()), collectJobService);
        BrowserInspectionRuntimeGateway.GatewayProbe result = gateway.probe();

        assertEquals(CommonConstants.MAIN_COLLECTOR_NODE, result.collectorIdentity());
        assertTrue(result.ready());
        assertEquals("READY", result.reasonCode());
        assertTrue(result.playwrightLoaded());
        assertTrue(result.midsceneLoaded());
        assertTrue(result.chromiumStarted());
        verify(runner).probe("screenshot");
    }

    @Test
    void concurrentExecutorPickersShareOneProbeAndLaterRequestsCheckAgain() throws Exception {
        var runner = screenshotRunner();
        var collector = mock(CollectJobService.class);
        when(collector.getCollectorIdentity()).thenReturn(CommonConstants.MAIN_COLLECTOR_NODE);
        when(runner.runtimeStatus(CommonConstants.MAIN_COLLECTOR_NODE))
                .thenReturn(new BrowserRuntimeRunner.RuntimeStatus(CommonConstants.MAIN_COLLECTOR_NODE, "midscene", true, true, true, false));
        var started = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        when(runner.probe("screenshot")).thenAnswer(call -> {
            started.countDown();
            release.await();
            return new BrowserRuntimeRunner.RuntimeProbe(true, "READY", "midscene", "v22", true, true, true, 10L);
        });
        try (var executor = new BrowserRuntimeExecutor(new BrowserRuntimeProperties())) {
            var gateway = new BrowserInspectionRuntimeGateway(runner, executor, collector);
            var first = new FutureTask<>(gateway::probe);
            var second = new FutureTask<>(gateway::probe);
            Thread.ofVirtual().start(first);
            try {
                assertTrue(started.await(5, TimeUnit.SECONDS));
                Thread waiter = Thread.ofVirtual().start(second);
                long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
                while (waiter.getState() != Thread.State.WAITING && System.nanoTime() < end) Thread.sleep(5);
                assertEquals(Thread.State.WAITING, waiter.getState());
                Thread.currentThread().interrupt();
                try {
                    assertEquals("PROBE_INTERRUPTED", gateway.probe().reasonCode());
                    assertTrue(Thread.currentThread().isInterrupted());
                } finally {
                    Thread.interrupted();
                }
            } finally {
                release.countDown();
            }
            assertEquals(first.get(5, TimeUnit.SECONDS), second.get(5, TimeUnit.SECONDS));
            verify(runner).probe("screenshot");
            assertTrue(gateway.probe().ready());
            verify(runner, times(2)).probe("screenshot");
        }
    }

    @Test
    void directPickerDoesNotJoinTheRunningNekoDiagnostic() throws Exception {
        var runner = screenshotRunner();
        when(runner.workspaceTransport(false)).thenReturn("neko");
        var collector = mock(CollectJobService.class);
        when(collector.getCollectorIdentity()).thenReturn(CommonConstants.MAIN_COLLECTOR_NODE);
        var started = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var ready = new BrowserRuntimeRunner.RuntimeProbe(true, "READY", "midscene", "v22", true, true, true, 10L);
        when(runner.probe("neko")).thenAnswer(call -> {
            started.countDown();
            release.await();
            return ready;
        });
        when(runner.probe("screenshot")).thenReturn(ready);
        try (var executor = new BrowserRuntimeExecutor(new BrowserRuntimeProperties())) {
            var gateway = new BrowserInspectionRuntimeGateway(runner, executor, collector);
            var diagnostic = new FutureTask<>(gateway::probe);
            Thread.startVirtualThread(diagnostic);
            try {
                assertTrue(started.await(5, TimeUnit.SECONDS));
                var picker = new FutureTask<>(gateway::recordingExecutorProbe);
                Thread.startVirtualThread(picker);
                assertTrue(picker.get(5, TimeUnit.SECONDS).ready());
                verify(runner).probe("screenshot");
            } finally {
                release.countDown();
            }
            assertTrue(diagnostic.get(5, TimeUnit.SECONDS).ready());
        }
    }

    @Test
    void recordingPickersReuseSuccessfulObservationsAndRetryFailedDiagnostics() {
        var runner = screenshotRunner();
        var collector = mock(CollectJobService.class);
        when(collector.getCollectorIdentity()).thenReturn(CommonConstants.MAIN_COLLECTOR_NODE);
        var ready = new BrowserRuntimeRunner.RuntimeProbe(true, "READY", "midscene", "v22", true, true, true, 12L);
        var failed = new BrowserRuntimeRunner.RuntimeProbe(false, "CHROMIUM_UNAVAILABLE", "midscene", "v22", true, true, false, 8L);
        when(runner.probe("screenshot")).thenReturn(ready, failed, ready);
        try (var executor = new BrowserRuntimeExecutor(new BrowserRuntimeProperties())) {
            var gateway = new BrowserInspectionRuntimeGateway(runner, executor, collector);
            assertTrue(gateway.recordingExecutorProbe().ready());
            assertTrue(gateway.recordingExecutorProbe().ready());
            verify(runner).probe("screenshot");
            assertFalse(gateway.probe().ready());
            assertTrue(gateway.recordingExecutorProbe().ready());
            verify(runner, times(3)).probe("screenshot");
        }
    }

    @Test
    void rejectsRemoteCollectorWithoutStartingItsRuntime() {
        BrowserRuntimeRunner runner = mock(BrowserRuntimeRunner.class);
        CollectJobService collectJobService = mock(CollectJobService.class);
        when(collectJobService.getCollectorIdentity()).thenReturn("remote-edge-collector");
        when(runner.runtimeStatus("remote-edge-collector"))
                .thenReturn(new BrowserRuntimeRunner.RuntimeStatus("remote-edge-collector", "midscene",
                        true, true, true, true));

        BrowserInspectionRuntimeGateway gateway = new BrowserInspectionRuntimeGateway(runner,
                new BrowserRuntimeExecutor(new BrowserRuntimeProperties()), collectJobService);
        BrowserInspectionRuntimeGateway.GatewayProbe result = gateway.probe();

        assertEquals("remote-edge-collector", result.collectorIdentity());
        assertFalse(result.ready());
        assertEquals("NOT_IN_PROCESS_COLLECTOR", result.reasonCode());
        verify(runner, never()).workspaceTransport(anyBoolean());
    }

    @Test
    void dispatchesInspectionThroughTheReadinessRunnerOnlyOnMainCollector() {
        BrowserRuntimeRunner runner = mock(BrowserRuntimeRunner.class);
        CollectJobService collectJobService = mock(CollectJobService.class);
        when(collectJobService.getCollectorIdentity()).thenReturn(CommonConstants.MAIN_COLLECTOR_NODE);
        BrowserVisualResult expected = new BrowserVisualResult("run", true, null, 25, false, "DETERMINISTIC_TEST");
        when(runner.runInspection(eq(88L), eq("run"), eq("http://127.0.0.1/"), any(), any(), any(), any(), any(), anyLong(), any()))
                .thenReturn(expected);

        BrowserInspectionRuntimeGateway gateway = new BrowserInspectionRuntimeGateway(runner,
                new BrowserRuntimeExecutor(new BrowserRuntimeProperties()), collectJobService);
        BrowserVisualResult actual = gateway.runInspection(88L, "run", "http://127.0.0.1/",
                java.util.List.of(BrowserInspectionStep.assertion("fixture")), 5_000, () -> false);

        assertEquals(expected, actual);
        verify(runner).runInspection(eq(88L), eq("run"), eq("http://127.0.0.1/"), any(), any(), any(), any(), any(), anyLong(), any());
    }

    @Test
    void failsClosedForRemoteCollectorInspection() {
        BrowserRuntimeRunner runner = mock(BrowserRuntimeRunner.class);
        CollectJobService collectJobService = mock(CollectJobService.class);
        when(collectJobService.getCollectorIdentity()).thenReturn("remote-edge-collector");

        BrowserVisualResult result = new BrowserInspectionRuntimeGateway(runner,
                new BrowserRuntimeExecutor(new BrowserRuntimeProperties()), collectJobService).runInspection(88L, "run", "https://example.test/",
                        java.util.List.of(BrowserInspectionStep.assertion("fixture")), 5_000, () -> false);

        assertEquals("NOT_IN_PROCESS_COLLECTOR", result.failureKind());
        verify(runner, never()).runInspection(anyLong(), any(), any(), any(), any(), any(), any(), any(), anyLong(), any());
    }

    @Test
    void interruptedCallerWaitsForRunnerCleanupAndPreservesItsIdentity() throws Exception {
        var runner = mock(BrowserRuntimeRunner.class);
        var jobs = mock(CollectJobService.class);
        when(jobs.getCollectorIdentity()).thenReturn(CommonConstants.MAIN_COLLECTOR_NODE);
        var entered = new java.util.concurrent.CountDownLatch(1);
        var expected = new BrowserVisualResult("cancel-run", false, "RUNTIME_CANCELLED", 110, false,
                "REAL_MODEL", "CANCELLED", java.util.List.of(), "NOT_STARTED", "MISSING", "COMPLETE", "model@1", null, null, null);
        when(runner.runInspection(anyLong(), any(), any(), any(), any(), any(), any(), any(), anyLong(), any())).thenAnswer(invocation -> {
            java.util.function.BooleanSupplier stop = invocation.getArgument(9);
            entered.countDown();
            while (!stop.getAsBoolean()) Thread.sleep(10);
            Thread.sleep(100);
            return expected;
        });
        try (var executor = new BrowserRuntimeExecutor(new BrowserRuntimeProperties())) {
            var gateway = new BrowserInspectionRuntimeGateway(runner, executor, jobs);
            var actual = new java.util.concurrent.atomic.AtomicReference<BrowserVisualResult>();
            var caller = Thread.ofPlatform().start(() -> actual.set(gateway.runInspection(1, "cancel-run", "https://synthetic.invalid",
                    java.util.List.of(BrowserInspectionStep.assertion("Ready")), 5000, () -> false)));
            assertTrue(entered.await(2, java.util.concurrent.TimeUnit.SECONDS));
            caller.interrupt();
            caller.join(2000);
            assertFalse(caller.isAlive());
            assertEquals(expected, actual.get());
        }
    }

}
