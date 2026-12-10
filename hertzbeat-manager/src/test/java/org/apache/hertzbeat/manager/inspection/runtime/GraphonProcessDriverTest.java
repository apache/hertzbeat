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

package org.apache.hertzbeat.manager.inspection.runtime;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** Real optional Python/Graphon process tests, enabled with explicit local runtime paths. */
class GraphonProcessDriverTest {

    @TempDir
    Path temp;

    @Test
    void rejectsAmbiguousAndUnboundedJsonFrames() throws Exception {
        assertEquals(1, GraphonProcessDriver.parseFrame("{\"seq\":1}").get("seq").getAsInt());
        assertThrows(IOException.class, () -> GraphonProcessDriver.parseFrame("{\"seq\":1,\"seq\":2}"));
        assertThrows(IOException.class, () -> GraphonProcessDriver.parseFrame("{} {}"));
        assertThrows(IOException.class, () -> GraphonProcessDriver.parseFrame("{\"x\":NaN}"));
        assertThrows(IOException.class, () -> GraphonProcessDriver.parseFrame("[".repeat(70) + "0" + "]".repeat(70)));
    }

    @Test
    void reportsReadFailureOnceTheConsumerDrainsItsBacklog() throws Exception {
        var queue = new ArrayBlockingQueue<GraphonProcessDriver.Incoming>(1);
        var queued = new GraphonProcessDriver.Incoming(new JsonObject(), null);
        queue.add(queued);
        var brokenPipe = new InputStream() {
            @Override public int read() throws IOException { throw new IOException("Pipe closed"); }
        };
        Thread reader = Thread.ofPlatform().daemon().start(() -> GraphonProcessDriver.readOutput(brokenPipe, queue));
        try {
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
            while (reader.isAlive() && reader.getState() != Thread.State.WAITING && System.nanoTime() < deadline) {
                Thread.sleep(5);
            }
            assertEquals(queued, queue.remove());
            var terminal = queue.poll(2, TimeUnit.SECONDS);
            assertNotNull(terminal, "The consumer needs the terminal I/O status after draining queued events");
            assertEquals("INVALID_WORKER_FRAME", terminal.error());
        } finally {
            reader.interrupt();
            reader.join(2_000);
        }
    }

    private GraphonProcessDriver realDriver() {
        String python = System.getProperty("hertzbeat.test.graphon.python");
        String worker = System.getProperty("hertzbeat.test.graphon.worker");
        String imports = System.getProperty("hertzbeat.test.graphon.pythonPath");
        Assumptions.assumeTrue(python != null && worker != null && imports != null,
                "Optional Graphon runtime paths not supplied");
        return new GraphonProcessDriver(new GraphonProcessDriver.Configuration(Path.of(python), Path.of(worker), imports));
    }

    private JsonObject snapshot() throws Exception {
        return JsonParser.parseString(Files.readString(Path.of(System.getProperty("hertzbeat.test.graphon.snapshot")))).getAsJsonObject();
    }

    @Test
    void runsActualGraphonAndExecutesTypedHostAction() throws Exception {
        GraphonProcessDriver driver = realDriver();
        AtomicInteger calls = new AtomicInteger();
        var events = new ArrayList<JsonObject>();
        JsonObject inputs = JsonParser.parseString("{\"score\":8}").getAsJsonObject();
        var result = driver.execute("java-real-graph", snapshot(), inputs, Duration.ofSeconds(5), (request, cancelled) -> {
            calls.incrementAndGet();
            assertEquals("browserCheck", request.get("action").getAsString());
            assertEquals("vision@1", request.get("modelProfile").getAsString());
            assertEquals(8, request.getAsJsonObject("inputs").get("score").getAsInt());
            return new GraphonProcessDriver.ActionResult(true,
                    JsonParser.parseString("{\"passed\":true}").getAsJsonObject(), null);
        }, events::add, () -> false);
        assertEquals("SUCCEEDED", result.status());
        assertTrue(result.outputs().get("passed").getAsBoolean());
        assertEquals(1, calls.get());
        assertTrue(result.processCleaned());
        assertFalse(ProcessHandle.of(result.processId()).map(ProcessHandle::isAlive).orElse(false));
        assertTrue(events.stream().anyMatch(event -> "GraphRunSucceededEvent".equals(event.get("event").getAsString())));
    }

    @Test
    void dispatchesEachFrozenBrowserPhaseWithTrustedInvocationScope() throws Exception {
        var driver = realDriver();
        for (String action : new String[]{"browserOpen", "browserLogin", "browserReady", "browserCheck", "browserClose"}) {
            var frozen = snapshot();
            frozen.getAsJsonObject("definitions").getAsJsonObject("inspection@1").getAsJsonObject("graph")
                    .getAsJsonArray("nodes").get(1).getAsJsonObject().getAsJsonObject("data").addProperty("action", action);
            var calls = new AtomicInteger();
            var result = driver.execute("phase-" + action, frozen,
                    JsonParser.parseString("{\"score\":8}").getAsJsonObject(), Duration.ofSeconds(5), (request, cancelled) -> {
                        assertEquals(action, request.get("action").getAsString());
                        assertEquals("root", request.get("executionScopeId").getAsString());
                        calls.incrementAndGet();
                        return new GraphonProcessDriver.ActionResult(true,
                                JsonParser.parseString("{\"passed\":true}").getAsJsonObject(), null);
                    }, event -> { }, () -> false);
            assertEquals("SUCCEEDED", result.status(), result.errorCode());
            assertEquals(1, calls.get());
            assertTrue(result.processCleaned());
        }
    }

    @Test
    void cancelsWhileHostActionIsWaitingAndReapsWorker() throws Exception {
        GraphonProcessDriver driver = realDriver();
        AtomicBoolean cancelled = new AtomicBoolean();
        var result = driver.execute("cancel-graph", snapshot(), JsonParser.parseString("{\"score\":8}").getAsJsonObject(),
                Duration.ofSeconds(5), (request, ignored) -> {
                    cancelled.set(true);
                    Thread.sleep(10_000);
                    throw new AssertionError("Cancellation must interrupt the action");
                }, event -> { }, cancelled::get);
        assertEquals("CANCELLED", result.status());
        assertTrue(result.processCleaned());
    }

    @Test
    void deadlineKillsNonCooperativeWorkerWithoutWaitingForItsStdout() throws Exception {
        realDriver();
        Path worker = temp.resolve("blocking.py");
        Files.writeString(worker, "import time\ntime.sleep(3)\n");
        var config = new GraphonProcessDriver.Configuration(Path.of(System.getProperty("hertzbeat.test.graphon.python")), worker, "");
        long start = System.nanoTime();
        JsonObject largeSnapshot = new JsonObject();
        largeSnapshot.addProperty("payload", "x".repeat(500_000));
        var result = new GraphonProcessDriver(config).execute("hard-deadline", largeSnapshot, new JsonObject(),
                Duration.ofMillis(200), (request, cancelled) -> { throw new AssertionError(); }, event -> { }, () -> false);
        assertEquals("TIMED_OUT", result.status());
        assertTrue(result.processCleaned());
        assertTrue(Duration.ofNanos(System.nanoTime() - start).toMillis() < 2_000);
    }

    @Test
    void workerCrashProducesUnknownAndNeverReplaysHostActions() throws Exception {
        realDriver();
        Path worker = temp.resolve("crashing.py");
        Files.writeString(worker, "import os,sys\nsys.stdin.readline()\nos._exit(7)\n");
        var config = new GraphonProcessDriver.Configuration(Path.of(System.getProperty("hertzbeat.test.graphon.python")), worker, "");
        var calls = new AtomicInteger();
        var result = new GraphonProcessDriver(config).execute("crash", new JsonObject(), new JsonObject(), Duration.ofSeconds(3),
                (request, cancelled) -> {
                    calls.incrementAndGet();
                    throw new AssertionError();
                }, event -> { }, () -> false);
        assertEquals("UNKNOWN", result.status());
        assertEquals("WORKER_EOF", result.errorCode());
        assertEquals(0, calls.get());
        assertTrue(result.processCleaned());
    }

    @Test
    void explicitHostFailureRemainsFailedWithoutRetry() throws Exception {
        var calls = new AtomicInteger();
        var result = realDriver().execute("host-failure", snapshot(), JsonParser.parseString("{\"score\":8}").getAsJsonObject(), Duration.ofSeconds(4),
                (request, cancelled) -> {
                    calls.incrementAndGet();
                    return new GraphonProcessDriver.ActionResult(false, new JsonObject(), "SYNTHETIC_FAILURE");
                }, event -> { }, () -> false);
        assertEquals("FAILED", result.status());
        assertEquals("SYNTHETIC_FAILURE", result.errorCode());
        assertEquals(1, calls.get());
        assertTrue(result.processCleaned());
    }

    @Test
    void rejectsMismatchedWorkerIdentity() throws Exception {
        realDriver();
        Path worker = temp.resolve("wrong-identity.py");
        Files.writeString(worker, "import json,sys\nr=json.loads(sys.stdin.readline())\nr.update(type='result',seq=1,runId='wrong',status='SUCCEEDED',outputs={})\nprint(json.dumps(r),flush=True)\n");
        var config = new GraphonProcessDriver.Configuration(Path.of(System.getProperty("hertzbeat.test.graphon.python")), worker, "");
        var result = new GraphonProcessDriver(config).execute("identity", new JsonObject(), new JsonObject(), Duration.ofSeconds(3),
                (request, cancelled) -> { throw new AssertionError(); }, event -> { }, () -> false);
        assertEquals("UNKNOWN", result.status());
        assertEquals("WORKER_IDENTITY_OR_SEQUENCE", result.errorCode());
        assertTrue(result.processCleaned());
    }

    @Test
    void refusesHostActionThatWasNotInTheFrozenWorkflow() throws Exception {
        realDriver();
        Path worker = temp.resolve("wrong-action.py");
        Files.writeString(worker, """
                import json,sys
                r=json.loads(sys.stdin.readline())
                r.update(type='action',seq=1,requestId='1'*32,nodeId='inspect',workflowRef='inspection@1',
                    action='mail',modelProfile='vision@1',capability='VISION',parameters={},inputs={})
                print(json.dumps(r),flush=True)
                """);
        var config = new GraphonProcessDriver.Configuration(Path.of(System.getProperty("hertzbeat.test.graphon.python")), worker, "");
        var result = new GraphonProcessDriver(config).execute("frozen-action", snapshot(), new JsonObject(), Duration.ofSeconds(3),
                (request, cancelled) -> { throw new AssertionError("The unconfigured mail action must never be dispatched"); },
                event -> { }, () -> false);
        assertEquals("UNKNOWN", result.status());
        assertEquals("HOST_ACTION_NOT_IN_SNAPSHOT", result.errorCode());
        assertTrue(result.processCleaned());
    }

    @Test
    void preservesKnownBusinessResultWhenWorkerNeedsForcedCleanup() throws Exception {
        realDriver();
        Path worker = temp.resolve("delayed-exit.py");
        Files.writeString(worker, """
                import json,sys,time
                r=json.loads(sys.stdin.readline())
                r.update(type='result',seq=1,status='SUCCEEDED',outputs={'passed':True})
                print(json.dumps(r),flush=True)
                time.sleep(10)
                """);
        var config = new GraphonProcessDriver.Configuration(Path.of(System.getProperty("hertzbeat.test.graphon.python")), worker, "");
        var result = new GraphonProcessDriver(config).execute("delayed-cleanup", new JsonObject(), new JsonObject(), Duration.ofSeconds(3),
                (request, cancelled) -> { throw new AssertionError(); }, event -> { }, () -> false);
        assertEquals("SUCCEEDED", result.status());
        assertTrue(result.outputs().get("passed").getAsBoolean());
        assertTrue(result.processCleaned());
        assertFalse(ProcessHandle.of(result.processId()).map(ProcessHandle::isAlive).orElse(false));
    }
}
