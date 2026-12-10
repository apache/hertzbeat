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
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.Gson;
import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class BrowserFlowHumanHandoffTest {
    @TempDir Path directory;

    @Test
    void servesHumanCommandsWhileLoginExecutionIsPaused() throws Exception {
        Files.writeString(directory.resolve("flow-worker.mjs"), """
                import {createInterface} from 'node:readline';
                import {writeFileSync} from 'node:fs';
                let active;
                for await(const line of createInterface({input:process.stdin})) {
                  const c=JSON.parse(line);
                  if(c.type==='execute') {
                    active=c;
                    writeFileSync(new URL('./paused',import.meta.url),c.id);
                    process.stdout.write(JSON.stringify({kind:'human',id:c.id})+'\\n');
                  } else if(c.type==='workspace') {
                    const authentication={state:c.action==='resume'?'resumed':'input',fields:[],canSubmit:false};
                    process.stdout.write(JSON.stringify({kind:'workspace',id:c.id,authentication})+'\\n');
                    if(c.action==='resume')process.stdout.write(JSON.stringify({kind:'result',id:active.id,result:{protocolVersion:2,
                      runId:active.request.runId,taskId:'1',configRevision:'none',status:'PASSED',durationMs:1,
                      cleanupStatus:'RETAINED',stage:'COMPLETE',steps:[]}})+'\\n');
                  }
                }
                """);
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setAdapter("deterministic-test");
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setWorker(directory.resolve("worker.mjs"));
        properties.setNode("node");
        var runner = new BrowserRuntimeRunner(properties);
        try (var flow = runner.openFlow("http://127.0.0.1/", System.currentTimeMillis() + 10000)) {
            var task = JsonParser.parseString("{\"url\":\"http://127.0.0.1/\",\"phase\":\"login\",\"steps\":[]}").getAsJsonObject();
            var execution = new FutureTask<>(() -> flow.execute(task, null, null, null, 5000, () -> false));
            Files.deleteIfExists(directory.resolve("paused"));
            Thread.startVirtualThread(execution);
            awaitPause();
            var takeover = new FutureTask<>(() -> {
                BrowserWorkspaceReply reply;
                do {
                    reply = flow.workspace(new BrowserWorkspaceCommand(java.util.UUID.randomUUID().toString(), "take", null));
                    if ("WORKSPACE_BUSY".equals(reply.error())) Thread.sleep(20);
                } while ("WORKSPACE_BUSY".equals(reply.error()));
                return reply;
            });
            Thread.startVirtualThread(takeover);
            var view = new Gson().toJsonTree(takeover.get(2, TimeUnit.SECONDS)).getAsJsonObject();
            assertEquals("input", view.getAsJsonObject("authentication").get("state").getAsString());
            flow.workspace(new BrowserWorkspaceCommand("resume", "resume", null));
            assertTrue(execution.get(2, TimeUnit.SECONDS).passed());
        }
        for (String reason : java.util.List.of("cancel", "deadline")) {
            long lifetime = "deadline".equals(reason) ? 1500 : 10000;
            try (var flow = runner.openFlow("http://127.0.0.1/", System.currentTimeMillis() + lifetime)) {
                var cancelled = new java.util.concurrent.atomic.AtomicBoolean();
                var task = JsonParser.parseString("{\"url\":\"http://127.0.0.1/\",\"phase\":\"login\",\"steps\":[]}").getAsJsonObject();
                var execution = new FutureTask<>(() -> flow.execute(task, null, null, null, 5000, cancelled::get));
                Files.deleteIfExists(directory.resolve("paused"));
                Thread.startVirtualThread(execution);
                awaitPause();
                var takeover = new FutureTask<>(() -> {
                    while (true) {
                        var view = flow.workspace(new BrowserWorkspaceCommand(java.util.UUID.randomUUID().toString(), "take", null));
                        if (view.error() == null) return view;
                        Thread.sleep(20);
                    }
                });
                Thread.startVirtualThread(takeover);
                assertTrue(takeover.get(2, TimeUnit.SECONDS).authentication() != null);
                if ("cancel".equals(reason)) cancelled.set(true);
                var failed = execution.get(3, TimeUnit.SECONDS);
                assertEquals("cancel".equals(reason) ? "RUNTIME_CANCELLED" : "RUNTIME_TIMEOUT", failed.failureKind());
                assertEquals("MISSING", failed.artifactStatus());
                assertTrue(flow.cleaned());
            }
        }
    }

    private void awaitPause() {
        org.junit.jupiter.api.Assertions.assertTimeoutPreemptively(java.time.Duration.ofSeconds(2), () -> {
            while (!Files.exists(directory.resolve("paused"))) Thread.sleep(10);
        });
    }

}
