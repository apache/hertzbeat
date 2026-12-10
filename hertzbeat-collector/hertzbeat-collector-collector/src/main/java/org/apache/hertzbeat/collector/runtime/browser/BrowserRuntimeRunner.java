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

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;

/** Launches a fresh, constrained worker process per check. */
@Slf4j
public class BrowserRuntimeRunner {

    private static final Gson GSON = new Gson();
    private static final int MAX_RESULT_BYTES = 64 * 1024;
    private static final int MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;
    private static final long MAX_ARTIFACT_BYTES = 32L * 1024 * 1024;
    private static final Duration ARTIFACT_RETENTION = Duration.ofDays(7);
    private static final long CLEANUP_SECONDS = 3;
    private static final java.util.Set<String> PROBE_FAILURE_CODES = java.util.Set.of("NEKO_UNSUPPORTED_PLATFORM", "NEKO_BINARY_MISSING",
            "NEKO_XVFB_MISSING", "NEKO_XAUTH_MISSING", "NEKO_XCLIP_MISSING", "NEKO_CONFIGURATION_INVALID", "NEKO_START_FAILED",
            "NEKO_CLEANUP_FAILED", "NODE_VERSION_UNSUPPORTED", "NODE_DEPENDENCY_MISSING", "CHROMIUM_UNAVAILABLE", "RUNTIME_START_FAILED");
    private static final java.util.Set<String> EGRESS_PROBE_FAILURE_CODES = java.util.Set.of("BROWSER_EGRESS_CONFIGURATION_INVALID",
            "BROWSER_EGRESS_UNSUPPORTED_PLATFORM", "BROWSER_EGRESS_PROXY_MISSING", "BROWSER_EGRESS_TOOL_MISSING",
            "BROWSER_EGRESS_CHROMIUM_MISSING", "BROWSER_EGRESS_REQUIRED", "BROWSER_EGRESS_LAUNCH_FAILED",
            "BROWSER_EGRESS_UNVERIFIED", "BROWSER_EGRESS_CLEANUP_FAILED", "BROWSER_EGRESS_OPERATOR_CONFIG_REQUIRED",
            "BROWSER_EGRESS_OPERATOR_CONFIG_INVALID", "BROWSER_EGRESS_NATIVE_PROTOCOL_REQUIRED");

    private final BrowserRuntimeProperties properties;
    private final String bedrockIamPolicy;
    private final Set<Process> awaitingCleanup = ConcurrentHashMap.newKeySet();
    private final BrowserWorkspaceSlots interactiveWorkspaces;
    private final BrowserWorkspaceSlots replayWorkspaces;

    public BrowserRuntimeRunner(BrowserRuntimeProperties properties) {
        this(properties, null);
    }

    BrowserRuntimeRunner(BrowserRuntimeProperties properties, String bedrockIamPolicy) {
        this.properties = properties;
        this.bedrockIamPolicy = bedrockIamPolicy;
        interactiveWorkspaces = new BrowserWorkspaceSlots(properties.getMaxInteractiveWorkspaces());
        replayWorkspaces = new BrowserWorkspaceSlots(properties.getMaxReplayWorkspaces());
    }

    void configureBedrockEnvironment(Map<String, String> environment) {
        environment.remove("HERTZBEAT_BEDROCK_IAM_POLICY");
        environment.remove("HERTZBEAT_MODEL_OWNER");
        environment.remove("HERTZBEAT_MODEL_WORKSPACE");
        if (bedrockIamPolicy != null) environment.put("HERTZBEAT_BEDROCK_IAM_POLICY", bedrockIamPolicy);
    }

    @PostConstruct
    void logReadiness() {
        RuntimeStatus status = runtimeStatus("in-process");
        log.info("Browser runtime readiness: adapter={}, enabled={}, workerPresent={}, nodeAvailable={}",
                status.adapter(), status.enabled(), status.workerPresent(), status.nodeAvailable());
    }

    /** Non-secret process readiness for diagnostics; never reads the model configuration file or key. */
    public RuntimeStatus runtimeStatus(String collectorIdentity) {
        boolean workerPresent = Files.isRegularFile(properties.resolveWorker());
        boolean nodeAvailable = executableAvailable(properties.getNode());
        Path modelSnapshot = properties.getHome().resolve("data/browser-runtime/model-config.json");
        return new RuntimeStatus(collectorIdentity, properties.getAdapter(), properties.isEnabled(), workerPresent,
                nodeAvailable, Files.isRegularFile(modelSnapshot));
    }

    private static boolean executableAvailable(String command) {
        if (command == null || command.isBlank()) return false;
        Path executable = Path.of(command);
        if (executable.isAbsolute()) return Files.isExecutable(executable);
        String path = System.getenv("PATH");
        if (path == null) return false;
        return Arrays.stream(path.split(java.io.File.pathSeparator))
                .map(Path::of).map(directory -> directory.resolve(command)).anyMatch(Files::isExecutable);
    }

    /** Non-secret view of the worker process configuration. */
    public record RuntimeStatus(String collectorIdentity, String adapter, boolean enabled, boolean workerPresent,
                                boolean nodeAvailable, boolean modelSnapshotPresent) { }

    /** Tests the configured transport without a target page or model request. */
    public RuntimeProbe probe() {
        return probe(properties.getWorkspaceTransport());
    }

    String workspaceTransport(boolean directRecording) {
        if (directRecording && properties.managedRecordingEgress() && !properties.getDirectRecordingTransport().isEmpty()) {
            return properties.getDirectRecordingTransport();
        }
        return properties.getWorkspaceTransport();
    }

    RuntimeProbe probe(String transport) {
        if (!properties.isEnabled()) return RuntimeProbe.failed("RUNTIME_DISABLED", properties.getAdapter());
        String workerProblem = properties.workerProblem(properties.resolveWorker());
        if (workerProblem != null) return RuntimeProbe.failed(workerProblem, properties.getAdapter());
        if (!executableAvailable(properties.getNode())) {
            return RuntimeProbe.failed("NODE_MISSING", properties.getAdapter());
        }
        boolean managed = properties.managedRecordingEgress();
        if (managed && !properties.supportsManagedTransport(transport)) {
            return RuntimeProbe.failed("BROWSER_EGRESS_CONFIGURATION_INVALID", properties.getAdapter());
        }
        Path probeDirectory = null;
        Process process = null;
        try {
            Path artifacts = properties.resolveArtifacts();
            Files.createDirectories(artifacts);
            probeDirectory = Files.createTempDirectory(artifacts, ".runtime-probe-");
            setPrivatePermissions(probeDirectory, true);
            Path output = probeDirectory.resolve("result.json");
            ProcessBuilder builder = new ProcessBuilder(properties.getNode(), properties.resolveWorker().toString(), "--probe");
            builder.redirectError(ProcessBuilder.Redirect.DISCARD);
            builder.redirectOutput(output.toFile());
            Map<String, String> environment = builder.environment();
            environment.clear();
            copyEnvironment(environment, "PATH", "TMPDIR", "TEMP", "LANG", "LC_ALL",
                    "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "NODE_USE_ENV_PROXY");
            environment.put("HOME", probeDirectory.toString());
            transport = configureWorkspaceEnvironment(environment, properties, transport);
            configureEgressEnvironment(environment, properties, managed);
            process = startWorker(builder);
            if (!process.waitFor(managed ? 30 : 20, TimeUnit.SECONDS)) {
                stopWorker(process);
                return RuntimeProbe.failed("WORKER_START_TIMEOUT", properties.getAdapter());
            }
            if (!Files.isRegularFile(output) || Files.size(output) > 8 * 1024) {
                return RuntimeProbe.failed("WORKER_PROTOCOL_ERROR", properties.getAdapter());
            }
            JsonObject result = GSON.fromJson(Files.readString(output, StandardCharsets.UTF_8), JsonObject.class);
            if (process.exitValue() != 0 || result == null || !"READY".equals(jsonString(result, "status"))) {
                String errorCode = result == null ? "WORKER_PROTOCOL_ERROR" : jsonString(result, "errorCode");
                if (errorCode.isBlank()) errorCode = "RUNTIME_START_FAILED";
                if (!PROBE_FAILURE_CODES.contains(errorCode) && !(managed && EGRESS_PROBE_FAILURE_CODES.contains(errorCode))) {
                    errorCode = "WORKER_PROTOCOL_ERROR";
                }
                return RuntimeProbe.failed(errorCode, properties.getAdapter());
            }
            if ("neko".equals(transport) && (!"neko".equals(jsonString(result, "workspaceTransport"))
                    || !probeBoolean(result, "desktopReady") || !probeBoolean(result, "desktopStopped")
                    || !probeBoolean(result, "playwrightLoaded") || !probeBoolean(result, "midsceneLoaded")
                    || !probeBoolean(result, "chromiumStarted")
                    || !"COMPLETE".equals(jsonString(result, "cleanupStatus")))) {
                return RuntimeProbe.failed("NEKO_TRANSPORT_UNVERIFIED", properties.getAdapter());
            }
            if (managed && "screenshot".equals(transport) && (!transport.equals(jsonString(result, "workspaceTransport"))
                    || !probeBoolean(result, "chromiumStarted") || !probeBoolean(result, "chromiumSandbox")
                    || !probeBoolean(result, "playwrightLoaded") || !probeBoolean(result, "midsceneLoaded"))) {
                return RuntimeProbe.failed("BROWSER_EGRESS_UNVERIFIED", properties.getAdapter());
            }
            if (managed && (!properties.getRecordingEgressMode().equals(jsonString(result, "egressMode")) || !probeBoolean(result, "egressReady")
                    || !probeBoolean(result, "egressStopped") || !"COMPLETE".equals(jsonString(result, "cleanupStatus")))) {
                return RuntimeProbe.failed("BROWSER_EGRESS_UNVERIFIED", properties.getAdapter());
            }
            return new RuntimeProbe(true, "READY", properties.getAdapter(), jsonString(result, "nodeVersion"),
                    result.has("playwrightLoaded") && result.get("playwrightLoaded").getAsBoolean(),
                    result.has("midsceneLoaded") && result.get("midsceneLoaded").getAsBoolean(),
                    result.has("chromiumStarted") && result.get("chromiumStarted").getAsBoolean(),
                    result.has("durationMs") ? result.get("durationMs").getAsLong() : null);
        } catch (InterruptedException interrupted) {
            if (process != null) stopWorker(process);
            Thread.currentThread().interrupt();
            return RuntimeProbe.failed("PROBE_INTERRUPTED", properties.getAdapter());
        } catch (IllegalArgumentException invalid) {
            if (process != null) stopWorker(process);
            String code = invalid.getMessage();
            return RuntimeProbe.failed(java.util.Set.of("INVALID_WORKSPACE_TRANSPORT", "INVALID_WORKSPACE_IDLE").contains(code == null ? "" : code)
                    ? code : "WORKER_PROTOCOL_ERROR", properties.getAdapter());
        } catch (Exception unavailable) {
            if (process != null) stopWorker(process);
            log.warn("Browser runtime readiness probe failed ({}).", unavailable.getClass().getSimpleName());
            return RuntimeProbe.failed(unavailable instanceof CleanupPendingException ? "RUNTIME_CLEANUP_UNCONFIRMED" : "RUNTIME_START_FAILED",
                    properties.getAdapter());
        } finally {
            if (probeDirectory != null) {
                try (var files = Files.walk(probeDirectory)) {
                    for (Path path : files.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
                } catch (IOException ignored) {
                    log.warn("Could not remove browser runtime probe files.");
                }
            }
        }
    }

    private static boolean probeBoolean(JsonObject value, String key) {
        return value.has(key) && value.get(key).isJsonPrimitive() && value.getAsJsonPrimitive(key).isBoolean()
                && value.get(key).getAsBoolean();
    }

    static void configureEgressEnvironment(Map<String, String> environment, BrowserRuntimeProperties properties, boolean managed) {
        String mode = managed ? properties.getRecordingEgressMode() : "disabled";
        environment.put("HERTZBEAT_BROWSER_EGRESS_MODE", mode);
        if (managed) environment.put("HERTZBEAT_BROWSER_SMOKESCREEN_BINARY", properties.getSmokescreenBinary());
    }

    static String configureWorkspaceEnvironment(Map<String, String> environment, BrowserRuntimeProperties properties) {
        return configureWorkspaceEnvironment(environment, properties, properties.getWorkspaceTransport());
    }

    static String configureWorkspaceEnvironment(Map<String, String> environment, BrowserRuntimeProperties properties, String transport) {
        if (transport == null || transport.isBlank()) transport = "screenshot";
        if (!java.util.Set.of("screenshot", "neko").contains(transport)) throw new IllegalArgumentException("INVALID_WORKSPACE_TRANSPORT");
        int idleMs = properties.getWorkspaceIdleTimeoutMs();
        if (idleMs < 1000 || idleMs > 300_000) throw new IllegalArgumentException("INVALID_WORKSPACE_IDLE");
        environment.put("HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT", transport);
        environment.put("HERTZBEAT_BROWSER_WORKSPACE_IDLE_MS", String.valueOf(idleMs));
        setIfPresent(environment, "HERTZBEAT_BROWSER_ADAPTER", properties.getAdapter());
        setIfPresent(environment, "PLAYWRIGHT_BROWSERS_PATH", properties.getPlaywrightBrowsersPath());
        setIfPresent(environment, "HERTZBEAT_BROWSER_NEKO_BINARY", properties.getNekoBinary());
        setIfPresent(environment, "HERTZBEAT_BROWSER_NEKO_NAT_IP", properties.getNekoNatIp());
        setIfPresent(environment, "HERTZBEAT_BROWSER_EXECUTABLE_PATH", properties.getExecutablePath());
        setIfPresent(environment, "HERTZBEAT_BROWSER_NEKO_HTTP_PORT", properties.getNekoHttpPort());
        setIfPresent(environment, "HERTZBEAT_BROWSER_NEKO_MEDIA_PORT", properties.getNekoMediaPort());
        setIfPresent(environment, "HERTZBEAT_BROWSER_EGRESS_CONFIG", properties.getEgressConfig());
        return transport;
    }

    /** Non-secret result of one local runtime startup probe. */
    public record RuntimeProbe(boolean ready, String reasonCode, String adapter, String nodeVersion,
                               boolean playwrightLoaded, boolean midsceneLoaded, boolean chromiumStarted,
                               Long durationMs) {
        private static RuntimeProbe failed(String reasonCode, String adapter) {
            return new RuntimeProbe(false, reasonCode, adapter, null, false, false, false, null);
        }
    }

    /** Executes a typed inspection using the same worker, model snapshot, and browser policy as this Collector. */
    public BrowserVisualResult runInspection(long taskId, String runId, String targetUrl,
                                             List<BrowserInspectionStep> steps, long timeoutMs,
                                             java.util.function.BooleanSupplier cancelled) {
        return runInspection(taskId, runId, targetUrl, steps, null, timeoutMs, cancelled);
    }

    public BrowserVisualResult runInspection(long taskId, String runId, String targetUrl,
                                             List<BrowserInspectionStep> steps, BrowserInspectionLogin login,
                                             long timeoutMs, java.util.function.BooleanSupplier cancelled) {
        return runInspection(taskId, runId, targetUrl, steps, login, null, timeoutMs, cancelled);
    }

    /** Explicit immutable model profile; new workflow execution never merges it with local/environment settings. */
    public BrowserVisualResult runInspection(long taskId, String runId, String targetUrl,
                                             List<BrowserInspectionStep> steps, BrowserInspectionLogin login,
                                             ModelSnapshot model, long timeoutMs,
                                             java.util.function.BooleanSupplier cancelled) {
        return runInspection(taskId, runId, targetUrl, steps, login, null, model, timeoutMs, cancelled);
    }

    public BrowserVisualResult runInspection(long taskId, String runId, String targetUrl,
                                             List<BrowserInspectionStep> steps, BrowserInspectionLogin login,
                                             BrowserInspectionSession session, ModelSnapshot model, long timeoutMs,
                                             java.util.function.BooleanSupplier cancelled) {
        return runInspection(taskId, runId, targetUrl, steps, login, session, model, null, timeoutMs, cancelled);
    }

    public BrowserVisualResult runInspection(long taskId, String runId, String targetUrl,
                                             List<BrowserInspectionStep> steps, BrowserInspectionLogin login,
                                             BrowserInspectionSession session, ModelSnapshot model, BrowserInspectionCache cache,
                                             long timeoutMs, java.util.function.BooleanSupplier cancelled) {
        return runInspection(taskId, runId, targetUrl, steps, login, session, model, cache, null, timeoutMs, cancelled);
    }

    public BrowserVisualResult runInspection(long taskId, String runId, String targetUrl,
                                             List<BrowserInspectionStep> steps, BrowserInspectionLogin login,
                                             BrowserInspectionSession session, ModelSnapshot model, BrowserInspectionCache cache,
                                             String replayProfile, long timeoutMs, java.util.function.BooleanSupplier cancelled) {
        long started = System.nanoTime();
        String executionMode = "midscene".equals(properties.getAdapter()) ? "REAL_MODEL" : "DETERMINISTIC_TEST";
        String artifactRunId = taskId + "-" + runId.replace("-", "");
        String stage = "PRECHECK";
        Process process = null;
        BrowserLoginChannel loginChannel = null;
        Path outputFile = null;
        Path artifactDirectory = properties.resolveArtifacts().resolve(String.valueOf(taskId));
        String configRevision = "unresolved";
        try {
            if (cancelled.getAsBoolean() || Thread.currentThread().isInterrupted()) {
                return stoppedInspection(null, runId, "RUNTIME_CANCELLED", "CANCELLED", started, executionMode,
                        configRevision, taskId, outputFile);
            }
            if (!properties.isEnabled()) return inspectionFailure(runId, "RUNTIME_DISABLED", stage, started, executionMode);
            if (properties.requiresDomainBootstrap()) return inspectionFailure(runId, "BROWSER_EGRESS_REQUIRED", stage, started, executionMode);
            String workerProblem = properties.workerProblem(properties.resolveWorker());
            if (workerProblem != null) return inspectionFailure(runId, workerProblem, stage, started, executionMode);
            if (!executableAvailable(properties.getNode())) {
                return inspectionFailure(runId, "NODE_MISSING", stage, started, executionMode);
            }
            if (targetUrl == null || targetUrl.isBlank()) {
                return inspectionFailure(runId, "INVALID_TARGET_URL", stage, started, executionMode);
            }
            URI target;
            try {
                target = URI.create(targetUrl.trim());
                if (target.getScheme() == null) target = URI.create("https://" + targetUrl.trim());
            } catch (IllegalArgumentException invalidUrl) {
                return inspectionFailure(runId, "INVALID_TARGET_URL", stage, started, executionMode);
            }
            if ((!"http".equalsIgnoreCase(target.getScheme()) && !"https".equalsIgnoreCase(target.getScheme()))
                    || target.getHost() == null || target.getUserInfo() != null) {
                return inspectionFailure(runId, "INVALID_TARGET_URL", stage, started, executionMode);
            }
            try { BrowserReplayProfile.require(replayProfile); }
            catch (IllegalArgumentException invalidProfile) { return inspectionFailure(runId, "INVALID_REPLAY_PROFILE", stage, started, executionMode); }
            String initialOrigin = BrowserRecordingOrigin.fromTargetUrl(target.toASCIIString());
            if (timeoutMs < 1_000 || timeoutMs > 120_000 || steps == null || steps.isEmpty() || steps.size() > BrowserInspectionStep.MAX_STEPS
                    || steps.stream().anyMatch(step -> !BrowserSemanticSteps.valid(step))) {
                return inspectionFailure(runId, "INVALID_INSPECTION_STEPS", stage, started, executionMode);
            }
            if (steps.stream().anyMatch(step -> !BrowserSemanticSteps.replaySupported(step, initialOrigin, replayProfile))) {
                return inspectionFailure(runId, "BROWSER_REPLAY_UNSUPPORTED", stage, started, executionMode);
            }
            if (model == null && "bedrock-chat-completions-sigv4".equals(properties.getModelProtocol())) {
                return inspectionFailure(runId, "MODEL_NOT_CONFIGURED", stage, started, executionMode);
            }
            boolean iam = model != null && "bedrock-chat-completions-sigv4".equals(model.protocol());
            if (iam && (bedrockIamPolicy == null || model.owner() == null || model.workspace() == null)) {
                return inspectionFailure(runId, "MODEL_NOT_CONFIGURED", stage, started, executionMode);
            }
            RuntimeModelConfig modelConfig = model == null ? runtimeModelConfiguration()
                    : new RuntimeModelConfig(model.baseUrl(), model.modelName(), model.modelFamily(),
                            model.apiKey() == null ? "" : model.apiKey(), null,
                            iam || model.apiKey() != null && !model.apiKey().isBlank(), model.revision());
            configRevision = modelConfig.revision();
            if ("midscene".equals(properties.getAdapter()) && (modelConfig.baseUrl().isBlank()
                    || modelConfig.modelName().isBlank() || modelConfig.modelFamily().isBlank()
                    || !modelConfig.keyConfigured())) {
                return inspectionFailure(runId, "MODEL_NOT_CONFIGURED", stage, started, executionMode, configRevision);
            }
            Files.createDirectories(artifactDirectory);
            setPrivatePermissions(artifactDirectory, true);
            pruneArtifacts(properties.resolveArtifacts());
            Path isolatedHome = properties.resolveArtifacts().resolve(".runtime-home");
            Files.createDirectories(isolatedHome);
            setPrivatePermissions(isolatedHome, true);
            outputFile = Files.createTempFile(artifactDirectory, ".run-", ".json");
            setPrivatePermissions(outputFile, false);
            var serializedSteps = steps.stream().map(GSON::toJsonTree).toList();
            Map<String, Object> task = new java.util.HashMap<>();
            task.put("id", String.valueOf(taskId));
            task.put("url", target.toASCIIString());
            task.put("steps", serializedSteps);
            if (replayProfile != null) task.put("replayProfile", replayProfile);
            if (cache != null && login == null && session == null && steps.stream().noneMatch(step -> "input".equals(step.type()))) {
                task.put("cache", Map.of("mode", "read-only-locators", "workflowRef", cache.workflowRef(), "nodeId", cache.nodeId()));
            }
            String releaseToken = UUID.randomUUID().toString();
            if (login != null) {
                JsonObject descriptor = GSON.toJsonTree(login).getAsJsonObject();
                if (login.deferred()) {
                    descriptor.addProperty("deferred", true);
                    descriptor.addProperty("releaseToken", releaseToken);
                }
                task.put("login", descriptor);
            }
            if (session != null) task.put("session", session.descriptor(releaseToken));
            Map<String, Object> request = Map.of("protocolVersion", 2, "runId", runId,
                    "configRevision", configRevision, "timeoutMs", timeoutMs,
                    "task", task);
            ProcessBuilder builder = new ProcessBuilder(properties.getNode(), properties.resolveWorker().toString());
            builder.redirectError(session != null || login != null && login.deferred() ? ProcessBuilder.Redirect.PIPE : ProcessBuilder.Redirect.DISCARD);
            builder.redirectOutput(outputFile.toFile());
            Map<String, String> environment = builder.environment();
            environment.clear();
            copyEnvironment(environment, "PATH", "TMPDIR", "TEMP", "LANG", "LC_ALL",
                    "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "NODE_USE_ENV_PROXY");
            if (environment.keySet().stream().anyMatch(name -> "HTTP_PROXY".equalsIgnoreCase(name)
                    || "HTTPS_PROXY".equalsIgnoreCase(name))) {
                environment.putIfAbsent("NODE_USE_ENV_PROXY", "1");
            }
            environment.put("HOME", isolatedHome.toString());
            setIfPresent(environment, "PLAYWRIGHT_BROWSERS_PATH", properties.getPlaywrightBrowsersPath());
            environment.put("HERTZBEAT_BROWSER_ARTIFACT_DIR", artifactDirectory.toString());
            environment.put("HERTZBEAT_BROWSER_ADAPTER", properties.getAdapter());
            environment.put("HERTZBEAT_BROWSER_MODEL_REQUEST_BUDGET",
                    "0");
            setIfPresent(environment, "MIDSCENE_MODEL_BASE_URL", modelConfig.baseUrl());
            setIfPresent(environment, "MIDSCENE_MODEL_NAME", modelConfig.modelName());
            setIfPresent(environment, "MIDSCENE_MODEL_FAMILY", modelConfig.modelFamily());
            setIfPresent(environment, "MIDSCENE_MODEL_PROTOCOL", model == null ? properties.getModelProtocol() : model.protocol());
            configureBedrockEnvironment(environment);
            if (iam) {
                environment.put("HERTZBEAT_MODEL_OWNER", model.owner());
                environment.put("HERTZBEAT_MODEL_WORKSPACE", model.workspace());
            }
            String modelTimeout = String.valueOf(Math.max(1_000, timeoutMs - 1_000));
            environment.put("MIDSCENE_MODEL_TIMEOUT", modelTimeout);
            environment.put("MIDSCENE_INSIGHT_MODEL_TIMEOUT", modelTimeout);
            environment.put("MIDSCENE_PLANNING_MODEL_TIMEOUT", modelTimeout);
            environment.put("MIDSCENE_MODEL_RETRY_COUNT", "0");
            environment.put("MIDSCENE_INSIGHT_MODEL_RETRY_COUNT", "0");
            environment.put("MIDSCENE_PLANNING_MODEL_RETRY_COUNT", "0");
            if (!modelConfig.apiKey().isBlank()) environment.put("MIDSCENE_MODEL_API_KEY", modelConfig.apiKey());
            else if (modelConfig.apiKeyFile() != null) loadModelKey(environment, modelConfig.apiKeyFile());
            if (cancelled.getAsBoolean() || Thread.currentThread().isInterrupted()) {
                return stoppedInspection(null, runId, "RUNTIME_CANCELLED", "CANCELLED", started, executionMode,
                        configRevision, taskId, outputFile);
            }
            stage = "WORKER_START";
            process = startWorker(builder);
            var input = process.getOutputStream();
            input.write((GSON.toJson(request) + "\n").getBytes(StandardCharsets.UTF_8));
            input.flush();
            if (session != null || login != null && login.deferred()) {
                long releaseDeadline = started + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
                loginChannel = new BrowserLoginChannel(process.getErrorStream(), input, login, session, runId, releaseToken,
                        () -> cancelled.getAsBoolean() || System.nanoTime() >= releaseDeadline);
                loginChannel.start();
            } else input.close();
            long deadline = System.nanoTime() + Duration.ofMillis(timeoutMs).plusSeconds(CLEANUP_SECONDS).toNanos();
            while (process.isAlive()) {
                if (cancelled.getAsBoolean() || Thread.currentThread().isInterrupted()) {
                    return stoppedInspection(process, runId, "RUNTIME_CANCELLED", "CANCELLED", started,
                            executionMode, configRevision, taskId, outputFile);
                }
                long remaining = deadline - System.nanoTime();
                if (remaining <= 0) {
                    return stoppedInspection(process, runId, "RUNTIME_TIMEOUT", "TIMEOUT", started,
                            executionMode, configRevision, taskId, outputFile);
                }
                process.waitFor(Math.min(remaining, TimeUnit.MILLISECONDS.toNanos(200)), TimeUnit.NANOSECONDS);
            }
            return parseInspectionResult(taskId, runId, artifactRunId, process.exitValue(), outputFile, artifactDirectory,
                    started, executionMode, configRevision);
        } catch (InterruptedException interrupted) {
            var result = stoppedInspection(process, runId, "RUNTIME_CANCELLED", "CANCELLED", started,
                    executionMode, configRevision, taskId, outputFile);
            Thread.currentThread().interrupt();
            return result;
        } catch (Exception failure) {
            if (process != null) stopWorker(process);
            String code = failure instanceof ModelSecretException ? "MODEL_NOT_CONFIGURED"
                    : failure instanceof CleanupPendingException ? "RUNTIME_CLEANUP_UNCONFIRMED" : "RUNTIME_FAILURE";
            log.warn("Inspection worker failed ({}).", failure.getClass().getSimpleName());
            return inspectionFailure(runId, code, stage, started, executionMode, configRevision);
        } finally {
            if (loginChannel != null) loginChannel.close();
            if (outputFile != null) {
                try {
                    Files.deleteIfExists(outputFile);
                } catch (IOException ignored) {
                    log.warn("Could not remove inspection protocol output.");
                }
            }
        }
    }

    public BrowserFlowProcess openFlow(String target, long deadline) {
        return openFlow(target, deadline, null, false);
    }

    /** Only a server-owned bootstrap may select the separately configured egress runtime. */
    public BrowserFlowProcess openFlow(String target, long deadline, BrowserDomainBootstrap bootstrap) {
        if (bootstrap == null) throw new IllegalArgumentException("DOMAIN_UNVERIFIED");
        if ("namespace".equals(properties.getRecordingEgressMode()) && "screenshot".equals(properties.getWorkspaceTransport())) {
            throw new IllegalArgumentException("BROWSER_EGRESS_REQUIRED");
        }
        return openFlow(target, deadline, bootstrap, false);
    }

    public BrowserFlowProcess openRecording(String target, long deadline, BrowserDomainBootstrap bootstrap) {
        if (bootstrap == null && properties.managedRecordingEgress()) {
            throw new IllegalArgumentException("DOMAIN_UNVERIFIED");
        }
        return openFlow(target, deadline, bootstrap, true);
    }

    private BrowserFlowProcess openFlow(String target, long deadline, BrowserDomainBootstrap bootstrap, boolean recording) {
        try {
            var slots = recording ? interactiveWorkspaces : replayWorkspaces;
            return new BrowserFlowProcess(properties, this, target, deadline, bootstrap, slots, recording);
        } catch (Exception failure) {
            String code = failure.getMessage();
            if ("BROWSER_SCOPE_BUSY".equals(code) || (bootstrap != null || properties.requiresDomainBootstrap()) && ("BROWSER_EGRESS_REQUIRED".equals(code)
                    || "DOMAIN_UNVERIFIED".equals(code) || "WORKER_MISSING".equals(code) || "RUNTIME_INSTALLATION_INCOMPLETE".equals(code))) {
                throw new IllegalArgumentException(code);
            }
            throw new IllegalArgumentException("BROWSER_FLOW_UNAVAILABLE");
        }
    }

    BrowserVisualResult flowResult(String id, String revision, JsonObject result) throws IOException {
        return flowResult(id, revision, result, false);
    }

    BrowserVisualResult flowResult(String id, String revision, JsonObject result, boolean recordedOnly) throws IOException {
        Path directory = properties.resolveArtifacts().resolve("1");
        String mode = "midscene".equals(properties.getAdapter()) ? "REAL_MODEL" : "DETERMINISTIC_TEST";
        if (recordedOnly && "midscene".equals(properties.getAdapter())) {
            if (!"REAL_BROWSER".equals(jsonString(result, "executionMode"))
                    || !result.has("modelRequestsUsed") || !result.get("modelRequestsUsed").isJsonPrimitive()
                    || !result.getAsJsonPrimitive("modelRequestsUsed").isNumber()
                    || result.get("modelRequestsUsed").getAsDouble() != 0) {
                throw new IOException("BROWSER_FLOW_PROTOCOL_ERROR");
            }
            mode = "REAL_BROWSER";
        } else if ("midscene".equals(properties.getAdapter()) && "PASSED".equals(jsonString(result, "status"))
                && !"REAL_MODEL".equals(jsonString(result, "executionMode"))) {
            throw new IOException("BROWSER_FLOW_PROTOCOL_ERROR");
        }
        return parseInspectionObject(1, id, "1-" + id.replace("-", ""), 0, directory, System.nanoTime(), mode, revision, result);
    }

    BrowserVisualResult stoppedFlowResult(String id, String revision, JsonObject evidence, String reason,
                                         long started, boolean cleaned) {
        return stoppedFlowResult(id, revision, evidence, reason, started, cleaned, false);
    }

    BrowserVisualResult stoppedFlowResult(String id, String revision, JsonObject evidence, String reason,
                                         long started, boolean cleaned, boolean recordedOnly) {
        String mode = "midscene".equals(properties.getAdapter())
                ? recordedOnly ? "REAL_BROWSER" : "REAL_MODEL" : "DETERMINISTIC_TEST";
        BrowserVisualResult observed;
        try { observed = flowResult(id, revision, evidence, recordedOnly); }
        catch (IOException | RuntimeException unavailable) { observed = inspectionFailure(id, reason, "CANCELLED", started, mode, revision); }
        String stage = switch (reason) {
            case "RUNTIME_CANCELLED" -> "CANCELLED";
            case "RUNTIME_TIMEOUT" -> "TIMEOUT";
            default -> "STEP";
        };
        if (!"CANCELLED".equals(stage) && !BrowserTargetPolicy.isFailureCode(reason)) {
            String cause = BrowserTargetPolicy.isFailureCode(observed.failureKind())
                    ? observed.failureKind() : lastFailedTarget(observed.steps());
            if (cause != null) {
                reason = cause;
                stage = "STEP";
            }
        }
        return new BrowserVisualResult(id, false, reason, elapsedMs(started), observed.screenshotAvailable(), mode,
                stage, observed.steps(), observed.reportStatus(),
                observed.screenshotAvailable() ? "PARTIAL" : "MISSING", cleaned ? "COMPLETE" : "PARTIAL", revision,
                observed.screenshotRunId(), observed.modelRequestsUsed(), observed.modelRequestBudget());
    }

    private BrowserVisualResult parseInspectionResult(long taskId, String runId, String screenshotRunId, int exitCode,
                                                       Path output, Path artifactDirectory, long started,
                                                       String executionMode, String configRevision) throws IOException {
        if (!Files.isRegularFile(output) || Files.size(output) > MAX_RESULT_BYTES) {
            return inspectionFailure(runId, "WORKER_PROTOCOL_ERROR", "RESULT", started, executionMode, configRevision);
        }
        JsonObject result = GSON.fromJson(Files.readString(output, StandardCharsets.UTF_8), JsonObject.class);
        return parseInspectionObject(taskId, runId, screenshotRunId, exitCode, artifactDirectory, started, executionMode, configRevision, result);
    }

    private BrowserVisualResult parseInspectionObject(long taskId, String runId, String screenshotRunId, int exitCode,
            Path artifactDirectory, long started, String executionMode, String configRevision, JsonObject result) {

        if (result == null || result.get("protocolVersion") == null
                || result.get("protocolVersion").getAsInt() != 2
                || !runId.equals(jsonString(result, "runId"))
                || !String.valueOf(taskId).equals(jsonString(result, "taskId"))
                || !configRevision.equals(jsonString(result, "configRevision"))) {
            return inspectionFailure(runId, "WORKER_PROTOCOL_ERROR", "RESULT", started, executionMode, configRevision);
        }
        if (result.has("diagnostic") && result.get("diagnostic").isJsonObject()) {
            JsonObject diagnostic = result.getAsJsonObject("diagnostic");
            String name = jsonString(diagnostic, "errorName");
            String code = jsonString(diagnostic, "errorCode");
            if (name.matches("[A-Za-z]{1,40}") && code.matches("[A-Z_0-9]{1,48}")) {
                log.warn("Browser worker failure metadata: runId={}, exception={}, code={}", runId, name, code);
            }
        }
        String status = jsonString(result, "status");
        if ("REJECTED".equals(status)) {
            String failureKind = jsonString(result, "failureKind");
            if (!SetOfFailureKinds.allowed(failureKind)) failureKind = "RUNTIME_FAILURE";
            String rejectedStage = boundedEnum(jsonString(result, "stage"),
                    java.util.Set.of("PRECHECK", "MODEL_CONFIG", "NAVIGATION", "WORKER_START"));
            log.warn("Browser inspection precheck rejected: runId={}, taskId={}, stage={}, reason={}",
                    runId, taskId, rejectedStage, failureKind);
            return new BrowserVisualResult(runId, false, failureKind,
                    result.has("durationMs") ? Math.max(0, result.get("durationMs").getAsLong()) : elapsedMs(started),
                    false, executionMode, rejectedStage, List.of(), "NOT_STARTED", "MISSING", "COMPLETE",
                    configRevision, null, boundedInteger(result, "modelRequestsUsed", 0, Integer.MAX_VALUE),
                    boundedInteger(result, "modelRequestBudget", 0, 100));
        }
        boolean passed = "PASSED".equals(status);
        String failureKind = passed ? null : jsonString(result, "failureKind");
        if (!passed && (failureKind.isBlank() || !SetOfFailureKinds.allowed(failureKind))) {
            failureKind = "RUNTIME_FAILURE";
        }
        List<BrowserStepResult> steps = parseSteps(result, artifactDirectory, screenshotRunId);
        boolean screenshot = ("COMPLETE".equals(jsonString(result, "artifactStatus"))
                || "PARTIAL".equals(jsonString(result, "artifactStatus"))
                    && (BrowserTargetPolicy.isFailureCode(failureKind) || "RUNTIME_CANCELLED".equals(failureKind)
                        || "RUNTIME_TIMEOUT".equals(failureKind)))
                && Files.isRegularFile(artifactDirectory.resolve(screenshotRunId + ".png"));
        if (exitCode != 0 && passed) return inspectionFailure(runId, "WORKER_PROTOCOL_ERROR", "RESULT",
                started, executionMode, configRevision);
        String resultStage = boundedEnum(jsonString(result, "stage"), java.util.Set.of(
                "PRECHECK", "BROWSER_START", "NAVIGATION", "MODEL_CONFIG", "MODEL_REQUEST_BUDGET", "STEP",
                "ASSERTION", "LOGIN", "AGENT_START", "COMPLETE", "TIMEOUT", "CANCELLED", "WORKER_START", "RESULT"));
        if ("FAILED".equals(status) && ("RUNTIME_CANCELLED".equals(failureKind) || "RUNTIME_TIMEOUT".equals(failureKind))) {
            // Closing a failed target can interrupt the worker while it is emitting its result.
            String cause = lastFailedTarget(steps);
            if (cause != null) {
                failureKind = cause;
                resultStage = "STEP";
            }
        }
        return new BrowserVisualResult(runId, passed, passed ? null : failureKind,
                result.has("durationMs") ? Math.max(0, result.get("durationMs").getAsLong()) : elapsedMs(started),
                screenshot, executionMode, resultStage, List.copyOf(steps),
                boundedEnum(jsonString(result, "reportStatus"), java.util.Set.of(
                        "NOT_STARTED", "FLUSHED_NO_HTML", "FLUSH_FAILED", "FLUSH_TIMEOUT")),
                screenshot ? jsonString(result, "artifactStatus") : boundedEnum(jsonString(result, "artifactStatus"),
                        java.util.Set.of("MISSING", "PARTIAL", "COMPLETE", "SIZE_LIMIT", "CAPTURE_FAILED", "REDACTED")),
                boundedEnum(jsonString(result, "cleanupStatus"), java.util.Set.of("UNKNOWN", "PENDING", "COMPLETE", "PARTIAL", "RETAINED")),
                configRevision, screenshot ? screenshotRunId : null,
                boundedInteger(result, "modelRequestsUsed", 0, Integer.MAX_VALUE),
                boundedInteger(result, "modelRequestBudget", 0, Integer.MAX_VALUE),
                boundedEnum(jsonString(result, "locatorCacheStatus"), java.util.Set.of(
                        "OFF", "INELIGIBLE", "UNAVAILABLE", "MISS", "LOADED", "INVALIDATED")));
    }

    private static String lastFailedTarget(List<BrowserStepResult> steps) {
        if (steps.isEmpty()) return null;
        var last = steps.getLast();
        return "FAILED".equals(last.status()) && BrowserTargetPolicy.isFailureCode(last.failureKind()) ? last.failureKind() : null;
    }

    private static List<BrowserStepResult> parseSteps(JsonObject result, Path artifactDirectory, String screenshotRunId) {
        List<BrowserStepResult> steps = new java.util.ArrayList<>();
        if (result.has("steps") && result.get("steps").isJsonArray()) {
            result.getAsJsonArray("steps").forEach(value -> {
                if (!value.isJsonObject()) return;
                JsonObject step = value.getAsJsonObject();
                steps.add(new BrowserStepResult(step.has("index") ? step.get("index").getAsInt() : steps.size(),
                        jsonString(step, "type"), jsonString(step, "status"),
                        step.has("durationMs") ? Math.max(0, step.get("durationMs").getAsLong()) : 0,
                        jsonString(step, "failureKind"), extractedText(step), BrowserLoginEvidence.parse(step, artifactDirectory, screenshotRunId)));
            });
        }
        return List.copyOf(steps);
    }

    private static String extractedText(JsonObject step) {
        if (!step.has("extractedText")) return null;
        var value = step.get("extractedText");
        if (!"extract".equals(jsonString(step, "type")) || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()
                || value.getAsString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 4096) {
            throw new IllegalArgumentException("WORKER_PROTOCOL_ERROR");
        }
        return value.getAsString();
    }

    private static String boundedEnum(String value, java.util.Set<String> allowed) {
        return allowed.contains(value) ? value : "UNKNOWN";
    }

    private BrowserVisualResult stoppedInspection(Process process, String runId, String failure,
                                                         String stage, long started, String mode, String revision,
                                                         long taskId, Path output) {
        boolean cleaned = process == null || stopWorker(process);
        JsonObject evidence = stoppedEvidence(output, runId, taskId, revision);
        Integer requests = process == null ? Integer.valueOf(0)
                : boundedInteger(evidence, "modelRequestsUsed", 0, Integer.MAX_VALUE);
        String report = process == null ? "NOT_STARTED" : boundedEnum(jsonString(evidence, "reportStatus"),
                java.util.Set.of("NOT_STARTED", "FLUSHED_NO_HTML", "FLUSH_FAILED", "FLUSH_TIMEOUT"));
        String imageId = taskId + "-" + runId.replace("-", "");
        boolean image = output != null && java.util.Set.of("COMPLETE", "PARTIAL").contains(jsonString(evidence, "artifactStatus"))
                && Files.isRegularFile(output.getParent().resolve(imageId + ".png"));
        return new BrowserVisualResult(runId, false, failure, elapsedMs(started), image, mode, stage, output == null ? List.of()
                : parseSteps(evidence, output.getParent(), taskId + "-" + runId.replace("-", "")),
                report, image ? "PARTIAL" : "MISSING", cleaned ? "COMPLETE" : "PARTIAL", revision, image ? imageId : null, requests, null);
    }

    private static JsonObject stoppedEvidence(Path output, String runId, long taskId, String revision) {
        try {
            if (output != null && Files.isRegularFile(output) && Files.size(output) <= MAX_RESULT_BYTES) {
                JsonObject value = GSON.fromJson(Files.readString(output, StandardCharsets.UTF_8), JsonObject.class);
                if (value != null && value.has("protocolVersion") && value.get("protocolVersion").getAsInt() == 2
                        && runId.equals(jsonString(value, "runId"))
                        && String.valueOf(taskId).equals(jsonString(value, "taskId"))
                        && revision.equals(jsonString(value, "configRevision"))) return value;
            }
        } catch (IOException | RuntimeException unavailable) {
            // Forced termination can leave no final frame. Missing counters are unknown, never zero.
        }
        return new JsonObject();
    }

    private static BrowserVisualResult inspectionFailure(String runId, String failure, String stage, long started,
                                                          String mode) {
        return inspectionFailure(runId, failure, stage, started, mode, "unresolved");
    }

    private static BrowserVisualResult inspectionFailure(String runId, String failure, String stage, long started,
                                                          String mode, String configRevision) {
        return new BrowserVisualResult(runId, false, failure, elapsedMs(started), false, mode, stage, List.of(),
                "NOT_STARTED", "MISSING", "UNKNOWN", configRevision, null, null, null);
    }

    private static Integer boundedInteger(JsonObject object, String key, int min, int max) {
        try {
            if (!object.has(key) || !object.get(key).isJsonPrimitive()
                    || !object.getAsJsonPrimitive(key).isNumber()) return null;
            int value = object.get(key).getAsBigDecimal().intValueExact();
            return value >= min && value <= max ? value : null;
        } catch (RuntimeException invalid) {
            return null;
        }
    }

    public BrowserVisualResult run(long monitorId, String targetUrl, String expectation, long timeoutMs,
                                   java.util.function.BooleanSupplier cancelled) {
        String runId = monitorId + "-" + UUID.randomUUID().toString().replace("-", "");
        long started = System.nanoTime();
        String executionMode = switch (properties.getAdapter()) {
            case "midscene" -> "REAL_MODEL";
            case "deterministic-test" -> "DETERMINISTIC_TEST";
            default -> "UNKNOWN_ADAPTER";
        };
        Process process = null;
        Path outputFile = null;
        Path artifactRoot = null;
        try {
            if (!properties.isEnabled()) return BrowserVisualResult.runtimeFailure(runId, "RUNTIME_DISABLED");
            if (properties.requiresDomainBootstrap()) return BrowserVisualResult.runtimeFailure(runId, "BROWSER_EGRESS_REQUIRED");
            RuntimeModelConfig modelConfig = runtimeModelConfiguration();
            String workerProblem = properties.workerProblem(properties.resolveWorker());
            if (workerProblem != null) return BrowserVisualResult.runtimeFailure(runId, workerProblem);
            if (!executableAvailable(properties.getNode())) {
                return BrowserVisualResult.runtimeFailure(runId, "NODE_MISSING");
            }
            if ("midscene".equals(properties.getAdapter())
                    && (modelConfig.baseUrl().isBlank() || modelConfig.modelName().isBlank()
                    || modelConfig.modelFamily().isBlank() || !modelConfig.keyConfigured())) {
                return new BrowserVisualResult(runId, false, "MODEL_NOT_CONFIGURED", elapsedMs(started), false,
                        executionMode);
            }
            URI target = URI.create(targetUrl.trim());
            if (target.getScheme() == null) {
                target = URI.create("https://" + targetUrl.trim());
            }
            if (!"http".equalsIgnoreCase(target.getScheme()) && !"https".equalsIgnoreCase(target.getScheme())) {
                return BrowserVisualResult.runtimeFailure(runId);
            }
            if (target.getHost() == null || target.getUserInfo() != null) {
                return BrowserVisualResult.runtimeFailure(runId);
            }
            List<String> steps = Arrays.stream(expectation.split("\\R"))
                    .map(String::trim).filter(step -> !step.isEmpty()).toList();
            if (steps.isEmpty() || steps.size() > BrowserInspectionStep.MAX_STEPS) {
                return new BrowserVisualResult(runId, false, "INVALID_INSPECTION_STEPS", elapsedMs(started), false,
                        executionMode);
            }
            artifactRoot = properties.resolveArtifacts();
            Path artifactDirectory = artifactRoot.resolve(String.valueOf(monitorId));
            Files.createDirectories(artifactDirectory);
            setPrivatePermissions(artifactDirectory, true);
            pruneArtifacts(artifactRoot);
            Path isolatedHome = properties.resolveArtifacts().resolve(".runtime-home");
            Files.createDirectories(isolatedHome);
            setPrivatePermissions(isolatedHome, true);
            outputFile = Files.createTempFile(artifactDirectory, ".run-", ".json");
            setPrivatePermissions(outputFile, false);
            Map<String, Object> task = Map.of(
                    "id", String.valueOf(monitorId),
                    "url", target.toASCIIString(),
                    "steps", steps.stream().map(step -> Map.of("type", "assert", "expectation", step)).toList());
            Map<String, Object> request = Map.of(
                    "protocolVersion", 1,
                    "runId", runId,
                    "timeoutMs", timeoutMs,
                    "task", task);
            ProcessBuilder builder = new ProcessBuilder(properties.getNode(), properties.resolveWorker().toString());
            builder.redirectError(ProcessBuilder.Redirect.DISCARD);
            builder.redirectOutput(outputFile.toFile());
            Map<String, String> environment = builder.environment();
            environment.clear();
            copyEnvironment(environment, "PATH", "TMPDIR", "TEMP", "LANG", "LC_ALL",
                    "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "NODE_USE_ENV_PROXY");
            if (environment.keySet().stream().anyMatch(name -> "HTTP_PROXY".equalsIgnoreCase(name)
                    || "HTTPS_PROXY".equalsIgnoreCase(name))) {
                environment.putIfAbsent("NODE_USE_ENV_PROXY", "1");
            }
            environment.put("HOME", isolatedHome.toString());
            setIfPresent(environment, "PLAYWRIGHT_BROWSERS_PATH", properties.getPlaywrightBrowsersPath());
            environment.put("HERTZBEAT_BROWSER_ARTIFACT_DIR", artifactDirectory.toString());
            environment.put("HERTZBEAT_BROWSER_ADAPTER", properties.getAdapter());
            setIfPresent(environment, "MIDSCENE_MODEL_BASE_URL", modelConfig.baseUrl());
            setIfPresent(environment, "MIDSCENE_MODEL_NAME", modelConfig.modelName());
            setIfPresent(environment, "MIDSCENE_MODEL_FAMILY", modelConfig.modelFamily());
            setIfPresent(environment, "MIDSCENE_MODEL_PROTOCOL", properties.getModelProtocol());
            if (!modelConfig.apiKey().isBlank()) {
                environment.put("MIDSCENE_MODEL_API_KEY", modelConfig.apiKey());
            } else if (modelConfig.apiKeyFile() != null) {
                loadModelKey(environment, modelConfig.apiKeyFile());
            }
            process = startWorker(builder);
            try (var input = process.getOutputStream()) {
                input.write(GSON.toJson(request).getBytes(StandardCharsets.UTF_8));
            }
            long deadline = System.nanoTime() + Duration.ofMillis(timeoutMs).plusSeconds(CLEANUP_SECONDS).toNanos();
            while (process.isAlive()) {
                if (cancelled.getAsBoolean() || Thread.currentThread().isInterrupted()) {
                    stopWorker(process);
                    return new BrowserVisualResult(runId, false, "RUNTIME_FAILURE", elapsedMs(started), false,
                            executionMode);
                }
                long remaining = deadline - System.nanoTime();
                if (remaining <= 0 || !process.waitFor(Math.min(remaining, TimeUnit.MILLISECONDS.toNanos(200)),
                        TimeUnit.NANOSECONDS)) {
                    if (System.nanoTime() >= deadline) {
                        if (!stopWorker(process)) return BrowserVisualResult.runtimeFailure(runId, "RUNTIME_CLEANUP_UNCONFIRMED");
                        return parseResult(runId, process.exitValue(), outputFile, artifactDirectory, started,
                                executionMode);
                    }
                }
            }
            return parseResult(runId, process.exitValue(), outputFile, artifactDirectory, started, executionMode);
        } catch (InterruptedException interrupted) {
            if (process != null) stopWorker(process);
            Thread.currentThread().interrupt();
            return new BrowserVisualResult(runId, false, "RUNTIME_FAILURE", elapsedMs(started), false,
                    executionMode);
        } catch (Exception error) {
            if (process != null) stopWorker(process);
            if (error instanceof CleanupPendingException) return BrowserVisualResult.runtimeFailure(runId, "RUNTIME_CLEANUP_UNCONFIRMED");
            if (error instanceof ModelSecretException) {
                return new BrowserVisualResult(runId, false, "MODEL_NOT_CONFIGURED", elapsedMs(started), false,
                        executionMode);
            }
            log.warn("Browser inspection worker failed for monitor {} ({}).", monitorId,
                    error.getClass().getSimpleName());
            return new BrowserVisualResult(runId, false, "RUNTIME_FAILURE", elapsedMs(started), false,
                    executionMode);
        } finally {
            if (outputFile != null) {
                try {
                    Files.deleteIfExists(outputFile);
                } catch (IOException ignored) {
                    // The directory is private; an unlinked protocol result contains no task secrets.
                }
            }
            if (artifactRoot != null) {
                try {
                    pruneArtifacts(artifactRoot);
                } catch (IOException | RuntimeException quotaOrStorageFailure) {
                    log.warn("Could not enforce browser artifact retention.");
                }
            }
        }
    }

    private BrowserVisualResult parseResult(String runId, int exitCode, Path output, Path artifactDirectory,
                                             long started, String executionMode) throws IOException {
        byte[] bytes = Files.readAllBytes(output);
        if (bytes.length > MAX_RESULT_BYTES) return BrowserVisualResult.runtimeFailure(runId);
        JsonObject result = GSON.fromJson(new String(bytes, StandardCharsets.UTF_8).trim(), JsonObject.class);
        if (result == null || !result.has("runId") || !runId.equals(result.get("runId").getAsString())) {
            return BrowserVisualResult.runtimeFailure(runId);
        }
        boolean passed = "PASSED".equals(result.has("status") ? result.get("status").getAsString() : "");
        String kind = passed ? "" : result.has("failureKind")
                ? result.get("failureKind").getAsString() : "RUNTIME_FAILURE";
        if (!SetOfFailureKinds.allowed(kind)) kind = "RUNTIME_FAILURE";
        boolean screenshot = result.has("screenshot") && !result.get("screenshot").isJsonNull()
                && Files.isRegularFile(artifactDirectory.resolve(runId + ".png"));
        long duration = result.has("durationMs") ? Math.max(0, result.get("durationMs").getAsLong()) : elapsedMs(started);
        if (exitCode != 0 && passed) return BrowserVisualResult.runtimeFailure(runId);
        return new BrowserVisualResult(runId, passed, kind, duration, screenshot, executionMode);
    }

    private RuntimeModelConfig modelConfiguration() throws IOException {
        Path configFile = properties.getHome().resolve("data/browser-runtime/model-config.json").toAbsolutePath().normalize();
        if (Files.isRegularFile(configFile)) {
            byte[] snapshot = Files.readAllBytes(configFile);
            if (snapshot.length > 16 * 1024) throw new ModelSecretException();
            JsonObject config = GSON.fromJson(new String(snapshot, StandardCharsets.UTF_8), JsonObject.class);
            if (config == null) throw new ModelSecretException();
            String apiKey = jsonString(config, "apiKey");
            String revision = jsonString(config, "revision");
            if (revision.isBlank()) revision = "legacy";
            return new RuntimeModelConfig(jsonString(config, "baseUrl"), jsonString(config, "modelName"),
                    jsonString(config, "modelFamily"), apiKey, null, !apiKey.isBlank(), revision);
        }
        Path keyFile = properties.getModelApiKeyFile();
        Path resolvedKey = keyFile == null ? null : keyFile.isAbsolute() ? keyFile
                : properties.getHome().resolve(keyFile);
        return new RuntimeModelConfig(properties.getModelBaseUrl(), properties.getModelName(),
                properties.getModelFamily(), "", resolvedKey,
                resolvedKey != null && Files.isRegularFile(resolvedKey) && Files.size(resolvedKey) > 0, "environment");
    }

    /** Explicit deterministic-test mode never reads or forwards the configured model secret. */
    private RuntimeModelConfig runtimeModelConfiguration() throws IOException {
        if ("deterministic-test".equals(properties.getAdapter())) {
            return new RuntimeModelConfig("", "", "", "", null, false, "deterministic-test");
        }
        return modelConfiguration();
    }

    private static String jsonString(JsonObject object, String key) {
        return object.has(key) && object.get(key).isJsonPrimitive() ? object.get(key).getAsString() : "";
    }

    private void loadModelKey(Map<String, String> environment, Path keyFile) throws IOException {
        if (!Files.isRegularFile(keyFile)) throw new ModelSecretException();
        String apiKey;
        try {
            apiKey = Files.readString(keyFile, StandardCharsets.UTF_8).strip();
        } catch (IOException unavailable) {
            throw new ModelSecretException();
        }
        if (!apiKey.isEmpty()) environment.put("MIDSCENE_MODEL_API_KEY", apiKey);
    }

    private static final class ModelSecretException extends IOException {
        private static final long serialVersionUID = 1L;
    }

    /** Trusted host-only secret snapshot. Never serialize into graph state, API responses or logs. */
    public record ModelSnapshot(String baseUrl, String modelName, String modelFamily, String apiKey, String revision, String protocol,
                                String owner, String workspace) {
        public ModelSnapshot(String baseUrl, String modelName, String modelFamily, String apiKey, String revision, String protocol) {
            this(baseUrl, modelName, modelFamily, apiKey, revision, protocol, null, null);
        }

        public ModelSnapshot(String baseUrl, String modelName, String modelFamily, String apiKey, String revision) {
            this(baseUrl, modelName, modelFamily, apiKey, revision, null);
        }

        @Override
        public String toString() { return "ModelSnapshot[revision=" + revision + ", credentials=<redacted>]"; }
    }

    private record RuntimeModelConfig(String baseUrl, String modelName, String modelFamily,
                                      String apiKey, Path apiKeyFile, boolean keyConfigured, String revision) {
        @Override
        public String toString() {
            return "RuntimeModelConfig[baseUrl=" + baseUrl + ", modelName=" + modelName
                    + ", modelFamily=" + modelFamily + ", apiKey=<redacted>]";
        }
    }

    public BrowserOperatorProcess openOperator(Map<String, Object> configuration) {
        return openOperator(configuration, null);
    }

    public BrowserOperatorProcess openOperator(Map<String, Object> configuration, BrowserDomainBootstrap bootstrap) {
        return BrowserOperatorProcess.open(properties, configuration, bootstrap, interactiveWorkspaces);
    }

    private static void copyEnvironment(Map<String, String> target, String... names) {
        for (String name : names) {
            String value = System.getenv(name);
            if (value != null && !value.isBlank()) target.put(name, value);
        }
    }

    private static void setIfPresent(Map<String, String> environment, String name, String value) {
        if (value != null && !value.isBlank()) environment.put(name, value);
    }

    private Process startWorker(ProcessBuilder builder) throws IOException {
        if (!awaitingCleanup.isEmpty()) throw new CleanupPendingException();
        return builder.start();
    }

    private static final class CleanupPendingException extends IOException {
        private static final long serialVersionUID = 1L;
    }

    /** A one-shot check has no Manager lease to own a cleanup retry. */
    boolean stopWorker(Process process) {
        var cleanup = new ProcessCleanup();
        if (terminateTree(process, cleanup)) return true;
        if (awaitingCleanup.add(process)) {
            log.warn("Browser worker cleanup is unconfirmed. Further one-shot checks are paused until cleanup is confirmed.");
            Thread.ofVirtual().name("browser-worker-cleanup").start(() -> {
                while (process.isAlive() || cleanup.descendants.stream().anyMatch(ProcessHandle::isAlive)) {
                    try {
                        TimeUnit.SECONDS.sleep(1);
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                        return;
                    }
                    if (terminateTree(process, cleanup)) break;
                }
                // When the OS denied the original snapshot, an empty later tree cannot prove disposal.
                if (!cleanup.inspectionIncomplete) awaitingCleanup.remove(process);
            });
        }
        return false;
    }

    /** Retains only this worker's observed process handles so a later cleanup cannot forget an orphaned child. */
    static final class ProcessCleanup {
        private final java.util.Set<ProcessHandle> descendants = new java.util.HashSet<>();
        private boolean inspectionIncomplete;
    }

    static boolean terminateTree(Process process) {
        return terminateTree(process, new ProcessCleanup());
    }

    /** Callers reusing cleanup state must serialize their cleanup attempts. */
    static boolean terminateTree(Process process, ProcessCleanup cleanup) {
        boolean restoreInterrupt = Thread.interrupted();
        try {
            cleanup.descendants.addAll(process.descendants().toList());
        } catch (RuntimeException accessDenied) {
            // Some platforms restrict process-tree inspection; the worker's SIGTERM handler still closes Chromium.
            // A later snapshot cannot prove whether an unobserved child detached in the meantime.
            cleanup.inspectionIncomplete = true;
        }
        var descendants = java.util.List.copyOf(cleanup.descendants);
        // Process.destroy also closes Java's protocol streams before the worker can return evidence.
        try {
            if (process.isAlive()) process.toHandle().destroy();
            long grace = System.nanoTime() + TimeUnit.SECONDS.toNanos(CLEANUP_SECONDS);
            while (process.isAlive() && System.nanoTime() < grace) {
                try { process.waitFor(Math.min(TimeUnit.MILLISECONDS.toNanos(100), Math.max(1, grace - System.nanoTime())), TimeUnit.NANOSECONDS); }
                catch (InterruptedException interrupted) { restoreInterrupt = true; }
            }
            descendants.stream().filter(ProcessHandle::isAlive).forEach(ProcessHandle::destroyForcibly);
            if (process.isAlive()) process.destroyForcibly();
            long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(1);
            while ((process.isAlive() || descendants.stream().anyMatch(ProcessHandle::isAlive)) && System.nanoTime() < end) {
                try { Thread.sleep(10); }
                catch (InterruptedException interrupted) { restoreInterrupt = true; }
            }
        } catch (UnsupportedOperationException | SecurityException denied) {
            return false;
        } finally {
            if (restoreInterrupt) Thread.currentThread().interrupt();
        }
        return !cleanup.inspectionIncomplete && !process.isAlive() && descendants.stream().noneMatch(ProcessHandle::isAlive);
    }

    private static long elapsedMs(long started) {
        return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
    }

    private static void setPrivatePermissions(Path path, boolean directory) throws IOException {
        try {
            Files.setPosixFilePermissions(path, PosixFilePermissions.fromString(directory ? "rwx------" : "rw-------"));
        } catch (UnsupportedOperationException ignored) {
            // Windows ACLs are managed by the process account; supported deployment target is Linux.
        }
    }

    private synchronized void pruneArtifacts(Path root) throws IOException {
        Instant cutoff = Instant.now().minus(ARTIFACT_RETENTION);
        List<Path> artifacts;
        try (var files = Files.walk(root)) {
            artifacts = files.filter(path -> Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS))
                    .filter(path -> path.getFileName().toString().endsWith(".png"))
                    .toList();
        }
        for (Path artifact : artifacts) {
            if (Files.getLastModifiedTime(artifact, LinkOption.NOFOLLOW_LINKS).toInstant().isBefore(cutoff)) {
                Files.deleteIfExists(artifact);
            }
        }
        List<Path> retained = artifacts.stream().filter(path -> Files.exists(path, LinkOption.NOFOLLOW_LINKS))
                .sorted(Comparator.comparingLong(BrowserRuntimeRunner::modifiedMillis)).toList();
        long total = retained.stream().mapToLong(path -> {
            try {
                return Files.size(path);
            } catch (IOException unavailable) {
                return 0;
            }
        }).sum();
        for (Path oldest : retained) {
            if (total + MAX_SCREENSHOT_BYTES <= MAX_ARTIFACT_BYTES) break;
            long size = Files.size(oldest);
            if (Files.deleteIfExists(oldest)) total -= size;
        }
        if (total + MAX_SCREENSHOT_BYTES > MAX_ARTIFACT_BYTES) {
            throw new IOException("browser artifact quota exceeded");
        }
    }

    private static long modifiedMillis(Path path) {
        try {
            return Files.getLastModifiedTime(path, LinkOption.NOFOLLOW_LINKS).toMillis();
        } catch (IOException unavailable) {
            return 0;
        }
    }

    public byte[] readScreenshot(long monitorId, String runId) {
        if (runId == null || !runId.matches("[1-9][0-9]{0,18}-[a-f0-9]{32}")
                || !runId.startsWith(monitorId + "-")) return null;
        Path screenshot = properties.resolveArtifacts().resolve(String.valueOf(monitorId)).resolve(runId + ".png");
        try {
            if (!Files.isRegularFile(screenshot, LinkOption.NOFOLLOW_LINKS)
                    || Files.size(screenshot) > MAX_SCREENSHOT_BYTES) return null;
            return Files.readAllBytes(screenshot);
        } catch (IOException unavailable) {
            return null;
        }
    }

    public void deleteScreenshot(long monitorId, String runId) {
        if (runId == null || !runId.matches("[1-9][0-9]{0,18}-[a-f0-9]{32}")
                || !runId.startsWith(monitorId + "-")) return;
        Path screenshot = properties.resolveArtifacts().resolve(String.valueOf(monitorId)).resolve(runId + ".png");
        try {
            Files.deleteIfExists(screenshot);
        } catch (IOException ignored) {
            log.warn("Could not remove transferred browser screenshot for monitor {}.", monitorId);
        }
    }

    private static final class SetOfFailureKinds {
        private static boolean allowed(String kind) {
            return ALLOWED.contains(kind) || kind.matches("NAVIGATION_ERR_[A-Z_]{1,64}");
        }

        private static final java.util.Set<String> ALLOWED = java.util.Set.of(
                "INVALID_LOGIN_CONFIGURATION", "CREDENTIAL_ORIGIN_MISMATCH", "LOGIN_NETWORK_ORIGIN_BLOCKED", "LOGIN_FAILED", "ASSERTION_RESPONSE_INVALID", "EXTRACTION_RESPONSE_INVALID",
                "AUTH_REQUIRED", "AUTH_EXPIRED", "INVALID_SESSION", "SESSION_SAVE_FAILED",
                "PAGE_READY_TIMEOUT", "PAGE_LOAD_FAILED", "BROWSER_FLOW_INVALID",
                "LOGIN_SENSITIVE_CONTENT", "CREDENTIAL_RELEASE_DENIED", "LOGIN_HUMAN_REQUIRED", "LOGIN_TIMEOUT", "LOGIN_FIELDS_INVALID", "LOGIN_FIELDS_NOT_EMPTY",
                "LOGIN_CANDIDATE_LIMIT", "LOGIN_ELEMENT_NOT_FOUND", "LOGIN_DISCOVERY_INVALID", "LOGIN_DISCOVERY_STALE", "LOGIN_DISCOVERY_UNAVAILABLE",
                "AUTHENTICATION_FAILURE", "MODEL_FAILURE", "MODEL_NOT_CONFIGURED", "MODEL_FAMILY_UNSUPPORTED",
                "MODEL_USAGE_LIMIT", "MODEL_AUTHORIZATION_REQUIRED", "MODEL_PROTOCOL_UNSUPPORTED",
                "NAVIGATION_FAILURE", "FRAME_ORIGIN_NOT_ALLOWED", "NAVIGATION_ORIGIN_NOT_ALLOWED", "UNSUPPORTED_POPUP", "MODEL_DESTINATION_NOT_CONFIGURED",
                "BUSINESS_ASSERTION_FAILURE", "INVALID_INSPECTION_STEPS", "MODEL_REQUEST_BUDGET_EXCEEDED",
                "RUNTIME_FAILURE", "RUNTIME_TIMEOUT",
                "RUNTIME_UNAVAILABLE", "TARGET_NOT_ALLOWED", "RUNTIME_DISABLED", "WORKER_MISSING", "NODE_MISSING",
                "COLLECTOR_RUNTIME_PROVIDER_MISSING", "INVALID_TARGET_URL", "RUNTIME_CANCELLED",
                "RUNTIME_QUEUE_FULL", "NOT_IN_PROCESS_COLLECTOR", "WORKER_PROTOCOL_ERROR",
                "TARGET_RESOLUTION_FAILURE", "TARGET_ADDRESS_FORBIDDEN", "RUNTIME_POLICY_INVALID",
                "BROWSER_TARGET_AUTHORIZATION_REQUIRED", "BROWSER_TARGET_HARD_DENY", "BROWSER_TARGET_DNS_UNRESOLVED", "BROWSER_TARGET_LIMIT",
                "BROWSER_TARGET_WEBSOCKET_UNSUPPORTED", "BROWSER_TARGET_POLICY_CONFLICT", "BROWSER_TARGET_REALM_CHANGED");
    }
}
