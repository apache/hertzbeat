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
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.hertzbeat.collector.dispatch.entrance.internal.CollectJobService;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeExecutor;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeRunner;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.dto.ModelProviderConfig;
import org.apache.hertzbeat.manager.controller.BrowserInspectionArtifactStorage;
import org.apache.hertzbeat.manager.inspection.runtime.GraphonProcessDriver;
import org.apache.hertzbeat.manager.model.ModelProfileRevision;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;

/** Real Graphon/host/H2/Collector/Chromium, synthetic run/profile metadata, no model inference. */
@EnabledIfEnvironmentVariable(named = "HERTZBEAT_WORKSPACE_NATIVE", matches = "true")
class InspectionCancellationNativeTest {
    @TempDir Path home;

    @ParameterizedTest
    @ValueSource(strings = {"cancel", "timeout", "hung", "slow-capture"})
    @Timeout(25)
    void keepsCancellationTruthAndObservedArtifactsThroughTheRealHost(String mode) throws Exception {
        String python = System.getProperty("hertzbeat.test.graphon.python");
        String worker = System.getProperty("hertzbeat.test.graphon.worker");
        String imports = System.getProperty("hertzbeat.test.graphon.pythonPath");
        Assumptions.assumeTrue(python != null && worker != null && imports != null);
        var waiting = new AtomicBoolean();
        var modelCalls = new AtomicInteger();
        var fontLoads = new AtomicInteger();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var requests = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor();
        server.setExecutor(requests);
        server.createContext("/", exchange -> {
            String path = exchange.getRequestURI().getPath();
            if (path.startsWith("/v1")) modelCalls.incrementAndGet();
            if ("/slow-font".equals(path)) {
                fontLoads.incrementAndGet();
                try { Thread.sleep(550); }
                catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
            }
            String script = "hung".equals(mode) ? ".then(()=>{while(true){}})" : "";
            String font = "slow-capture".equals(mode) ? "const font=new FontFace('fixtureDelayed','url(/slow-font)');document.fonts.add(font);void font.load().catch(()=>{});" : "";
            byte[] html = ("<h1>Ready</h1><p>Raw cancellation evidence</p><button onclick=\"" + font + "fetch('/waiting')"
                    + script + "\">Begin wait</button>").getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "text/html");
            exchange.sendResponseHeaders(200, html.length);
            exchange.getResponseBody().write(html);
            exchange.close();
            if ("/waiting".equals(path)) {
                if ("hung".equals(mode)) {
                    try { Thread.sleep(100); }
                    catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
                }
                waiting.set(true);
            }
        });
        server.start();
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(home);
        properties.setArtifacts(home.resolve("browser-artifacts"));
        properties.setNode(System.getenv("HERTZBEAT_WORKSPACE_NODE"));
        properties.setWorker(Path.of(System.getenv("HERTZBEAT_WORKSPACE_RUNTIME")).resolve("src/worker.mjs"));
        properties.setPlaywrightBrowsersPath(System.getenv("HERTZBEAT_WORKSPACE_BROWSERS"));
        String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/";
        String profile = UUID.randomUUID() + "@1";
        var models = mock(ModelProfileService.class);
        when(models.view(profile)).thenReturn(new ModelProfileRevision.View(profile, "fixture", 1, "Local fixture", "fixture",
                "openai-compatible", url + "v1", "local-fixture", "chat-completions", "VISION", "qwen3.6", false, false, "UNVERIFIED", 1));
        when(models.resolve(profile, "VISION")).thenReturn(new ModelProviderConfig("fixture", "openai-compatible", "custom",
                url + "v1", "local-fixture", "synthetic-local-key", "PROTECTED"));
        var collector = mock(CollectJobService.class);
        when(collector.getCollectorIdentity()).thenReturn(CommonConstants.MAIN_COLLECTOR_NODE);
        var gateway = new BrowserInspectionRuntimeGateway(new BrowserRuntimeRunner(properties), mock(BrowserRuntimeExecutor.class), collector);
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        var source = InspectionWorkflowStoreTest.source();
        var receipts = new InspectionActionStore(new JdbcTemplate(source), home);
        var workflows = mock(InspectionWorkflowStore.class);
        String id = UUID.randomUUID().toString();
        long now = System.currentTimeMillis();
        when(workflows.run(id)).thenReturn(new InspectionWorkflowStore.Run(id, "fixture", "fixture@1", "RUNNING", "{}", "{}",
                15000, "{}", null, false, false, now, now, null));
        @SuppressWarnings("unchecked") ObjectProvider<InspectionLanguageAction> language = mock(ObjectProvider.class);
        var host = new InspectionHostActions(workflows, receipts, models,
                new BrowserInspectionArtifactStorage(home, properties.resolveArtifacts()), language, mock(InspectionReadCheck.class),
                mock(InspectionMailDelivery.class), mock(InspectionReportService.class), false);
        host.setFlows(flows);
        var definition = InspectionBrowserPhaseOrderTest.chain("browserOpen", "browserReady", "browserCheck", "browserClose");
        for (var node : definition.getAsJsonObject("graph").getAsJsonArray("nodes")) {
            var data = node.getAsJsonObject().getAsJsonObject("data");
            if (!data.has("action")) {
                data.add("start".equals(data.get("type").getAsString()) ? "variables" : "outputs", new com.google.gson.JsonArray());
                continue;
            }
            data.add("inputs", new JsonObject());
            data.addProperty("modelProfile", profile);
            var parameters = data.getAsJsonObject("parameters");
            parameters.addProperty("url", url);
            parameters.addProperty("readyText", "Ready");
            if ("browserCheck".equals(data.get("action").getAsString())) {
                parameters.addProperty("timeoutMs", "timeout".equals(mode) ? 1500 : 10000);
                parameters.add("steps", JsonParser.parseString("""
                        [{"type":"tap","target":"Begin wait","locator":{"kind":"role","role":"button","name":"Begin wait"}},
                         {"type":"input","target":"Never present","value":"ordinary fixture","locator":{"kind":"label","name":"Never present"}}]
                        """));
            }
        }
        var snapshot = new JsonObject();
        snapshot.addProperty("schemaVersion", 1);
        snapshot.addProperty("root", "fixture@1");
        var definitions = new JsonObject();
        definitions.add("fixture@1", definition);
        snapshot.add("definitions", definitions);
        var profiles = new JsonObject();
        profiles.add(profile, JsonParser.parseString("{\"capability\":\"VISION\",\"revision\":1}"));
        snapshot.add("profiles", profiles);
        try {
            var driver = new GraphonProcessDriver(new GraphonProcessDriver.Configuration(Path.of(python), Path.of(worker), imports));
            var result = driver.execute(id, snapshot, new JsonObject(), Duration.ofSeconds(15), host, event -> { },
                    () -> !"timeout".equals(mode) && waiting.get());
            assertEquals("timeout".equals(mode) ? "FAILED" : "CANCELLED", result.status(),
                    result.errorCode() + new Gson().toJson(receipts.list(id)));
            assertTrue(result.processCleaned());
            assertTrue(host.release(id));
            host.settle(id);
            var check = receipts.list(id).stream().filter(row -> row.action().equals("browserCheck")).findFirst().orElseThrow();
            var detail = JsonParser.parseString(check.detailJson()).getAsJsonObject();
            assertTrue(detail.has("browser"), check.detailJson());
            var browser = detail.getAsJsonObject("browser");
            assertFalse(browser.get("passed").getAsBoolean());
            assertEquals("timeout".equals(mode) ? "RUNTIME_TIMEOUT" : "RUNTIME_CANCELLED", browser.get("failureKind").getAsString());
            assertEquals(0, browser.get("modelRequestsUsed").getAsInt());
            assertEquals(0, modelCalls.get());
            assertEquals("COMPLETE", browser.get("cleanupStatus").getAsString());
            String artifact = detail.getAsJsonObject("outputs").get("artifactRef").getAsString();
            if ("hung".equals(mode)) {
                assertFalse(browser.get("screenshotAvailable").getAsBoolean());
                assertEquals("MISSING", browser.get("artifactStatus").getAsString());
                assertEquals("", artifact);
            } else {
                assertTrue(browser.get("screenshotAvailable").getAsBoolean());
                // The action deadline reserves time for a final capture. An interrupted check records partial evidence.
                assertEquals("timeout".equals(mode) ? "COMPLETE" : "PARTIAL", browser.get("artifactStatus").getAsString());
                assertTrue(Files.size(receipts.read(id, artifact)) > 8);
            }
            if ("slow-capture".equals(mode)) assertTrue(fontLoads.get() > 0);
            export(mode, result, detail, artifact, receipts, id);
        } finally {
            flows.close(id);
            server.stop(0);
            requests.shutdownNow();
        }
    }

    private void export(String mode, GraphonProcessDriver.Result result, JsonObject detail, String artifact,
                        InspectionActionStore receipts, String run) throws Exception {
        String directory = System.getProperty("hertzbeat.test.cancel.export");
        if (directory == null) return;
        Path target = Path.of(directory);
        Files.createDirectories(target);
        var proof = new JsonObject();
        proof.add("graphon", new Gson().toJsonTree(result));
        proof.add("receipt", detail);
        proof.addProperty("modelCalls", 0);
        proof.addProperty("syntheticRunAndProfileMetadata", true);
        Files.writeString(target.resolve(mode + ".json"), proof.toString());
        if (!artifact.isEmpty()) Files.copy(receipts.read(run, artifact), target.resolve(mode + ".png"), StandardCopyOption.REPLACE_EXISTING);
    }
}
