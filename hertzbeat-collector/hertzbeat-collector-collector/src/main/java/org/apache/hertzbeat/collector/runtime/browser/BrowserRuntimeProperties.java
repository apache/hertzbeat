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

import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import lombok.Getter;
import lombok.Setter;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** Optional settings for the separately installed Playwright worker. */
@Getter
@Setter
@ConfigurationProperties(prefix = "collector.browser-runtime")
public class BrowserRuntimeProperties {

    private boolean enabled;

    private String node = "";

    private Path home = Path.of(".").toAbsolutePath().normalize();

    private Path installDir;

    private Path worker;

    private Path artifacts = Path.of("data", "browser-runtime", "artifacts");

    private String modelBaseUrl = "";

    private String modelName = "";

    private String modelFamily = "";

    private String modelProtocol = "openai-chat";

    private Path modelApiKeyFile;

    private String playwrightBrowsersPath = "";

    private String adapter = "midscene";

    private int maxConcurrent = 1;

    private int queueCapacity = 20;

    private int maxInteractiveWorkspaces = 2;

    private int maxReplayWorkspaces = 8;

    private int workspaceIdleTimeoutMs = 120_000;

    private Duration directRecordingTimeout = Duration.ofMinutes(30);

    private String workspaceTransport = "screenshot";

    private String directRecordingTransport = "";

    private String recordingEgressMode = "disabled";

    private String smokescreenBinary = "";

    private String egressConfig = "";

    private String nekoBinary = "";

    private String nekoNatIp = "127.0.0.1";

    private String executablePath = "";

    private String nekoHttpPort = "";

    private String nekoMediaPort = "";

    public void setDirectRecordingTimeout(Duration timeout) {
        if (timeout == null || timeout.compareTo(Duration.ofMinutes(1)) < 0 || timeout.compareTo(Duration.ofHours(1)) > 0) {
            throw new IllegalArgumentException("INVALID_DIRECT_RECORDING_TIMEOUT");
        }
        this.directRecordingTimeout = timeout;
    }

    public void setRecordingEgressMode(String mode) {
        if (!"disabled".equals(mode) && !"namespace".equals(mode) && !"chromium-proxy".equals(mode)) {
            throw new IllegalArgumentException("INVALID_RECORDING_EGRESS_MODE");
        }
        recordingEgressMode = mode;
    }

    public void setDirectRecordingTransport(String transport) {
        if (!"".equals(transport) && !"screenshot".equals(transport) && !"neko".equals(transport)) {
            throw new IllegalArgumentException("INVALID_DIRECT_RECORDING_TRANSPORT");
        }
        directRecordingTransport = transport;
    }

    public void setSmokescreenBinary(String binary) {
        if (binary == null || binary.length() > 4096 || binary.chars().anyMatch(Character::isISOControl)) {
            throw new IllegalArgumentException("INVALID_SMOKESCREEN_BINARY");
        }
        smokescreenBinary = binary;
    }

    public boolean managedRecordingEgress() {
        return domainProvider() != null;
    }

    boolean chromiumProxy() {
        return "chromium-proxy".equals(recordingEgressMode);
    }

    boolean requiresDomainBootstrap() {
        return installDir != null || chromiumProxy();
    }

    boolean supportsManagedTransport(String transport) {
        String proxy = getSmokescreenBinary();
        if (proxy.isBlank()) return false;
        if (chromiumProxy()) {
            return "screenshot".equals(workspaceTransport) && "screenshot".equals(transport) && Path.of(proxy).isAbsolute()
                    && !egressConfig.isBlank() && (executablePath == null || executablePath.isBlank());
        }
        return "namespace".equals(recordingEgressMode)
                && ("neko".equals(workspaceTransport) || "screenshot".equals(workspaceTransport));
    }

    String domainProvider() {
        return switch (recordingEgressMode) {
            case "namespace" -> BrowserDomainReply.LINUX_PROVIDER;
            case "chromium-proxy" -> BrowserDomainReply.CHROMIUM_PROXY_PROVIDER;
            default -> null;
        };
    }

    public void setEgressConfig(String path) {
        if (path == null || path.length() > 4096 || path.chars().anyMatch(Character::isISOControl)
                || !path.isEmpty() && !Path.of(path).isAbsolute()) throw new IllegalArgumentException("INVALID_EGRESS_CONFIG");
        egressConfig = path;
    }

    public void setInstallDir(Path directory) {
        if (directory == null || directory.toString().isEmpty()) {
            installDir = null;
            return;
        }
        if (!directory.isAbsolute()) throw new IllegalArgumentException("INVALID_BROWSER_RUNTIME_INSTALL_DIR");
        installDir = directory.normalize();
    }

    public String getNode() {
        if (node != null && !node.isEmpty()) return node;
        return installDir == null ? "node" : installedExecutable("node");
    }

    public Path getWorker() {
        if (worker != null && !worker.toString().isEmpty()) return worker;
        return installDir == null ? Path.of("hertzbeat-browser-runtime", "src", "worker.mjs") : installDir.resolve("src/worker.mjs");
    }

    public String getPlaywrightBrowsersPath() {
        return installDir != null && playwrightBrowsersPath.isEmpty() ? installDir.resolve("browsers").toString() : playwrightBrowsersPath;
    }

    public String getSmokescreenBinary() {
        // The namespace transport uses its separately configured guest executable.
        return installDir != null && chromiumProxy() && smokescreenBinary.isEmpty() ? installedExecutable("target-proxy") : smokescreenBinary;
    }

    private String installedExecutable(String name) {
        return installDir.resolve("bin").resolve(File.separatorChar == '\\' ? name + ".exe" : name).toString();
    }

    public Path resolveWorker() {
        return resolve(getWorker());
    }

    String workerProblem(Path entryPoint) {
        if (installDir != null) {
            if (!managedRecordingEgress()) return "BROWSER_EGRESS_CONFIGURATION_INVALID";
            if (!Files.isRegularFile(installDir.resolve("build-materials.json"))) return "RUNTIME_INSTALLATION_INCOMPLETE";
        }
        return Files.isRegularFile(entryPoint) ? null : "WORKER_MISSING";
    }

    public Path resolveArtifacts() {
        return resolve(artifacts);
    }

    private Path resolve(Path path) {
        Path candidate = path.isAbsolute() ? path : home.resolve(path);
        return candidate.toAbsolutePath().normalize();
    }
}
