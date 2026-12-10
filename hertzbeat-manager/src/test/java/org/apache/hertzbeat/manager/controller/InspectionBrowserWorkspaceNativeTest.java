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

package org.apache.hertzbeat.manager.controller;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpServer;
import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.collector.dispatch.entrance.internal.CollectJobService;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeExecutor;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeRunner;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.manager.inspection.BrowserInspectionCredentialResolver;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows;
import org.apache.hertzbeat.manager.inspection.BrowserInspectionSessions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** Opt-in native fixture, never a real website/model/profile or a live Manager deployment. */
@EnabledIfEnvironmentVariable(named = "HERTZBEAT_WORKSPACE_NATIVE", matches = "true")
class InspectionBrowserWorkspaceNativeTest {
    @TempDir Path directory;

    @Test
    void routesAuthenticatedControllerCommandsToTheExistingCollectorPage() throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            byte[] html = ("<label>Search<input></label><button onclick=\"sessionStorage.count=Number(sessionStorage.count||0)+1;"
                    + "document.querySelector('p').textContent='Count '+sessionStorage.count;"
                    + "document.querySelector('output').textContent='Query '+document.querySelector('input').value\">Increment</button><p>Count 0</p><output></output>")
                    .getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "text/html");
            exchange.sendResponseHeaders(200, html.length);
            exchange.getResponseBody().write(html);
            exchange.close();
        });
        server.start();
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setNode(System.getenv("HERTZBEAT_WORKSPACE_NODE"));
        properties.setWorker(Path.of(System.getenv("HERTZBEAT_WORKSPACE_RUNTIME")).resolve("src/worker.mjs"));
        properties.setPlaywrightBrowsersPath(System.getenv("HERTZBEAT_WORKSPACE_BROWSERS"));
        properties.setAdapter("deterministic-test");
        var collector = mock(CollectJobService.class);
        when(collector.getCollectorIdentity()).thenReturn(CommonConstants.MAIN_COLLECTOR_NODE);
        var gateway = new BrowserInspectionRuntimeGateway(new BrowserRuntimeRunner(properties), mock(BrowserRuntimeExecutor.class), collector);
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionBrowserWorkspaceController(flows)).build();
        var task = new JsonObject();
        task.addProperty("url", "http://127.0.0.1:" + server.getAddress().getPort() + "/");
        long deadline = System.currentTimeMillis() + 90000;
        try (var auth = mockStatic(SurenessContextHolder.class)) {
            assertTrue(flows.execute("run", "scope", "ref", "open", task, null, deadline, 5000, () -> false).passed());
            assertTrue(flows.execute("run", "scope", "ref", "ready", task, null, deadline, 5000, () -> false).passed());
            var subject = mock(SubjectSum.class);
            auth.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(subject.getPrincipal()).thenReturn("operator");
            var takeover = command(mvc, "take", UUID.randomUUID().toString(), null, 200);
            assertTrue(takeover.getAsJsonObject("data").get("leaseExpiresAt").getAsLong() > System.currentTimeMillis() + 30000);
            var snapshot = command(mvc, "frame", UUID.randomUUID().toString(), null, 200).getAsJsonObject("data").getAsJsonObject("frame");
            assertTrue(snapshot.get("image").getAsString().length() > 100);
            assertEquals("Increment", snapshot.getAsJsonArray("buttons").get(0).getAsJsonObject().get("target").getAsString());
            command(mvc, "record", UUID.randomUUID().toString(), null, 200);
            input(mvc, snapshot.getAsJsonArray("inputs").get(0).getAsJsonObject().get("target").getAsString(),
                    snapshot.get("id").getAsString(), "ordinary fixture");
            String clickId = UUID.randomUUID().toString();
            command(mvc, "tap", clickId, "Increment", 200);
            command(mvc, "tap", clickId, "Increment", 409);
            when(subject.getPrincipal()).thenReturn("other-operator");
            command(mvc, "release", UUID.randomUUID().toString(), null, 409);
            when(subject.getPrincipal()).thenReturn("operator");
            var stopped = command(mvc, "stop", UUID.randomUUID().toString(), null, 200);
            var steps = stopped.getAsJsonObject("data").getAsJsonArray("steps");
            assertEquals(2, steps.size());
            assertEquals("input", steps.get(0).getAsJsonObject().get("type").getAsString());
            assertEquals("label", steps.get(0).getAsJsonObject().getAsJsonObject("locator").get("kind").getAsString());
            steps.get(0).getAsJsonObject().addProperty("value", "edited fixture");
            command(mvc, "release", UUID.randomUUID().toString(), null, 200);
            var assertion = new JsonObject();
            assertion.addProperty("type", "assert");
            assertion.addProperty("target", "Count 2");
            steps.add(assertion);
            var inputAssertion = new JsonObject();
            inputAssertion.addProperty("type", "assert");
            inputAssertion.addProperty("target", "Query edited fixture");
            steps.add(inputAssertion);
            task.add("steps", steps);
            assertTrue(flows.execute("run", "scope", "ref", "check", task, null, deadline, 5000, () -> false).passed());
            assertTrue(flows.close("run"));
            properties.setWorkspaceIdleTimeoutMs(1000);
            task.remove("steps");
            assertTrue(flows.execute("run", "scope", "ref", "open", task, null, deadline, 5000, () -> false).passed());
            assertTrue(flows.execute("run", "scope", "ref", "ready", task, null, deadline, 5000, () -> false).passed());
            command(mvc, "take", UUID.randomUUID().toString(), null, 200);
            org.junit.jupiter.api.Assertions.assertTimeoutPreemptively(java.time.Duration.ofSeconds(4), () -> {
                while (!flows.workspaces("run").isEmpty()) Thread.sleep(50);
            });
        } finally {
            boolean cleaned = flows.close("run");
            server.stop(0);
            assertTrue(cleaned);
        }
    }

    private static JsonObject command(MockMvc mvc, String action, String id, String target, int status) throws Exception {
        var input = new JsonObject();
        input.addProperty("clientId", "tab");
        input.addProperty("id", id);
        input.addProperty("action", action);
        if (target != null) input.addProperty("target", target);
        var result = mvc.perform(post("/api/inspection-workflows/runs/run/browser-workspaces/scope/commands")
                .contentType(MediaType.APPLICATION_JSON).content(input.toString())).andExpect(status().is(status)).andReturn();
        return JsonParser.parseString(result.getResponse().getContentAsString()).getAsJsonObject();
    }

    private static void input(MockMvc mvc, String target, String frameId, String value) throws Exception {
        var input = new JsonObject();
        input.addProperty("clientId", "tab");
        input.addProperty("id", UUID.randomUUID().toString());
        input.addProperty("action", "input");
        input.addProperty("target", target);
        input.addProperty("frameId", frameId);
        input.addProperty("value", value);
        mvc.perform(post("/api/inspection-workflows/runs/run/browser-workspaces/scope/commands")
                .contentType(MediaType.APPLICATION_JSON).content(input.toString())).andExpect(status().isOk());
    }
}
