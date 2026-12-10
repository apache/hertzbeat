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
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class BrowserRuntimeEgressProbeTest {
    @TempDir Path directory;

    @Test
    void namespaceCannotAcceptLegacyReadyWithoutTheConfiguredEgressProof() throws Exception {
        fixture("{}");
        var result = new BrowserRuntimeRunner(namespace()).probe();
        assertFalse(result.ready());
        assertEquals("BROWSER_EGRESS_UNVERIFIED", result.reasonCode());
    }

    @Test
    void namespaceRequiresExactProofAndCompleteDesktopCleanup() throws Exception {
        for (String extra : new String[]{
                "{egressMode:'namespace',egressReady:true}",
                "{egressMode:'disabled',egressReady:true,egressStopped:true}",
                "{egressMode:'namespace',egressReady:false,egressStopped:true}",
                "{egressMode:'namespace',egressReady:'true',egressStopped:true}",
                "{egressMode:'namespace',egressReady:true,egressStopped:false}",
                "{egressMode:'namespace',egressReady:true,egressStopped:'true'}",
                "{egressMode:'namespace',egressReady:true,egressStopped:true,cleanupStatus:'PARTIAL'}",
                "{egressMode:'namespace',egressReady:true,egressStopped:true,desktopStopped:false}"}) {
            fixture(extra);
            var result = new BrowserRuntimeRunner(namespace()).probe();
            assertFalse(result.ready(), extra);
            assertTrue(Set.of("BROWSER_EGRESS_UNVERIFIED", "NEKO_TRANSPORT_UNVERIFIED").contains(result.reasonCode()));
        }
    }

    @Test
    void onlyTrustedOperatorConfigurationReachesTheProbeWithoutModelSecretsOrHostBinaryChecks() throws Exception {
        var properties = namespace();
        properties.setModelBaseUrl("https://synthetic-model.invalid");
        properties.setModelName("synthetic-private-model");
        properties.setModelApiKeyFile(directory.resolve("must-not-read-model-key"));
        Files.writeString(directory.resolve("worker.mjs"), """
                const ready=process.argv.includes('--probe')
                  && process.env.HERTZBEAT_BROWSER_EGRESS_MODE==='namespace'
                  && process.env.HERTZBEAT_BROWSER_SMOKESCREEN_BINARY==='/guest/toolchain/smokescreen'
                  && process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT==='neko'
                  && !Object.keys(process.env).some(key=>key.startsWith('MIDSCENE_'));
                console.log(JSON.stringify({status:ready?'READY':'ERROR',errorCode:'BROWSER_EGRESS_CONFIGURATION_INVALID',
                  workspaceTransport:'neko',desktopReady:true,desktopStopped:true,cleanupStatus:'COMPLETE',
                  playwrightLoaded:true,midsceneLoaded:true,chromiumStarted:true,durationMs:1,
                  egressMode:'namespace',egressReady:true,egressStopped:true}));
                """);
        var result = new BrowserRuntimeRunner(properties).probe();
        assertTrue(result.ready());
        assertEquals("READY", result.reasonCode());
        assertFalse(result.toString().contains("/guest/"));
        assertFalse(result.toString().contains("synthetic-private-model"));
    }

    @Test
    void disabledRetainsTheExistingProbeShapeAndDoesNotRequireTheOptionalExternalBinary() throws Exception {
        var properties = properties();
        properties.setSmokescreenBinary("/missing/optional/guest-binary");
        fixture("{}");
        assertTrue(new BrowserRuntimeRunner(properties).probe().ready());
    }

    @Test
    void namespaceDependenciesUseBoundedCodesWithoutExposingPrivateFailureDetails() throws Exception {
        for (String code : new String[]{"BROWSER_EGRESS_CONFIGURATION_INVALID", "BROWSER_EGRESS_UNSUPPORTED_PLATFORM",
                "BROWSER_EGRESS_PROXY_MISSING", "BROWSER_EGRESS_TOOL_MISSING", "BROWSER_EGRESS_CHROMIUM_MISSING",
                "BROWSER_EGRESS_REQUIRED", "BROWSER_EGRESS_LAUNCH_FAILED", "BROWSER_EGRESS_UNVERIFIED", "BROWSER_EGRESS_CLEANUP_FAILED"}) {
            error(code);
            var result = new BrowserRuntimeRunner(namespace()).probe();
            assertFalse(result.ready());
            assertEquals(code, result.reasonCode());
        }
        error("BROWSER_EGRESS_LAUNCH_FAILED /synthetic-private/guest");
        var result = new BrowserRuntimeRunner(namespace()).probe();
        assertEquals("WORKER_PROTOCOL_ERROR", result.reasonCode());
        assertFalse(result.toString().contains("synthetic-private"));
        error("BROWSER_EGRESS_UNVERIFIED");
        assertEquals("WORKER_PROTOCOL_ERROR", new BrowserRuntimeRunner(properties()).probe().reasonCode());
    }

    @Test
    void screenshotProbeRequiresItsOwnTransportAndNamespaceProof() throws Exception {
        var properties = namespace();
        properties.setWorkspaceTransport("screenshot");
        String receipt = "{workspaceTransport:'screenshot',chromiumSandbox:true,egressMode:'namespace',egressReady:true,egressStopped:true}";
        fixture(receipt, false);
        assertTrue(new BrowserRuntimeRunner(properties).probe().ready());
        for (String invalid : new String[]{receipt.replace("egressReady:true", "egressReady:false"),
                receipt.replace("egressStopped:true", "egressStopped:'true'"), receipt.replace("chromiumSandbox:true", "chromiumSandbox:false"),
                receipt.replace("'namespace'", "'disabled'"), receipt.replace("'screenshot'", "'neko'")}) {
            fixture(invalid, false);
            assertEquals("BROWSER_EGRESS_UNVERIFIED", new BrowserRuntimeRunner(properties).probe().reasonCode());
        }
        properties.setSmokescreenBinary("");
        assertEquals("BROWSER_EGRESS_CONFIGURATION_INVALID", new BrowserRuntimeRunner(properties).probe().reasonCode());
    }

    @Test
    void portableProbeRequiresItsExactModeSandboxAndCompleteCleanup() throws Exception {
        var properties = properties();
        properties.setRecordingEgressMode("chromium-proxy");
        properties.setSmokescreenBinary(directory.toRealPath().resolve("fixture-proxy").toString());
        properties.setEgressConfig(directory.toRealPath().resolve("fixture-policy.json").toString());
        var runner = new BrowserRuntimeRunner(properties);
        String receipt = "{workspaceTransport:process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT,chromiumSandbox:true,"
                + "egressMode:process.env.HERTZBEAT_BROWSER_EGRESS_MODE,egressReady:true,egressStopped:true}";
        fixture(receipt, false);
        Files.writeString(directory.resolve("worker.mjs"), """
                import {fileURLToPath} from 'node:url';
                const sibling = name => fileURLToPath(new URL(name, import.meta.url));
                if (process.env.HERTZBEAT_BROWSER_SMOKESCREEN_BINARY !== sibling('./fixture-proxy')
                    || process.env.HERTZBEAT_BROWSER_EGRESS_CONFIG !== sibling('./fixture-policy.json')) throw Error('Portable configuration');
                """ + Files.readString(directory.resolve("worker.mjs")));
        assertTrue(runner.probe().ready());
        for (String invalid : new String[]{receipt.replace("process.env.HERTZBEAT_BROWSER_EGRESS_MODE", "'namespace'"),
                receipt.replace("chromiumSandbox:true", "chromiumSandbox:false"), receipt.replace("egressReady:true", "egressReady:'true'"),
                receipt.replace("egressStopped:true", "egressStopped:false"), receipt.replace("egressStopped:true", "egressStopped:true,cleanupStatus:'PARTIAL'"),
                receipt.replace("process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT", "'neko'")}) {
            fixture(invalid, false);
            assertEquals("BROWSER_EGRESS_UNVERIFIED", runner.probe().reasonCode());
        }
        properties.setSmokescreenBinary("");
        assertEquals("BROWSER_EGRESS_CONFIGURATION_INVALID", runner.probe().reasonCode());
        properties.setSmokescreenBinary(directory.toRealPath().resolve("fixture-proxy").toString());
        properties.setEgressConfig("");
        assertEquals("BROWSER_EGRESS_CONFIGURATION_INVALID", runner.probe().reasonCode());
        properties.setEgressConfig(directory.toRealPath().resolve("fixture-policy.json").toString());
        properties.setExecutablePath("custom-chromium");
        assertEquals("BROWSER_EGRESS_CONFIGURATION_INVALID", runner.probe().reasonCode());
        properties.setExecutablePath("");
        properties.setWorkspaceTransport("neko");
        assertEquals("BROWSER_EGRESS_CONFIGURATION_INVALID", runner.probe().reasonCode());
    }

    @Test
    void portableStandaloneRequestsFailBeforeModelOrWorkerAccess() {
        var properties = properties();
        properties.setRecordingEgressMode("chromium-proxy");
        properties.setModelApiKeyFile(directory.resolve("absent-fixture-key"));
        var runner = new BrowserRuntimeRunner(properties);
        assertEquals("BROWSER_EGRESS_REQUIRED", runner.run(1, "https://example.test/", "Fixture", 2000, () -> false).failureKind());
        assertEquals("BROWSER_EGRESS_REQUIRED", runner.runInspection(1, java.util.UUID.randomUUID().toString(), "https://example.test/",
                java.util.List.of(), 2000, () -> false).failureKind());
    }

    @Test
    void namespaceRequiresAnExplicitTransportAndBinaryConfiguration() throws Exception {
        fixture("{egressMode:'namespace',egressReady:true,egressStopped:true}");
        var properties = namespace();
        properties.setWorkspaceTransport("unknown");
        assertEquals("BROWSER_EGRESS_CONFIGURATION_INVALID", new BrowserRuntimeRunner(properties).probe().reasonCode());
        properties.setWorkspaceTransport("neko");
        properties.setSmokescreenBinary("");
        assertEquals("BROWSER_EGRESS_CONFIGURATION_INVALID", new BrowserRuntimeRunner(properties).probe().reasonCode());
    }

    private void error(String code) throws Exception {
        Files.writeString(directory.resolve("worker.mjs"), "console.log(JSON.stringify({status:'ERROR',errorCode:'" + code + "'}));");
    }

    private void fixture(String extra) throws Exception {
        fixture(extra, true);
    }

    private void fixture(String extra, boolean desktop) throws Exception {
        Files.writeString(directory.resolve("worker.mjs"), """
                console.log(JSON.stringify({status:'READY',nodeVersion:process.version,
                  ...%s,cleanupStatus:'COMPLETE',
                  playwrightLoaded:true,midsceneLoaded:true,chromiumStarted:true,durationMs:1,...%s}));
                """.formatted(desktop ? "{workspaceTransport:'neko',desktopReady:true,desktopStopped:true}" : "{}", extra));
    }

    private BrowserRuntimeProperties namespace() {
        var properties = properties();
        properties.setRecordingEgressMode("namespace");
        properties.setSmokescreenBinary("/guest/toolchain/smokescreen");
        properties.setWorkspaceTransport("neko");
        return properties;
    }

    private BrowserRuntimeProperties properties() {
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(directory);
        properties.setWorker(directory.resolve("worker.mjs"));
        properties.setArtifacts(directory.resolve("artifacts"));
        return properties;
    }
}
