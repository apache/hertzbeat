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

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class BrowserRuntimeProbeTest {
    @TempDir Path directory;

    @Test
    void forwardsTheConfiguredDesktopEnvironmentToTheActualProbeProcessWithoutAnyModelSecret() throws Exception {
        var properties = properties();
        properties.setWorkspaceTransport("neko");
        properties.setNekoBinary("/private/runtime/neko");
        properties.setNekoNatIp("127.0.0.1");
        properties.setExecutablePath("/private/runtime/chromium");
        properties.setNekoHttpPort("19111");
        properties.setNekoMediaPort("19112");
        properties.setWorkspaceIdleTimeoutMs(12345);
        properties.setModelBaseUrl("https://private-model.invalid");
        properties.setModelName("private-model");
        properties.setModelApiKeyFile(directory.resolve("must-not-read-model-key"));
        Files.writeString(directory.resolve("worker.mjs"), """
                const expected = {
                  HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT:'neko', HERTZBEAT_BROWSER_NEKO_BINARY:'/private/runtime/neko',
                  HERTZBEAT_BROWSER_NEKO_NAT_IP:'127.0.0.1', HERTZBEAT_BROWSER_EXECUTABLE_PATH:'/private/runtime/chromium',
                  HERTZBEAT_BROWSER_NEKO_HTTP_PORT:'19111', HERTZBEAT_BROWSER_NEKO_MEDIA_PORT:'19112',
                  HERTZBEAT_BROWSER_WORKSPACE_IDLE_MS:'12345', HERTZBEAT_BROWSER_ADAPTER:'midscene'
                };
                const ready = process.argv.includes('--probe') && Object.entries(expected).every(([key,value])=>process.env[key]===value)
                  && !Object.keys(process.env).some(key=>key.startsWith('MIDSCENE_'));
                console.log(JSON.stringify({status:ready?'READY':'FAILED',errorCode:'PROBE_CONFIGURATION_MISSING',
                  workspaceTransport:'neko',desktopReady:ready,desktopStopped:true,cleanupStatus:'COMPLETE',nodeVersion:process.version,
                  playwrightLoaded:true,midsceneLoaded:true,chromiumStarted:true,durationMs:1}));
                """);
        var result = new BrowserRuntimeRunner(properties).probe();
        assertTrue(result.ready());
        assertEquals("READY", result.reasonCode());
        assertTrue(result.chromiumStarted());
    }

    @Test
    void configuredNekoCannotBeReportedReadyByLegacyHeadlessOnlyProbe() throws Exception {
        var properties = properties();
        properties.setWorkspaceTransport("neko");
        fixture("{}");
        var result = new BrowserRuntimeRunner(properties).probe();
        assertFalse(result.ready());
        assertEquals("NEKO_TRANSPORT_UNVERIFIED", result.reasonCode());
    }

    @Test
    void requiresExactTransportAndBooleanDesktopReadiness() throws Exception {
        var properties = properties();
        properties.setWorkspaceTransport("neko");
        for (String extra : new String[]{"{workspaceTransport:'screenshot',desktopReady:true,desktopStopped:true,cleanupStatus:'COMPLETE'}",
                "{workspaceTransport:'neko',desktopReady:false,desktopStopped:true,cleanupStatus:'COMPLETE'}",
                "{workspaceTransport:'neko',desktopReady:'true',desktopStopped:true,cleanupStatus:'COMPLETE'}",
                "{workspaceTransport:'neko',desktopReady:true,desktopStopped:false,cleanupStatus:'COMPLETE'}",
                "{workspaceTransport:'neko',desktopReady:true,desktopStopped:true,cleanupStatus:'PARTIAL'}",
                "{workspaceTransport:'neko',desktopReady:true,desktopStopped:true,cleanupStatus:'COMPLETE',chromiumStarted:false}",
                "{workspaceTransport:'neko',desktopReady:true,desktopStopped:true,cleanupStatus:'COMPLETE',playwrightLoaded:'true'}"}) {
            fixture(extra);
            assertFalse(new BrowserRuntimeRunner(properties).probe().ready());
        }
    }

    @Test
    void screenshotRemainsCompatibleWithTheExistingHeadlessProbeAndDoesNotRequireNeko() throws Exception {
        var properties = properties();
        properties.setNekoBinary("/missing/optional/neko");
        fixture("{}");
        assertTrue(new BrowserRuntimeRunner(properties).probe().ready());
    }

    @Test
    void rejectsUnsupportedTransportInsteadOfSilentlyProbingTheHeadlessDefault() throws Exception {
        var properties = properties();
        properties.setWorkspaceTransport("unrecognized");
        fixture("{}");
        var result = new BrowserRuntimeRunner(properties).probe();
        assertFalse(result.ready());
        assertEquals("INVALID_WORKSPACE_TRANSPORT", result.reasonCode());
    }

    @Test
    void unsafeFailureDetailsCannotEscapeTheProbeAsPublicReasonCodes() throws Exception {
        var properties = properties();
        for (String detail : new String[]{"synthetic-private-value /private/runtime", "SYNTHETIC_PRIVATE_TOKEN"}) {
            Files.writeString(directory.resolve("worker.mjs"), """
                    console.log(JSON.stringify({status:'ERROR',errorCode:'%s'}));
                    """.formatted(detail));
            var result = new BrowserRuntimeRunner(properties).probe();
            assertFalse(result.ready());
            assertEquals("WORKER_PROTOCOL_ERROR", result.reasonCode());
            assertFalse(result.toString().contains(detail));
        }
    }

    @Test
    void preservesBoundedTransportDependencyFailureCodes() throws Exception {
        var properties = properties();
        properties.setWorkspaceTransport("neko");
        for (String code : new String[]{"NEKO_BINARY_MISSING", "NEKO_CLEANUP_FAILED", "NODE_DEPENDENCY_MISSING", "CHROMIUM_UNAVAILABLE"}) {
            Files.writeString(directory.resolve("worker.mjs"), """
                    console.log(JSON.stringify({status:'ERROR',errorCode:'%s'}));
                    """.formatted(code));
            var result = new BrowserRuntimeRunner(properties).probe();
            assertFalse(result.ready());
            assertEquals(code, result.reasonCode());
        }
    }

    private void fixture(String extra) throws Exception {
        Files.writeString(directory.resolve("worker.mjs"), """
                console.log(JSON.stringify({status:'READY',nodeVersion:process.version,
                  playwrightLoaded:true,midsceneLoaded:true,chromiumStarted:true,durationMs:1,...%s}));
                """.formatted(extra));
    }

    private BrowserRuntimeProperties properties() {
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setNode("node");
        properties.setHome(directory);
        properties.setWorker(directory.resolve("worker.mjs"));
        properties.setArtifacts(directory.resolve("artifacts"));
        return properties;
    }
}
