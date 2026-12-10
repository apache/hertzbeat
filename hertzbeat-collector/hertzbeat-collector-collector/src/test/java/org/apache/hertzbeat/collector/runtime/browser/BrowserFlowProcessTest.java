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
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class BrowserFlowProcessTest {
    @TempDir Path directory;

    @Test
    void profileIsPinnedToOpeningAndValidatedBeforeSendingEachCheck() throws Exception {
        Files.writeString(directory.resolve("flow-worker.mjs"), """
                import {createInterface} from 'node:readline';
                for await (const line of createInterface({input:process.stdin})) {
                  const c=JSON.parse(line),r=c.request;
                  if(r.task.replayProfile!=='authorized-site-v1')throw new Error('profile lost');
                  process.stdout.write(JSON.stringify({kind:'result',id:c.id,result:{protocolVersion:2,runId:r.runId,
                    taskId:'1',configRevision:r.configRevision,status:'PASSED',durationMs:1,cleanupStatus:'RETAINED',stage:'COMPLETE',steps:[]}})+'\\n');
                }
                """);
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setWorker(directory.resolve("worker.mjs"));
        properties.setAdapter("deterministic-test");
        var task = JsonParser.parseString("""
                {"url":"https://example.org/","phase":"open","steps":[],"replayProfile":"authorized-site-v1"}
                """).getAsJsonObject();
        try (var process = new BrowserRuntimeRunner(properties).openFlow("https://example.org/", System.currentTimeMillis() + 10000)) {
            assertTrue(process.execute(task, null, null, null, 2000, () -> false).passed());
            task.addProperty("phase", "check");
            task.add("steps", JsonParser.parseString("""
                    [{"type":"tap","target":"Next","locator":{"kind":"id","name":"Next"},"sourceOrigin":"https://example.org"}]
                    """));
            assertTrue(process.execute(task, null, null, null, 2000, () -> false).passed());
            task.remove("replayProfile");
            assertThrows(RuntimeException.class, () -> process.execute(task, null, null, null, 2000, () -> false));
            task.addProperty("replayProfile", "authorized-site-v1");
            task.getAsJsonArray("steps").get(0).getAsJsonObject().addProperty("sourceOrigin", "https://foreign.org");
            assertThrows(RuntimeException.class, () -> process.execute(task, null, null, null, 2000, () -> false));
        }
    }

    @Test
    void carriesPublicOriginCaptureAcrossStdioWithoutConflatingCompletedAuthentication() throws Exception {
        Files.writeString(directory.resolve("flow-worker.mjs"), """
                import {createInterface} from 'node:readline';
                for await (const line of createInterface({input:process.stdin})) {
                  const c=JSON.parse(line);
                  const out={kind:'workspace',id:c.id};
                  if(c.action==='record' && c.originAware!==true) out.error='INVALID_WORKSPACE_COMMAND';
                  if(c.action==='captureOrigin') {
                    if(c.origin!=='https://example.net' || c.documentId!=='1-2-3-4') out.error='INVALID_WORKSPACE_COMMAND';
                    else {
                      out.steps=[{type:'navigate',target:'/next',sourceOrigin:'https://example.org',navigationOrigin:c.origin}];
                      out.recordingAuthentication={state:'complete',afterStep:0};
                      out.recordingBoundary={state:'active',origin:c.origin,documentId:c.documentId,afterStep:1};
                    }
                  }
                  process.stdout.write(JSON.stringify(out)+'\\n');
                }
                """);
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setWorker(directory.resolve("worker.mjs"));
        properties.setAdapter("deterministic-test");
        try (var process = new BrowserRuntimeRunner(properties).openFlow("https://example.org/", System.currentTimeMillis() + 10000)) {
            process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            var record = process.workspace(new BrowserWorkspaceCommand("record", "record", null, null, null, true, null, null));
            org.junit.jupiter.api.Assertions.assertNull(record.error());
            var reply = process.workspace(new BrowserWorkspaceCommand("capture", "captureOrigin", null, null, null, null,
                    "https://example.net", "1-2-3-4"));
            assertEquals("https://example.net", reply.steps().getFirst().navigationOrigin());
            assertEquals("active", reply.recordingBoundary().state());
            assertEquals("complete", reply.recordingAuthentication().state());
            assertEquals(reply.recordingBoundary(), reply.withDesktop(null).recordingBoundary());
        }
    }

    @Test
    void actualStdioDeadlineForRecordedCheckKeepsUnknownUsageAndClosesChild() throws Exception {
        Files.writeString(directory.resolve("flow-worker.mjs"), """
                import {createInterface} from 'node:readline';
                for await (const line of createInterface({input:process.stdin})) {
                  const c=JSON.parse(line),r=c.request;
                  if(r.task.phase==='check') continue;
                  process.stdout.write(JSON.stringify({kind:'result',id:c.id,result:{protocolVersion:2,
                    runId:r.runId,taskId:'1',configRevision:r.configRevision,status:'PASSED',durationMs:1,
                    executionMode:'REAL_MODEL',modelRequestsUsed:0,cleanupStatus:'RETAINED',stage:'COMPLETE',steps:[]}})+'\\n');
                }
                """);
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setWorker(directory.resolve("worker.mjs"));
        properties.setAdapter("midscene");
        var runner = new BrowserRuntimeRunner(properties);
        try (var process = runner.openFlow("http://127.0.0.1/", System.currentTimeMillis() + 10000)) {
            var task = JsonParser.parseString("""
                    {"url":"http://127.0.0.1/","phase":"open","steps":[]}
                    """).getAsJsonObject();
            assertTrue(process.execute(task, null, null, null, 2000, () -> false).passed());
            task.addProperty("phase", "check");
            task.add("steps", JsonParser.parseString("""
                    [{"type":"tap","target":"Continue","locator":{"kind":"role","name":"Continue","role":"button"}}]
                    """));
            var result = process.execute(task, null, null, null, 1000, () -> false);
            assertEquals("RUNTIME_TIMEOUT", result.failureKind());
            assertEquals("REAL_BROWSER", result.executionMode());
            org.junit.jupiter.api.Assertions.assertNull(result.modelRequestsUsed());
            assertTrue(process.cleaned());
        }
    }

    @Test
    void cancelledRecordedReplayKeepsBrowserModeAndUnknownUsageWithoutEvidence() {
        var properties = new BrowserRuntimeProperties();
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setAdapter("midscene");
        var runner = new BrowserRuntimeRunner(properties);
        var result = runner.stoppedFlowResult("synthetic", "profile@1", null, "RUNTIME_CANCELLED",
                System.nanoTime(), true, true);
        assertEquals("REAL_BROWSER", result.executionMode());
        assertEquals("RUNTIME_CANCELLED", result.failureKind());
        org.junit.jupiter.api.Assertions.assertNull(result.modelRequestsUsed());
        assertFalse(result.passed());
    }

    @Test
    void workerCleanupKeepsTheFailedTargetOnTheCompletedExchange() throws Exception {
        var properties = new BrowserRuntimeProperties();
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setAdapter("midscene");
        var runner = new BrowserRuntimeRunner(properties);
        var evidence = JsonParser.parseString("""
                {"protocolVersion":2,"runId":"lookup","taskId":"1","configRevision":"none","status":"FAILED",
                 "failureKind":"RUNTIME_CANCELLED","stage":"CANCELLED","executionMode":"REAL_MODEL","modelRequestsUsed":0,
                 "steps":[{"index":-100,"type":"login-navigation","status":"CANCELLED","failureKind":"RUNTIME_CANCELLED"},
                          {"index":0,"type":"open","status":"FAILED","failureKind":"BROWSER_TARGET_DNS_UNRESOLVED"}]}
                """).getAsJsonObject();
        var result = runner.flowResult("lookup", "none", evidence);
        assertEquals("BROWSER_TARGET_DNS_UNRESOLVED", result.failureKind());
        assertEquals("STEP", result.stage());
        assertEquals(2, result.steps().size());
        assertEquals("RUNTIME_CANCELLED", runner.stoppedFlowResult("lookup", "none", evidence, "RUNTIME_CANCELLED",
                System.nanoTime(), true).failureKind());

        evidence.getAsJsonArray("steps").add(JsonParser.parseString("""
                {"index":1,"type":"open","status":"CANCELLED","failureKind":"RUNTIME_CANCELLED"}
                """));
        assertEquals("RUNTIME_CANCELLED", runner.flowResult("lookup", "none", evidence).failureKind());
    }

    @Test
    void collectorDeadlinePreservesObservedTargetDecisionButExplicitCancellationWins() throws Exception {
        var properties = new BrowserRuntimeProperties();
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setAdapter("midscene");
        var runner = new BrowserRuntimeRunner(properties);
        var evidence = JsonParser.parseString("""
                {"protocolVersion":2,"runId":"deadline","taskId":"1","configRevision":"none","status":"FAILED",
                 "failureKind":"RUNTIME_CANCELLED","executionMode":"REAL_MODEL","modelRequestsUsed":0,
                 "artifactStatus":"PARTIAL","stage":"CANCELLED","steps":[{"index":0,"type":"open","status":"FAILED",
                 "failureKind":"BROWSER_TARGET_AUTHORIZATION_REQUIRED","durationMs":1000}]}
                """).getAsJsonObject();
        Files.createDirectories(properties.resolveArtifacts().resolve("1"));
        Files.createFile(properties.resolveArtifacts().resolve("1/1-deadline.png"));
        var result = runner.stoppedFlowResult("deadline", "none", evidence, "RUNTIME_TIMEOUT", System.nanoTime(), true);
        assertEquals("BROWSER_TARGET_AUTHORIZATION_REQUIRED", result.failureKind());
        assertEquals("STEP", result.stage());
        assertTrue(result.screenshotAvailable());
        assertEquals("RUNTIME_CANCELLED", runner.stoppedFlowResult("deadline", "none", evidence, "RUNTIME_CANCELLED",
                System.nanoTime(), true).failureKind());
        evidence.addProperty("failureKind", "BROWSER_TARGET_DNS_UNRESOLVED");
        var unresolved = runner.stoppedFlowResult("deadline", "none", evidence, "RUNTIME_TIMEOUT", System.nanoTime(), false);
        assertEquals("BROWSER_TARGET_DNS_UNRESOLVED", unresolved.failureKind());
        assertTrue(unresolved.screenshotAvailable());
        assertEquals("PARTIAL", unresolved.cleanupStatus());
        assertEquals("RUNTIME_TIMEOUT", runner.stoppedFlowResult("different", "none", evidence, "RUNTIME_TIMEOUT",
                System.nanoTime(), true).failureKind());
    }

    @Test
    void pureRecordedResultKeepsRealBrowserEvidenceEvenWithModelRevision() throws Exception {
        var properties = new BrowserRuntimeProperties();
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setAdapter("midscene");
        var runner = new BrowserRuntimeRunner(properties);
        var result = JsonParser.parseString("""
                {"protocolVersion":2,"runId":"synthetic","taskId":"1","configRevision":"profile@1",
                "status":"PASSED","durationMs":1,"cleanupStatus":"RETAINED","stage":"COMPLETE",
                "steps":[],"executionMode":"REAL_BROWSER","modelRequestsUsed":0}
                """).getAsJsonObject();
        assertEquals("REAL_BROWSER", runner.flowResult("synthetic", "profile@1", result, true).executionMode());
        assertThrows(java.io.IOException.class, () -> runner.flowResult("synthetic", "profile@1", result, false));
        result.addProperty("modelRequestsUsed", 1);
        assertThrows(java.io.IOException.class, () -> runner.flowResult("synthetic", "profile@1", result, true));
        result.addProperty("executionMode", "REAL_MODEL");
        assertEquals("REAL_MODEL", runner.flowResult("synthetic", "profile@1", result, false).executionMode());
    }

    @Test
    void explicitCleanupRetryDoesNotForgetChildrenAfterTheirParentHasExited() throws Exception {
        Files.writeString(directory.resolve("flow-worker.mjs"), "process.stdin.resume();");
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setWorker(directory.resolve("worker.mjs"));
        try (var process = new BrowserRuntimeRunner(properties).openFlow("http://127.0.0.1/", System.currentTimeMillis() + 10000)) {
            assertFalse(process.retryCleanup());
            assertTrue(process.available());
            var field = BrowserFlowProcess.class.getDeclaredField("process");
            field.setAccessible(true);
            var original = (Process) field.get(process);
            var exited = mock(Process.class);
            var child = mock(ProcessHandle.class);
            var alive = new java.util.concurrent.atomic.AtomicBoolean(true);
            var attempts = new java.util.concurrent.atomic.AtomicInteger();
            var snapshots = new java.util.concurrent.atomic.AtomicInteger();
            when(exited.descendants()).thenAnswer(ignored -> snapshots.getAndIncrement() == 0
                    ? java.util.stream.Stream.of(child) : java.util.stream.Stream.empty());
            when(exited.getOutputStream()).thenReturn(new java.io.ByteArrayOutputStream());
            when(child.isAlive()).thenAnswer(ignored -> alive.get());
            when(child.destroyForcibly()).thenAnswer(ignored -> {
                if (attempts.incrementAndGet() >= 2) alive.set(false);
                return true;
            });
            field.set(process, exited);
            try {
                process.close();
                assertFalse(process.available());
                assertFalse(process.cleaned());
                assertTrue(alive.get());
                process.close();
                assertEquals(1, attempts.get());
                assertTrue(process.retryCleanup());
                assertTrue(process.cleaned());
                assertFalse(alive.get());
                verify(child, times(2)).destroyForcibly();
            } finally {
                field.set(process, original);
                BrowserRuntimeRunner.terminateTree(original);
            }
        }
    }

    @Test
    void anUninspectedExitedParentCannotBeReportedCleanByAnEmptyLaterSnapshot() {
        var exited = mock(Process.class);
        when(exited.descendants()).thenThrow(new SecurityException("synthetic inspection refusal"))
                .thenAnswer(ignored -> java.util.stream.Stream.empty());
        var cleanup = new BrowserRuntimeRunner.ProcessCleanup();
        assertFalse(BrowserRuntimeRunner.terminateTree(exited, cleanup));
        assertFalse(BrowserRuntimeRunner.terminateTree(exited, cleanup));
    }

    @Test
    void retainsOneProcessPerScopeAndTerminatesOnDeadlineOrForeignTarget() throws Exception {
        Files.writeString(directory.resolve("flow-worker.mjs"), """
                import {createInterface} from 'node:readline';
                let count=0;
                for await(const line of createInterface({input:process.stdin})) {
                  const c=JSON.parse(line), r=c.request;
                  if(c.type==='workspace') {
                    process.stdout.write(JSON.stringify({kind:'workspace',id:c.id,...(c.target==='Uncertain'?{error:'WORKSPACE_ACTION_UNCONFIRMED'}:{})})+'\\n');
                    continue;
                  }
                  if(r.task.login && (r.task.login.deferred!==true || 'username' in r.task.login
                    || 'password' in r.task.login || !r.task.login.releaseToken))throw new Error('Invalid descriptor');
                  if(r.task.readyText==='never')continue;
                  process.stdout.write(JSON.stringify({kind:'result',id:c.id,result:{protocolVersion:2,runId:r.runId,
                    taskId:'1',configRevision:r.configRevision,status:'PASSED',durationMs:++count,
                    cleanupStatus:'RETAINED',stage:'COMPLETE',steps:[]}})+'\\n');
                }
                """);
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setWorker(directory.resolve("worker.mjs"));
        properties.setNode("node");
        properties.setAdapter("deterministic-test");
        var runner = new BrowserRuntimeRunner(properties);
        var task = JsonParser.parseString("{\"url\":\"http://127.0.0.1/\",\"phase\":\"open\",\"steps\":[]}").getAsJsonObject();
        try (var first = runner.openFlow("http://127.0.0.1/", System.currentTimeMillis() + 10000);
             var second = runner.openFlow("http://127.0.0.1/", System.currentTimeMillis() + 10000)) {
            var login = BrowserInspectionLogin.deferred("http://127.0.0.1", "manual", "Account", "Password", "Sign in", "Ready",
                    origin -> { throw new AssertionError("Open must not release credentials"); });
            assertEquals(1, first.execute(task, login, null, null, 2000, () -> false).durationMs());
            assertEquals(2, first.execute(task, null, null, null, 2000, () -> false).durationMs());
            assertEquals(1, second.execute(task, null, null, null, 2000, () -> false).durationMs());
            first.workspace(new BrowserWorkspaceCommand("take-1", "take", null));
            var heldTask = task.deepCopy();
            var waiting = new java.util.concurrent.FutureTask<>(() -> first.execute(heldTask, null, null, null, 4000, () -> false));
            Thread.startVirtualThread(waiting);
            assertThrows(java.util.concurrent.TimeoutException.class, () -> waiting.get(100, java.util.concurrent.TimeUnit.MILLISECONDS));
            first.workspace(new BrowserWorkspaceCommand("release-1", "release", null));
            assertEquals(3, waiting.get(2, java.util.concurrent.TimeUnit.SECONDS).durationMs());
            task.addProperty("readyText", "never");
            var timedOut = first.execute(task, null, null, null, 1000, () -> false);
            assertEquals("RUNTIME_TIMEOUT", timedOut.failureKind());
            assertEquals("MISSING", timedOut.artifactStatus());
            assertTrue(first.cleaned());
            task.addProperty("url", "http://localhost/");
            assertThrows(IllegalArgumentException.class, () -> second.execute(task, null, null, null, 1000, () -> false));
            var uncertain = second.workspace(new BrowserWorkspaceCommand("unknown-click", "tap", "Uncertain"));
            assertEquals("WORKSPACE_ACTION_UNCONFIRMED", uncertain.error());
            assertTrue(second.cleaned());
            assertThrows(IllegalArgumentException.class, () -> second.workspace(new BrowserWorkspaceCommand("new-id", "tap", "Uncertain")));
        }
        try (var held = runner.openFlow("http://127.0.0.1/", System.currentTimeMillis() + 10000)) {
            held.workspace(new BrowserWorkspaceCommand("take-cancel", "take", null));
            var cancelled = new java.util.concurrent.atomic.AtomicBoolean();
            var waitingTask = JsonParser.parseString("{\"url\":\"http://127.0.0.1/\",\"phase\":\"ready\",\"steps\":[]}").getAsJsonObject();
            var waiting = new java.util.concurrent.FutureTask<>(() -> held.execute(waitingTask, null, null, null, 4000, cancelled::get));
            Thread.startVirtualThread(waiting);
            assertThrows(java.util.concurrent.TimeoutException.class, () -> waiting.get(100, java.util.concurrent.TimeUnit.MILLISECONDS));
            cancelled.set(true);
            assertThrows(java.util.concurrent.ExecutionException.class, () -> waiting.get(2, java.util.concurrent.TimeUnit.SECONDS));
            assertTrue(held.cleaned());
        }
        try (var expired = runner.openFlow("http://127.0.0.1/", System.currentTimeMillis() + 1200)) {
            expired.workspace(new BrowserWorkspaceCommand("take-expire", "take", null));
            var waitingTask = JsonParser.parseString("{\"url\":\"http://127.0.0.1/\",\"phase\":\"ready\",\"steps\":[]}").getAsJsonObject();
            var waiting = new java.util.concurrent.FutureTask<>(() -> expired.execute(waitingTask, null, null, null, 4000, () -> false));
            Thread.startVirtualThread(waiting);
            var timeout = assertThrows(java.util.concurrent.ExecutionException.class, () -> waiting.get(3, java.util.concurrent.TimeUnit.SECONDS));
            assertEquals("RUNTIME_TIMEOUT", timeout.getCause().getMessage());
            assertTrue(expired.cleaned());
        }
    }
}
