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

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.context.properties.bind.BindException;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.io.ClassPathResource;
import org.springframework.mock.env.MockEnvironment;

class BrowserRuntimeInstallationTest {
    @TempDir
    Path home;

    private BrowserRuntimeProperties configure(Map<String, String> settings) throws IOException {
        var environment = new MockEnvironment().withProperty("HERTZBEAT_HOME", home.toString());
        settings.forEach(environment::setProperty);
        new YamlPropertySourceLoader().load("shipped", new ClassPathResource("application.yml"))
                .forEach(environment.getPropertySources()::addLast);
        return Binder.get(environment).bind("collector.browser-runtime", Bindable.of(BrowserRuntimeProperties.class)).get();
    }

    @Test
    void resolvesPackagedPathsAndKeepsStateAndPolicySeparate() throws IOException {
        Path root = home.resolve("extracted runtime/browser-runtime");
        var properties = configure(Map.of("HERTZBEAT_BROWSER_RUNTIME_INSTALL_DIR", root.toString(),
                "HERTZBEAT_BROWSER_RECORDING_EGRESS_MODE", "chromium-proxy"));
        String suffix = File.separatorChar == '\\' ? ".exe" : "";
        assertEquals(root.resolve("bin/node" + suffix).toString(), properties.getNode());
        assertEquals(root.resolve("src/worker.mjs"), properties.resolveWorker());
        assertEquals(root.resolve("browsers").toString(), properties.getPlaywrightBrowsersPath());
        assertEquals(root.resolve("bin/target-proxy" + suffix).toString(), properties.getSmokescreenBinary());
        assertEquals(home.resolve("data/browser-runtime/artifacts"), properties.resolveArtifacts());
        assertEquals("", properties.getEgressConfig());
        assertFalse(properties.isEnabled());
        assertFalse(properties.supportsManagedTransport("screenshot"));

        Path policy = home.resolve("executor-policy.json");
        properties.setEgressConfig(policy.toString());
        assertTrue(properties.supportsManagedTransport("screenshot"));
        var child = new HashMap<String, String>();
        BrowserRuntimeRunner.configureWorkspaceEnvironment(child, properties);
        BrowserRuntimeRunner.configureEgressEnvironment(child, properties, true);
        assertEquals(root.resolve("browsers").toString(), child.get("PLAYWRIGHT_BROWSERS_PATH"));
        assertEquals(root.resolve("bin/target-proxy" + suffix).toString(), child.get("HERTZBEAT_BROWSER_SMOKESCREEN_BINARY"));
        assertEquals(policy.toString(), child.get("HERTZBEAT_BROWSER_EGRESS_CONFIG"));
        assertEquals("chromium-proxy", child.get("HERTZBEAT_BROWSER_EGRESS_MODE"));
    }

    @Test
    void explicitPathsWinEvenWhenEqualToSourceInstallationDefaults() throws IOException {
        var root = home.resolve("browser-runtime");
        var overrides = configure(Map.of("HERTZBEAT_BROWSER_RUNTIME_INSTALL_DIR", root.toString(),
                "HERTZBEAT_BROWSER_RECORDING_EGRESS_MODE", "chromium-proxy", "HERTZBEAT_BROWSER_NODE", "node",
                "HERTZBEAT_BROWSER_WORKER", "hertzbeat-browser-runtime/src/worker.mjs",
                "HERTZBEAT_BROWSER_PLAYWRIGHT_CACHE", "0", "HERTZBEAT_BROWSER_SMOKESCREEN_BINARY", home.resolve("proxy").toString()));
        assertEquals("node", overrides.getNode());
        assertEquals(home.resolve("hertzbeat-browser-runtime/src/worker.mjs"), overrides.resolveWorker());
        assertEquals("0", overrides.getPlaywrightBrowsersPath());
        assertEquals(home.resolve("proxy").toString(), overrides.getSmokescreenBinary());
    }

    @Test
    void sourceDefaultsAndTheNamespaceGuestProxyKeepTheirOriginalMeaning() throws IOException {
        var source = configure(Map.of());
        assertEquals("node", source.getNode());
        assertEquals(home.resolve("hertzbeat-browser-runtime/src/worker.mjs"), source.resolveWorker());
        assertEquals("", source.getPlaywrightBrowsersPath());
        assertEquals("disabled", source.getRecordingEgressMode());

        var namespace = configure(Map.of("HERTZBEAT_BROWSER_RUNTIME_INSTALL_DIR", home.resolve("browser-runtime").toString(),
                "HERTZBEAT_BROWSER_RECORDING_EGRESS_MODE", "namespace"));
        assertEquals("", namespace.getSmokescreenBinary());
        assertFalse(namespace.supportsManagedTransport("neko"));
        namespace.setSmokescreenBinary("/guest/bin/smokescreen");
        assertEquals("/guest/bin/smokescreen", namespace.getSmokescreenBinary());
        assertTrue(namespace.supportsManagedTransport("neko"));
    }

    @Test
    void anIncompleteOrUnprotectedInstallationCannotStartEvenWithAnExplicitWorker() throws IOException {
        Path root = Files.createDirectory(home.resolve("browser-runtime"));
        Path worker = Files.writeString(home.resolve("worker.mjs"), "process.exitCode = 1;");
        var properties = configure(Map.of("HERTZBEAT_BROWSER_RUNTIME_INSTALL_DIR", root.toString(),
                "HERTZBEAT_BROWSER_WORKER", worker.toString(), "HERTZBEAT_BROWSER_RUNTIME_ENABLED", "true",
                "HERTZBEAT_BROWSER_NODE", "node"));
        var runner = new BrowserRuntimeRunner(properties);
        assertEquals("BROWSER_EGRESS_CONFIGURATION_INVALID", runner.probe().reasonCode());
        properties.setRecordingEgressMode("chromium-proxy");
        assertEquals("RUNTIME_INSTALLATION_INCOMPLETE", runner.probe().reasonCode());
        Files.writeString(root.resolve("build-materials.json"), "{}");
        assertEquals("BROWSER_EGRESS_CONFIGURATION_INVALID", runner.probe().reasonCode());
        assertFalse(Files.exists(home.resolve("data/browser-runtime/artifacts")));
    }

    @Test
    void installedNamespaceRejectsCallersWithoutAnOwnedBrowserPolicy() throws IOException {
        Path root = Files.createDirectory(home.resolve("browser-runtime"));
        Files.writeString(root.resolve("build-materials.json"), "{}");
        var properties = configure(Map.of("HERTZBEAT_BROWSER_RUNTIME_INSTALL_DIR", root.toString(),
                "HERTZBEAT_BROWSER_RUNTIME_ENABLED", "true", "HERTZBEAT_BROWSER_RECORDING_EGRESS_MODE", "namespace",
                "HERTZBEAT_BROWSER_SMOKESCREEN_BINARY", "/guest/bin/smokescreen"));
        var runner = new BrowserRuntimeRunner(properties);
        String url = "https://example.invalid/";
        assertEquals("DOMAIN_UNVERIFIED", assertThrows(IllegalArgumentException.class,
                () -> runner.openFlow(url, System.currentTimeMillis() + 5000)).getMessage());
        assertEquals("DOMAIN_UNVERIFIED", assertThrows(IllegalArgumentException.class,
                () -> runner.openOperator(Map.of("loginUrl", url))).getMessage());
        assertEquals("BROWSER_EGRESS_REQUIRED", runner.run(1, url, "ready", 1000, () -> false).failureKind());
        assertEquals("BROWSER_EGRESS_REQUIRED", runner.runInspection(1, "fixture", url, List.of(), 1000, () -> false).failureKind());
    }

    @Test
    void rejectsRelativeInstallationRoot() {
        assertThrows(BindException.class, () -> configure(Map.of("HERTZBEAT_BROWSER_RUNTIME_INSTALL_DIR", "browser-runtime")));
    }
}
