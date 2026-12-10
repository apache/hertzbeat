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
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;

/** Actual local Collector/Node/Chromium cancellation; no account, external target or model. */
@EnabledIfEnvironmentVariable(named = "HERTZBEAT_WORKSPACE_NATIVE", matches = "true")
class BrowserCancellationNativeTest {
    @TempDir Path directory;

    @Test
    @Timeout(15)
    void cancellationWhileHumanLoginIsPausedWithholdsTheLoginImage() throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            byte[] html = ("<form method='post'><label>Account<input autocomplete='username'></label>"
                    + "<label>Password<input type='password'></label><label>Code<input autocomplete='one-time-code'></label>"
                    + "<button type='submit'>Sign in</button></form>").getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "text/html");
            exchange.sendResponseHeaders(200, html.length);
            exchange.getResponseBody().write(html);
            exchange.close();
        });
        server.start();
        String origin = "http://127.0.0.1:" + server.getAddress().getPort();
        var properties = properties();
        var cancelled = new AtomicBoolean();
        var login = BrowserInspectionLogin.deferred(origin, "manual", "Account", "Password", "Sign in", "Authenticated workspace",
                ignored -> { throw new AssertionError("Paused challenge must not release stored credentials"); });
        try (var flow = new BrowserRuntimeRunner(properties).openFlow(origin + "/", System.currentTimeMillis() + 30000)) {
            var task = JsonParser.parseString("{\"phase\":\"open\",\"steps\":[]}").getAsJsonObject();
            task.addProperty("url", origin + "/");
            assertTrue(flow.execute(task, login, null, null, 5000, () -> false).passed());
            task.addProperty("phase", "login");
            var entered = new java.util.concurrent.CountDownLatch(1);
            var execution = new java.util.concurrent.FutureTask<>(() -> flow.execute(task, login, null, null, 10000, () -> {
                entered.countDown();
                return cancelled.get();
            }));
            Thread.startVirtualThread(execution);
            assertTrue(entered.await(3, java.util.concurrent.TimeUnit.SECONDS));
            BrowserWorkspaceReply view;
            do {
                view = flow.workspace(new BrowserWorkspaceCommand(java.util.UUID.randomUUID().toString(), "take", null));
                if ("WORKSPACE_BUSY".equals(view.error())) Thread.sleep(10);
            } while ("WORKSPACE_BUSY".equals(view.error()));
            assertEquals("input", view.authentication().state());
            cancelled.set(true);
            var result = execution.get(5, java.util.concurrent.TimeUnit.SECONDS);
            assertEquals("RUNTIME_CANCELLED", result.failureKind());
            assertFalse(result.screenshotAvailable());
            assertNull(result.screenshotRunId());
            assertEquals("MISSING", result.artifactStatus());
            assertTrue(result.steps().stream().anyMatch(step -> step.evidence() != null
                    && "SECRET_PHASE".equals(step.evidence().screenshotStatus())));
            assertEquals("COMPLETE", result.cleanupStatus());
            assertEquals(0, result.modelRequestsUsed());
        } finally { server.stop(0); }
    }

    @Test
    @Timeout(15)
    void retainsAvailableCancellationImageThroughTheRealFlowPipe() throws Exception {
        var waiting = new AtomicBoolean();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            if ("/waiting".equals(exchange.getRequestURI().getPath())) waiting.set(true);
            byte[] html = "<h1>Ready</h1><p>Raw business evidence</p><button onclick=\"fetch('/waiting')\">Begin wait</button>".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "text/html");
            exchange.sendResponseHeaders(200, html.length);
            exchange.getResponseBody().write(html);
            exchange.close();
        });
        server.start();
        var properties = properties();
        String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/";
        var runner = new BrowserRuntimeRunner(properties);
        try (var flow = runner.openFlow(url, System.currentTimeMillis() + 30000)) {
            var task = JsonParser.parseString("{\"phase\":\"open\",\"steps\":[]}").getAsJsonObject();
            task.addProperty("url", url);
            assertTrue(flow.execute(task, null, null, null, 5000, () -> false).passed());
            task.addProperty("phase", "ready");
            task.addProperty("readyText", "Ready");
            assertTrue(flow.execute(task, null, null, null, 5000, () -> false).passed());
            task.addProperty("phase", "check");
            task.add("steps", JsonParser.parseString("[{\"type\":\"tap\",\"target\":\"Begin wait\"},{\"type\":\"wait\",\"target\":\"Never present\"}]"));
            var result = flow.execute(task, null, null, null, 10000, waiting::get);
            assertFalse(result.passed());
            assertEquals("RUNTIME_CANCELLED", result.failureKind());
            assertTrue(result.screenshotAvailable(), new com.google.gson.Gson().toJson(result));
            assertEquals("PARTIAL", result.artifactStatus());
            assertEquals("COMPLETE", result.cleanupStatus());
            assertTrue(flow.cleaned());
            var image = properties.resolveArtifacts().resolve("1").resolve(result.screenshotRunId() + ".png");
            assertTrue(Files.size(image) > 8);
            assertEquals(137, Byte.toUnsignedInt(Files.readAllBytes(image)[0]));
        } finally { server.stop(0); }
    }

    private BrowserRuntimeProperties properties() {
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setNode(System.getenv("HERTZBEAT_WORKSPACE_NODE"));
        properties.setAdapter("deterministic-test");
        properties.setWorker(Path.of(System.getenv("HERTZBEAT_WORKSPACE_RUNTIME")).resolve("src/worker.mjs"));
        properties.setPlaywrightBrowsersPath(System.getenv("HERTZBEAT_WORKSPACE_BROWSERS"));
        return properties;
    }
}
