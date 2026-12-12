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
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpServer;
import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.hertzbeat.collector.dispatch.entrance.internal.CollectJobService;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionLogin;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeExecutor;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeRunner;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.manager.inspection.BrowserInspectionCredentialResolver;
import org.apache.hertzbeat.manager.inspection.BrowserInspectionSessions;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** Native local POST fixture, real Collector pipe, synthetic principal and deterministic checks; no external account/model. */
@EnabledIfEnvironmentVariable(named = "HERTZBEAT_WORKSPACE_NATIVE", matches = "true")
class InspectionHumanHandoffNativeTest {
    @TempDir Path directory;

    @Test
    void routesTransientHumanInputAndResumesTheOriginalAuthenticatedBrowser() throws Exception {
        var visits = new AtomicInteger();
        var authenticated = new AtomicInteger();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            String html;
            if ("POST".equals(exchange.getRequestMethod())) {
                String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
                assertTrue(body.contains("account=fixture-account") && body.contains("password=fixture-password") && body.contains("code=246802"));
                assertTrue(exchange.getRequestHeaders().getFirst("Cookie").contains("scope=original"));
                exchange.getResponseHeaders().add("Set-Cookie", "authenticated=yes; HttpOnly; SameSite=Strict; Path=/");
                exchange.getResponseHeaders().add("Location", "/workspace");
                exchange.sendResponseHeaders(303, -1);
                exchange.close();
                return;
            }
            if ("/workspace".equals(exchange.getRequestURI().getPath())) {
                assertTrue(exchange.getRequestHeaders().getFirst("Cookie").contains("authenticated=yes"));
                authenticated.incrementAndGet();
                html = "<h1>Authenticated workspace</h1><button onclick=\"this.textContent='Inspected'\">Inspect</button>";
            } else {
                visits.incrementAndGet();
                exchange.getResponseHeaders().add("Set-Cookie", "scope=original; HttpOnly; SameSite=Strict; Path=/");
                html = "<form method='post' action='/auth'><label>Account<input name='account' autocomplete='username'></label>"
                        + "<label>Password<input name='password' type='password'></label><label>Code<input name='code' autocomplete='one-time-code'></label>"
                        + "<button type='submit'>Sign in</button></form>";
            }
            byte[] bytes = html.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "text/html");
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        server.start();
        String origin = "http://127.0.0.1:" + server.getAddress().getPort();
        var properties = properties();
        var collector = mock(CollectJobService.class);
        when(collector.getCollectorIdentity()).thenReturn(CommonConstants.MAIN_COLLECTOR_NODE);
        var credentials = mock(BrowserInspectionCredentialResolver.class);
        var login = BrowserInspectionLogin.deferred(origin, "manual", "Account", "Password", "Sign in", "Authenticated workspace",
                ignored -> { throw new AssertionError("Human challenge must not release stored credentials"); });
        when(credentials.resolve(anyString(), anyString(), anyString(), any(), anyString())).thenReturn(login);
        var gateway = new BrowserInspectionRuntimeGateway(new BrowserRuntimeRunner(properties), mock(BrowserRuntimeExecutor.class), collector);
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), credentials);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionBrowserWorkspaceController(flows)).build();
        var task = JsonParser.parseString("{\"url\":\"" + origin + "/login\"}").getAsJsonObject();
        long deadline = System.currentTimeMillis() + 60000;
        try (var auth = mockStatic(SurenessContextHolder.class)) {
            var subject = mock(SubjectSum.class);
            auth.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(subject.getPrincipal()).thenReturn("operator");
            assertTrue(flows.execute("run", "scope", "ref", "open", task, null, deadline, 5000, () -> false).passed());
            var execution = new FutureTask<>(() -> flows.execute("run", "scope", "ref", "login", task, null, deadline, 15000, () -> false));
            Thread.startVirtualThread(execution);
            JsonObject view;
            do { view = command(mvc, "take", "tab", null, null); }
            while ("WORKSPACE_BUSY".equals(text(view, "error")));
            assertEquals("input", view.getAsJsonObject("authentication").get("state").getAsString());
            assertTrue(command(mvc, "frame", "tab", null, null).getAsJsonObject("frame").get("image").getAsString().length() > 100);
            assertEquals("WORKSPACE_OWNER_CONFLICT", text(command(mvc, "release", "another-tab", null, null), "error"));
            var values = Map.of("account", "fixture-account", "password", "fixture-password", "code", "246802");
            for (var field : view.getAsJsonObject("authentication").getAsJsonArray("fields")) {
                var control = field.getAsJsonObject();
                var reply = command(mvc, "authInput", "tab", text(control, "id"), values.get(text(control, "kind")));
                assertTrue(values.values().stream().noneMatch(value -> reply.toString().contains(value)));
            }
            assertEquals("WORKSPACE_SENSITIVE", text(command(mvc, "record", "tab", null, null), "error"));
            assertEquals("check", command(mvc, "authSubmit", "tab", null, null).getAsJsonObject("authentication").get("state").getAsString());
            assertEquals("resumed", command(mvc, "resume", "tab", null, null).getAsJsonObject("authentication").get("state").getAsString());
            assertTrue(execution.get(3, TimeUnit.SECONDS).passed());
            assertEquals("WORKSPACE_OWNER_CONFLICT", text(command(mvc, "frame", "tab", null, null), "error"));
            task.addProperty("readyText", "Authenticated workspace");
            assertTrue(flows.execute("run", "scope", "ref", "ready", task, null, deadline, 5000, () -> false).passed());
            task.add("steps", JsonParser.parseString("[{\"type\":\"tap\",\"target\":\"Inspect\"},{\"type\":\"assert\",\"target\":\"Inspected\"}]"));
            var checked = flows.execute("run", "scope", "ref", "check", task, null, deadline, 5000, () -> false);
            assertTrue(checked.passed());
            assertFalse(checked.toString().contains("fixture-password"));
            assertEquals(1, visits.get());
            assertEquals(1, authenticated.get());
        } finally {
            assertTrue(flows.close("run"));
            server.stop(0);
        }
    }

    private BrowserRuntimeProperties properties() {
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setNode(System.getenv("HERTZBEAT_WORKSPACE_NODE"));
        properties.setWorker(Path.of(System.getenv("HERTZBEAT_WORKSPACE_RUNTIME")).resolve("src/worker.mjs"));
        properties.setPlaywrightBrowsersPath(System.getenv("HERTZBEAT_WORKSPACE_BROWSERS"));
        properties.setAdapter("deterministic-test");
        return properties;
    }

    private static JsonObject command(MockMvc mvc, String action, String client, String target, String value) throws Exception {
        var input = new JsonObject();
        input.addProperty("id", UUID.randomUUID().toString());
        input.addProperty("clientId", client);
        input.addProperty("action", action);
        if (target != null) input.addProperty("target", target);
        if (value != null) input.addProperty("value", value);
        var response = mvc.perform(post("/api/inspection-workflows/runs/run/browser-workspaces/scope/commands")
                .contentType(MediaType.APPLICATION_JSON).content(input.toString())).andReturn().getResponse();
        var envelope = JsonParser.parseString(response.getContentAsString()).getAsJsonObject();
        return envelope.has("data") && envelope.get("data").isJsonObject() ? envelope.getAsJsonObject("data")
                : JsonParser.parseString("{\"error\":\"" + text(envelope, "msg") + "\"}").getAsJsonObject();
    }

    private static String text(JsonObject object, String key) { return object.has(key) && object.get(key).isJsonPrimitive() ? object.get(key).getAsString() : ""; }
}
