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
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.apache.hertzbeat.collector.dispatch.entrance.internal.CollectJobService;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

/** The three private gateway entry points used by Direct, managed graph execution and session renewal. */
class BrowserRecordingTransportTest {
    private static final String TARGET = "http://127.0.0.1/";
    @TempDir Path directory;
    private BrowserRuntimeExecutor executor;

    @AfterEach
    void close() {
        if (executor != null) executor.close();
    }

    @Test
    void oneCollectorUsesScreenshotsForDirectAndNekoForProtectedReplayAndRenewal() throws Exception {
        var gateway = gateway("neko", "screenshot");
        var direct = bootstrap("direct-recording", false);
        try (var process = gateway.openRecording(TARGET, direct.binding().deadline(), direct)) {
            BrowserFlowDomainTest.hold(process);
            assertNull(process.desktopView("/desktop"));
            assertNotNull(process.page(direct.binding(), new BrowserPageCommand("view", "view", null, null)).reply().frame());
            assertEquals("WORKSPACE_MANUAL_ONLY", assertThrows(IllegalArgumentException.class, () -> openGraph(process)).getMessage());
        }
        var graph = bootstrap("graph-page", true);
        try (var process = gateway.openFlow(TARGET, graph.binding().deadline(), graph)) {
            assertTrue(openGraph(process).passed());
        }
        var renewal = bootstrap("operator", false);
        try (var process = gateway.openOperator(Map.of("loginUrl", TARGET), renewal)) {
            assertEquals("fixture-screen", process.openDesktop("/session/desktop").sessionId());
        }
        assertEquals("DOMAIN_UNVERIFIED", assertThrows(IllegalArgumentException.class,
                () -> gateway.openRecording(TARGET, graph.binding().deadline(), graph)).getMessage());
        assertEquals("DOMAIN_UNVERIFIED", assertThrows(IllegalArgumentException.class,
                () -> gateway.openRecording(TARGET, direct.binding().deadline(), null)).getMessage());
    }

    @Test
    void globalScreenshotStillRejectsProtectedGraphAndNekoRenewal() throws Exception {
        var gateway = gateway("screenshot", "");
        var graph = bootstrap("graph-page", true);
        assertEquals("BROWSER_EGRESS_REQUIRED", assertThrows(IllegalArgumentException.class,
                () -> gateway.openFlow(TARGET, graph.binding().deadline(), graph)).getMessage());
        var renewal = bootstrap("operator", false);
        try (var process = gateway.openOperator(Map.of("loginUrl", TARGET), renewal)) {
            assertEquals("OPERATOR_CLOSED", assertThrows(IllegalArgumentException.class, () -> process.openDesktop("/session/desktop")).getMessage());
        }
    }

    @Test
    void inheritedNekoDirectStillUsesTheExistingDesktop() throws Exception {
        var gateway = gateway("neko", "");
        var direct = bootstrap("direct-recording", false);
        try (var process = gateway.openRecording(TARGET, direct.binding().deadline(), direct)) {
            BrowserFlowDomainTest.hold(process);
            assertNotNull(process.desktopView("/desktop"));
            assertEquals("WORKSPACE_TRANSPORT_MISMATCH", process.page(direct.binding(), new BrowserPageCommand("v", "view", null, null)).reply().error());
        }
    }

    @Test
    void explicitNekoOverrideStillRequiresAnInteractiveDirectTargetAndManualOpen() throws Exception {
        var gateway = gateway("screenshot", "neko");
        for (var invalid : List.of(bootstrap("operator", false), bootstrap("direct-recording", true))) {
            assertEquals("DOMAIN_UNVERIFIED", assertThrows(IllegalArgumentException.class,
                    () -> gateway.openRecording(TARGET, invalid.binding().deadline(), invalid)).getMessage());
        }
        var direct = bootstrap("direct-recording", false);
        try (var process = gateway.openRecording(TARGET, direct.binding().deadline(), direct)) {
            assertEquals("WORKSPACE_MANUAL_ONLY", assertThrows(IllegalArgumentException.class, () -> openGraph(process)).getMessage());
            BrowserFlowDomainTest.hold(process);
            assertNotNull(process.desktopView("/desktop"));
        }
        assertEquals("BROWSER_EGRESS_REQUIRED", assertThrows(IllegalArgumentException.class,
                () -> gateway.openFlow(TARGET, direct.binding().deadline(), direct)).getMessage());
    }

    @Test
    void recordingOverrideRejectsAnOrdinaryFlowRootWithTheDirectTargetName() throws Exception {
        var gateway = gateway("neko", "screenshot");
        var graphRoot = bootstrap("flow", "direct-recording", false);
        assertEquals("DOMAIN_UNVERIFIED", assertThrows(IllegalArgumentException.class,
                () -> gateway.openRecording(TARGET, graphRoot.binding().deadline(), graphRoot).close()).getMessage());
    }

    @Test
    void disabledEgressKeepsLegacyRecordingOnTheGlobalTransport() throws Exception {
        var gateway = gateway("neko", "screenshot", "disabled");
        var direct = bootstrap("direct-recording", false);
        assertEquals("BROWSER_EGRESS_REQUIRED", assertThrows(IllegalArgumentException.class,
                () -> gateway.openRecording(TARGET, direct.binding().deadline(), direct)).getMessage());
        try (var process = gateway.openRecording(TARGET, direct.binding().deadline(), null)) {
            BrowserFlowDomainTest.hold(process);
            assertNotNull(process.desktopView("/desktop"));
            assertEquals("WORKSPACE_TRANSPORT_MISMATCH", process.page(direct.binding(), new BrowserPageCommand("v", "view", null, null)).reply().error());
        }
    }

    @Test
    void directPickerObservesItsOwnTransportAfterTheGlobalDiagnostic() throws Exception {
        var gateway = gateway("neko", "screenshot");
        Files.writeString(directory.resolve("worker.mjs"), """
                const transport = process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT;
                if (process.env.HERTZBEAT_BROWSER_EGRESS_MODE !== 'namespace') throw Error('Unprotected probe');
                const neko = transport === 'neko';
                console.log(JSON.stringify({status:'READY',nodeVersion:process.version,workspaceTransport:transport,
                  chromiumSandbox:true,chromiumStarted:true,playwrightLoaded:true,midsceneLoaded:true,
                  desktopReady:neko,desktopStopped:neko,egressMode:'namespace',egressReady:true,egressStopped:true,
                  cleanupStatus:'COMPLETE',durationMs:neko ? 17 : 31}));
                """);
        assertEquals(17L, gateway.probe().durationMs());
        assertEquals(31L, gateway.recordingExecutorProbe().durationMs());
        Files.writeString(directory.resolve("worker.mjs"), "throw Error('fixture stopped');");
        assertEquals(31L, gateway.recordingExecutorProbe().durationMs());
        assertFalse(gateway.probe().ready());
    }

    @Test
    void portableCollectorRunsHeldDirectAndAdmittedHeadlessGraphThroughDistinctEntries() throws Exception {
        var gateway = gateway("screenshot", "", "chromium-proxy");
        var direct = bootstrap("direct-recording", false);
        try (var process = gateway.openRecording(TARGET, direct.binding().deadline(), direct)) {
            BrowserFlowDomainTest.hold(process);
            assertEquals("chromium-managed-proxy", process.domainCapability().provider());
            assertNotEquals(process.domainCapability().generation(), process.rootAdmission().generation());
            assertNotNull(process.page(direct.binding(), new BrowserPageCommand("view", "view", null, null)).reply().frame());
            assertEquals("WORKSPACE_MANUAL_ONLY", assertThrows(IllegalArgumentException.class, () -> openGraph(process)).getMessage());
        }
        for (var graph : List.of(bootstrap("graph-page", false), bootstrap("graph-page", true))) {
            try (var process = gateway.openFlow(TARGET, graph.binding().deadline(), graph)) {
                var open = JsonParser.parseString("""
                        {"url":"http://127.0.0.1/","phase":"open","replayProfile":"authorized-site-v1","steps":[]}
                        """).getAsJsonObject();
                assertTrue(process.execute(open, null, null, null, 2000, () -> false).passed());
                var check = JsonParser.parseString("""
                        {"url":"http://127.0.0.1/","phase":"check","replayProfile":"authorized-site-v1","steps":[{"type":"tap","target":"Next",
                        "locator":{"kind":"id","name":"Next"},"sourceOrigin":"http://127.0.0.1"}]}
                        """).getAsJsonObject();
                assertTrue(process.execute(check, null, null, null, 2000, () -> false).passed());
                assertEquals("chromium-managed-proxy", process.domainCapability().provider());
                assertNotEquals(process.domainCapability().generation(), process.rootAdmission().generation());
                assertEquals("WORKSPACE_TRANSPORT_MISMATCH", process.workspace(new BrowserWorkspaceCommand("take", "take", null)).error());
            }
        }
        var renewal = bootstrap("session:" + uuid(), "operator", false);
        try (var process = gateway.openOperator(Map.of("loginUrl", TARGET), renewal)) {
            var opened = process.bootstrapReply();
            assertEquals("chromium-managed-proxy", opened.capability().provider());
            assertNotEquals(opened.capability().generation(), opened.rootAdmission().generation());
            assertFalse(process.usesNativeDesktop());
            assertTrue(process.exchange(Map.of("type", "frame")).get("ok").getAsBoolean());
            assertThrows(IllegalArgumentException.class, () -> process.openDesktop("/desktop"));
        }
    }

    @Test
    void portableLaunchRejectsMissingOrMisroutedAdmissionAndNeko() throws Exception {
        var gateway = gateway("screenshot", "", "chromium-proxy");
        var direct = bootstrap("direct-recording", false);
        var graph = bootstrap("graph-page", false);
        var legacy = new BrowserDomainBootstrap(graph.binding(), graph.seq(), graph.nonce(), graph.allowlist(), graph.epoch());
        assertThrows(IllegalArgumentException.class, () -> gateway.openFlow(TARGET, graph.binding().deadline()));
        assertThrows(IllegalArgumentException.class, () -> gateway.openRecording(TARGET, graph.binding().deadline(), null));
        assertThrows(IllegalArgumentException.class, () -> gateway.openOperator(Map.of("loginUrl", TARGET)));
        assertThrows(IllegalArgumentException.class, () -> gateway.openRecording(TARGET, graph.binding().deadline(), graph));
        assertThrows(IllegalArgumentException.class, () -> gateway.openFlow(TARGET, direct.binding().deadline(), direct));
        assertThrows(IllegalArgumentException.class, () -> gateway.openFlow(TARGET, legacy.binding().deadline(), legacy));
        assertThrows(IllegalArgumentException.class, () -> gateway.openOperator(Map.of("loginUrl", TARGET), direct));
        for (var wrongOperator : List.of(bootstrap("flow", "operator", false), bootstrap("session:" + uuid(), "graph-page", false),
                bootstrap("session:", "operator", false), bootstrap("session:" + uuid(), "operator", true))) {
            assertThrows(IllegalArgumentException.class, () -> gateway.openOperator(Map.of("loginUrl", TARGET), wrongOperator).close());
        }
        try (var process = gateway.openFlow(TARGET, graph.binding().deadline(), graph)) {
            var manual = JsonParser.parseString("""
                    {"phase":"open","url":"http://127.0.0.1/","manualOnly":true,"steps":[]}
                    """).getAsJsonObject();
            assertEquals("WORKSPACE_TRANSPORT_MISMATCH", assertThrows(IllegalArgumentException.class,
                    () -> process.execute(manual, null, null, null, 2000, () -> false)).getMessage());
        }
        var operator = bootstrap("session:" + uuid(), "operator", false);
        String other = "https://other.example.test:443";
        var twoOrigins = new BrowserDomainBootstrap(operator.binding(), operator.seq(), operator.nonce(),
                List.of(operator.rootAdmission().origin(), other), operator.epoch(), operator.targetPolicy(), operator.rootAdmission(), operator.executionMode());
        assertEquals("DOMAIN_UNVERIFIED", assertThrows(IllegalArgumentException.class,
                () -> gateway.openOperator(Map.of("loginUrl", other), twoOrigins).close()).getMessage());
        var nekoGateway = gateway("neko", "", "chromium-proxy");
        assertThrows(IllegalArgumentException.class, () -> nekoGateway.openFlow(TARGET, graph.binding().deadline(), graph));
    }

    @Test
    void flowAndOperatorMustCorroborateTheirOwnConfiguredProvider() throws Exception {
        for (String mode : List.of("namespace", "chromium-proxy")) {
            var gateway = gateway(mode.equals("namespace") ? "neko" : "screenshot", "", mode);
            BrowserFlowDomainTest.writeWorker(directory, "target-cross-provider");
            var graph = bootstrap("graph-page", false);
            try (var process = gateway.openFlow(TARGET, graph.binding().deadline(), graph)) {
                assertThrows(IllegalArgumentException.class, () -> openGraph(process));
                assertFalse(process.available());
            }
            BrowserFlowDomainTest.writeWorker(directory, "target-changed-provider");
            try (var process = gateway.openFlow(TARGET, graph.binding().deadline(), graph)) {
                assertTrue(openGraph(process).passed());
                assertThrows(IllegalArgumentException.class, () -> process.domainApply(graph.binding(), 2, uuid(), null,
                        graph.allowlist(), graph.epoch(), graph.targetPolicy(), null, List.of(), List.of()));
                assertFalse(process.available());
            }
            var operator = bootstrap("session:" + uuid(), "operator", false);
            BrowserOperatorProcessTest.writeWorker(directory, "open");
            assertThrows(IllegalArgumentException.class, () -> gateway.openOperator(Map.of("loginUrl", TARGET), operator));
            BrowserOperatorProcessTest.writeWorker(directory, "domainApply");
            try (var process = gateway.openOperator(Map.of("loginUrl", TARGET), operator)) {
                assertThrows(IllegalArgumentException.class, () -> process.domainApply(operator.binding(), 2, uuid(), operator.epoch(),
                        operator.allowlist(), operator.targetPolicy(), List.of(), List.of(), null, null));
                assertFalse(process.alive());
            }
        }
        assertThrows(IllegalArgumentException.class, () -> new BrowserDomainReply.Capability("VERIFIED", "managed-origin-v1",
                "chromium-managed-proxy", uuid(), "a".repeat(64)));
    }

    private BrowserInspectionRuntimeGateway gateway(String global, String direct) throws Exception {
        return gateway(global, direct, "namespace");
    }

    private BrowserInspectionRuntimeGateway gateway(String global, String direct, String egressMode) throws Exception {
        var binder = new Binder(new MapConfigurationPropertySource(Map.of(
                "collector.browser-runtime.workspace-transport", global, "collector.browser-runtime.direct-recording-transport", direct,
                "collector.browser-runtime.recording-egress-mode", egressMode)));
        var properties = binder.bind("collector.browser-runtime", Bindable.of(BrowserRuntimeProperties.class)).get();
        properties.setEnabled(true);
        properties.setAdapter("deterministic-test");
        properties.setHome(directory);
        properties.setWorker(directory.resolve("worker.mjs"));
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setSmokescreenBinary(directory.toRealPath().resolve("fixture-proxy").toString());
        properties.setEgressConfig(directory.toRealPath().resolve("fixture-policy.json").toString());
        BrowserFlowDomainTest.writeWorker(directory, "target-screenshot-cursor");
        BrowserOperatorProcessTest.writeWorker(directory);
        var jobs = mock(CollectJobService.class);
        when(jobs.getCollectorIdentity()).thenReturn(CommonConstants.MAIN_COLLECTOR_NODE);
        executor = new BrowserRuntimeExecutor(properties);
        return new BrowserInspectionRuntimeGateway(new BrowserRuntimeRunner(properties), executor, jobs);
    }

    private static BrowserVisualResult openGraph(BrowserFlowProcess process) {
        var task = JsonParser.parseString("{\"url\":\"http://127.0.0.1/\",\"phase\":\"open\",\"steps\":[]}").getAsJsonObject();
        return process.execute(task, null, null, null, 2000, () -> false);
    }

    private static BrowserDomainBootstrap bootstrap(String scope, boolean reviewed) {
        return bootstrap("direct-recording".equals(scope) ? BrowserFlowDomainTest.DIRECT_ROOT : "flow", scope, reviewed);
    }

    private static BrowserDomainBootstrap bootstrap(String rootFlowId, String scope, boolean reviewed) {
        var binding = new BrowserDomainReply.Binding(uuid(), uuid(), System.currentTimeMillis() + 60_000);
        var target = new BrowserTargetPolicy(BrowserTargetPolicy.PROTOCOL, new BrowserTargetPolicy.Binding("fixture", "workspace", rootFlowId, scope,
                CommonConstants.MAIN_COLLECTOR_NODE, binding.contextId(), "0", binding.deadline()), List.of(), reviewed ? "a".repeat(64) : null);
        var root = new BrowserTargetPolicy.RootAdmission("http://127.0.0.1:80", reviewed ? "REVIEWED_FLOW" : "EXPLICIT_USER_START");
        return new BrowserDomainBootstrap(binding, 1, uuid(), List.of(root.origin()), new BrowserDomainReply.Epoch(binding.contextId(), "0", "0"),
                target, root, reviewed ? "UNATTENDED" : "INTERACTIVE");
    }

    private static String uuid() { return UUID.randomUUID().toString(); }
}
