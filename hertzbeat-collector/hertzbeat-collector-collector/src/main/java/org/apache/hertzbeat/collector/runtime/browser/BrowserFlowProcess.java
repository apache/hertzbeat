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
import com.google.gson.JsonPrimitive;
import java.io.InputStreamReader;
import java.net.http.HttpClient;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.FutureTask;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** Collector-owned, private, serialized channel. One instance belongs to one trusted invocation scope. */
public final class BrowserFlowProcess implements AutoCloseable {
    private static final Gson JSON = new Gson();
    private static final Logger LOG = LoggerFactory.getLogger(BrowserFlowProcess.class);
    private static final Set<String> RECORDING_ERRORS = Set.of("WORKSPACE_RECORDING_UNSUPPORTED", "WORKSPACE_RECORDING_LOGIN_REQUIRED",
            "WORKSPACE_RECORDING_INCOMPLETE", "WORKSPACE_RECORDING_LIMIT", "PAGE_LOAD_FAILED");
    private final Process process;
    private final InputStreamReader replies;
    private final BrowserRuntimeRunner runner;
    private final long deadline;
    private final String target;
    private final transient BrowserDomainBootstrap domainBootstrap;
    private final boolean nekoTransport;
    private final boolean requiresManualOpen;
    private final boolean headlessReplay;
    private final String expectedDomainProvider;
    private transient volatile String frameLease;
    private String fillSurface;
    private volatile long frameLeaseExpiresAt;
    private long pageInputSequence;
    private transient volatile boolean recordingReattachSupported;
    private boolean awaitingReattachedFrame;
    private boolean bootstrapAttempted;
    private volatile boolean bootstrapAcknowledged;
    private boolean ownedReady;
    private final AtomicBoolean closed = new AtomicBoolean();
    private volatile String domainStopReason;
    private final BrowserRuntimeRunner.ProcessCleanup cleanup = new BrowserRuntimeRunner.ProcessCleanup();
    private volatile boolean cleaned;
    private boolean humanControlled;
    private boolean manualOnly;
    private boolean executing;
    private transient BrowserDomainReply.Binding domainBinding;
    private transient String domainLeaseId;
    private transient String domainDesktopSession;
    private transient BrowserDomainReply.Capability acknowledgedCapability;
    private transient BrowserTargetPolicy.RootReceipt domainRootReceipt;
    private final transient Map<String, CompletableFuture<JsonObject>> domainReplies = new ConcurrentHashMap<>();
    private long domainSequence;
    private boolean domainRebindAllowed;
    private final Set<String> retiredDomainContexts = new java.util.HashSet<>();
    private transient String domainCommand;
    private volatile FutureTask<JsonObject> executionReply;
    private volatile boolean humanPending;
    private final LinkedBlockingQueue<HumanCommand> humanCommands = new LinkedBlockingQueue<>(1);
    private transient volatile BrowserDesktopEndpoint desktop;
    private boolean desktopObserved;
    private volatile long desktopExpiresAt;
    private final transient Set<WebSocket> desktopSockets = ConcurrentHashMap.newKeySet();
    private final transient Map<Object, String> desktopPending = new ConcurrentHashMap<>();

    private final BrowserWorkspaceSlots slots;

    BrowserFlowProcess(BrowserRuntimeProperties properties, BrowserRuntimeRunner runner, String target, long deadline,
                       BrowserDomainBootstrap bootstrap, BrowserWorkspaceSlots slots, boolean recording) throws Exception {
        this.slots = slots;
        this.runner = runner;
        this.target = target;
        this.deadline = deadline;
        domainBootstrap = bootstrap;
        String transport = runner.workspaceTransport(recording);
        nekoTransport = "neko".equals(transport);
        expectedDomainProvider = properties.domainProvider();
        headlessReplay = properties.chromiumProxy() && !recording;
        if (properties.requiresDomainBootstrap() && bootstrap == null) throw failure("DOMAIN_UNVERIFIED");
        boolean requiresDirectBinding = !headlessReplay && (!nekoTransport || recording && !properties.getDirectRecordingTransport().isEmpty());
        requiresManualOpen = bootstrap != null && (requiresDirectBinding || bootstrap.targetPolicy() == null);
        if (bootstrap != null) {
            if (!properties.supportsManagedTransport(transport)) throw failure("BROWSER_EGRESS_REQUIRED");
            if (headlessReplay) {
                if (bootstrap.targetPolicy() == null) throw failure("DOMAIN_UNVERIFIED");
                var binding = bootstrap.targetPolicy().binding();
                if ("direct-recording".equals(binding.targetId()) || binding.rootFlowId().startsWith("direct-recording:v1:")
                        || binding.rootFlowId().startsWith("session:")) throw failure("DOMAIN_UNVERIFIED");
            }
            if (requiresDirectBinding && (bootstrap.targetPolicy() == null || !"direct-recording".equals(bootstrap.targetPolicy().binding().targetId())
                    || !bootstrap.targetPolicy().binding().rootFlowId().startsWith("direct-recording:v1:")
                    || !"INTERACTIVE".equals(bootstrap.executionMode()) || !"EXPLICIT_USER_START".equals(bootstrap.rootAdmission().source()))) {
                throw failure("DOMAIN_UNVERIFIED");
            }
            bootstrap.requireTarget(target, deadline);
        }
        var worker = properties.resolveWorker().resolveSibling("flow-worker.mjs");
        if (!properties.isEnabled()) throw failure("WORKER_MISSING");
        String workerProblem = properties.workerProblem(worker);
        if (workerProblem != null) throw failure(workerProblem);
        var builder = new ProcessBuilder(properties.getNode(), worker.toString());
        builder.redirectError(ProcessBuilder.Redirect.DISCARD);
        var env = builder.environment();
        env.clear();
        for (String name : new String[]{"PATH", "TMPDIR", "TEMP", "LANG", "LC_ALL", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY",
                "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy", "NODE_USE_ENV_PROXY"}) {
            String value = System.getenv(name);
            if (value != null) env.put(name, value);
        }
        runner.configureBedrockEnvironment(env);
        var home = properties.resolveArtifacts().resolve(".runtime-home");
        Files.createDirectories(home);
        env.put("HOME", home.toString());
        env.put("HERTZBEAT_BROWSER_ARTIFACT_DIR", properties.resolveArtifacts().resolve("1").toString());
        BrowserRuntimeRunner.configureWorkspaceEnvironment(env, properties, transport);
        BrowserRuntimeRunner.configureEgressEnvironment(env, properties, bootstrap != null);
        process = slots.start(builder, "BROWSER_SCOPE_BUSY");
        replies = new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8);
    }

    private String replayProfile;
    private boolean replayProfileSelected;

    public synchronized BrowserVisualResult execute(JsonObject task, BrowserInspectionLogin login, BrowserInspectionSession session,
            BrowserRuntimeRunner.ModelSnapshot model, long timeoutMs, BooleanSupplier cancelled) {
        if (closed.get() || !process.isAlive() || !target.equals(task.get("url").getAsString())) throw failure("BROWSER_FLOW_INVALID");
        if (executing) throw failure("WORKSPACE_BUSY");
        if (headlessReplay && task.has("manualOnly")) throw failure("WORKSPACE_TRANSPORT_MISMATCH");
        String requestedProfile = BrowserReplayProfile.read(task);
        String phase = text(task, "phase");
        if ("open".equals(phase)) {
            if (replayProfileSelected && !java.util.Objects.equals(replayProfile, requestedProfile)) throw failure("INVALID_REPLAY_PROFILE");
            replayProfile = requestedProfile;
            replayProfileSelected = true;
        } else if ("check".equals(phase) && !java.util.Objects.equals(replayProfile, requestedProfile)
                || requestedProfile != null && !java.util.Objects.equals(replayProfile, requestedProfile)) {
            throw failure("INVALID_REPLAY_PROFILE");
        }
        if ("check".equals(phase) && task.has("steps")) {
            for (var item : task.getAsJsonArray("steps")) {
                var step = BrowserSemanticSteps.parse(item.getAsJsonObject(), false);
                if (!BrowserSemanticSteps.replaySupported(step, target, replayProfile)) throw failure("BROWSER_REPLAY_UNSUPPORTED");
            }
        }
        boolean ownedOpening = domainBootstrap != null && !bootstrapAttempted && "open".equals(text(task, "phase"));
        if (headlessReplay && !bootstrapAcknowledged && !ownedOpening) throw failure("DOMAIN_UNVERIFIED");
        if (requiresManualOpen
                && (login != null || session != null || model != null || task.has("login") || task.has("session")
                || task.has("cache") || !task.has("steps") || !task.get("steps").isJsonArray() || !task.getAsJsonArray("steps").isEmpty()
                || !task.has("manualOnly") || !task.get("manualOnly").isJsonPrimitive()
                || !task.getAsJsonPrimitive("manualOnly").isBoolean() || !task.get("manualOnly").getAsBoolean()
                || !(ownedOpening || bootstrapAcknowledged && !ownedReady && "ready".equals(text(task, "phase"))))) {
            throw failure("WORKSPACE_MANUAL_ONLY");
        }
        long actionDeadline = Math.min(deadline, System.currentTimeMillis() + timeoutMs);
        while (humanControlled) {
            if (System.currentTimeMillis() >= actionDeadline) {
                close();
                throw failure("RUNTIME_TIMEOUT");
            }
            if (closed.get() || !process.isAlive() || cancelled.getAsBoolean()) {
                close();
                throw failure("RUNTIME_CANCELLED");
            }
            try { wait(100); }
            catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                close();
                throw failure("RUNTIME_CANCELLED");
            }
        }
        long remaining = actionDeadline - System.currentTimeMillis();
        if (remaining < 1000 || cancelled.getAsBoolean()) {
            close();
            throw failure(cancelled.getAsBoolean() ? "RUNTIME_CANCELLED" : "RUNTIME_TIMEOUT");
        }
        String id = UUID.randomUUID().toString();
        String token = UUID.randomUUID().toString();
        task = task.deepCopy();
        task.addProperty("id", "1");
        if (login != null) {
            var descriptor = JSON.toJsonTree(login).getAsJsonObject();
            descriptor.addProperty("deferred", login.deferred());
            descriptor.addProperty("releaseToken", token);
            task.add("login", descriptor);
        }
        if (session != null) task.add("session", JSON.toJsonTree(session.descriptor(token)));
        String revision = model == null ? "none" : model.revision();
        boolean modelFree = "check".equals(text(task, "phase")) && BrowserSemanticSteps.modelFree(task.get("steps"))
                || "login".equals(text(task, "phase")) && model == null;
        JsonObject request = JSON.toJsonTree(Map.of("protocolVersion", 2, "runId", id, "configRevision", revision,
                "timeoutMs", remaining, "task", task)).getAsJsonObject();
        var command = JSON.toJsonTree(Map.of("id", id, "type", "execute", "deadline", deadline, "request", request)).getAsJsonObject();
        if (ownedOpening) {
            command.add("domainBootstrap", domainBootstrap.command());
            bootstrapAttempted = true;
        }
        if (model != null) command.add("model", modelCommand(model));
        FutureTask<JsonObject> exchange = new FutureTask<>(() -> exchange(command, id, token, login, session, cancelled));
        executing = true;
        executionReply = exchange;
        Thread.startVirtualThread(exchange);
        long started = System.nanoTime();
        long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(remaining);
        try {
            while (true) {
                if (cancelled.getAsBoolean() || Thread.currentThread().isInterrupted()) throw failure("RUNTIME_CANCELLED");
                if (domainStopReason != null) throw failure(domainStopReason);
                if (System.nanoTime() >= end) throw failure("RUNTIME_TIMEOUT");
                if (exchange.isDone()) {
                    var result = runner.flowResult(id, revision, exchange.get(), modelFree);
                    if (result.passed() && "open".equals(text(task, "phase")) && task.has("manualOnly")
                            && task.get("manualOnly").isJsonPrimitive() && task.getAsJsonPrimitive("manualOnly").isBoolean()
                            && task.get("manualOnly").getAsBoolean()) manualOnly = true;
                    if (result.passed() && domainBootstrap != null && "ready".equals(text(task, "phase"))) ownedReady = true;
                    return result;
                }
                // Release the monitor so a paused login can serve its human command queue.
                wait(100);
            }
        } catch (Exception error) {
            if (ownedOpening) LOG.warn("Browser owned startup protocol: phase=EXCHANGE_FAILURE cause={}", startupFailureCategory(error));
            boolean interrupted = Thread.interrupted() || error instanceof InterruptedException;
            close();
            String reason = interrupted ? "RUNTIME_CANCELLED" : error.getMessage();
            if ("RUNTIME_CANCELLED".equals(reason) || "RUNTIME_TIMEOUT".equals(reason)
                    || domainStopReason != null && domainStopReason.equals(reason)) {
                JsonObject evidence = null;
                try { evidence = exchange.get(200, TimeUnit.MILLISECONDS); }
                catch (InterruptedException cancelledWhileReading) { interrupted = true; }
                catch (Exception unavailable) { /* A forced stop can have no final identity-bound evidence. */ }
                finally {
                    exchange.cancel(true);
                    if (interrupted) Thread.currentThread().interrupt();
                }
                return runner.stoppedFlowResult(id, revision, evidence, reason, started, cleaned, modelFree);
            }
            exchange.cancel(true);
            if (interrupted) Thread.currentThread().interrupt();
            if (ownedOpening && error instanceof java.util.concurrent.ExecutionException
                    && error.getCause() instanceof IllegalArgumentException rejected
                    && BrowserTargetPolicy.isFailureCode(rejected.getMessage())) throw rejected;
            if (error instanceof IllegalArgumentException known) throw known;
            throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
        } finally {
            executionReply = null;
            executing = false;
            notifyAll();
        }
    }

    /** Serialized with execution; a successful take can only occur between complete steps. */
    public synchronized BrowserWorkspaceReply workspace(BrowserWorkspaceCommand input) {
        if (closed.get() || !process.isAlive() || System.currentTimeMillis() >= deadline) throw failure("BROWSER_FLOW_CLOSED");
        if (headlessReplay) return new BrowserWorkspaceReply("WORKSPACE_TRANSPORT_MISMATCH", List.of());
        if (executing && !humanPending) return new BrowserWorkspaceReply("WORKSPACE_BUSY", java.util.List.of());
        boolean pageRecording = !nekoTransport && managedTargetPolicy();
        boolean heldPage = pageRecording && humanControlled;
        if (heldPage && System.currentTimeMillis() >= frameLeaseExpiresAt) {
            close();
            throw failure("BROWSER_FLOW_CLOSED");
        }
        if (pageRecording && Set.of("tap", "input").contains(input.action())) {
            return new BrowserWorkspaceReply("WORKSPACE_TRANSPORT_MISMATCH", List.of());
        }
        var command = JSON.toJsonTree(input).getAsJsonObject();
        try {
            var reply = exchangeWorkspace(command);
            if (heldPage && System.currentTimeMillis() >= frameLeaseExpiresAt) throw failure("BROWSER_FLOW_CLOSED");
            String recordingError = reply.has("recordingError") ? text(reply, "recordingError") : null;
            if (recordingError != null && reply.has("error") && !reply.get("error").isJsonNull()) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
            String error = text(reply, "error");
            if (!error.isEmpty()) {
                if (!java.util.Set.of("WORKSPACE_LIMIT", "WORKSPACE_COMMAND_REJECTED", "WORKSPACE_BUSY", "WORKSPACE_UNAVAILABLE",
                        "WORKSPACE_HUMAN_CONTROL_REQUIRED", "INVALID_WORKSPACE_COMMAND", "WORKSPACE_RECORDING_LIMIT",
                        "WORKSPACE_ACTION_UNCONFIRMED", "WORKSPACE_SENSITIVE", "WORKSPACE_FRAME_UNAVAILABLE",
                        "WORKSPACE_REMOTE_UNAVAILABLE",
                        "WORKSPACE_STALE_FRAME", "WORKSPACE_RECORDING_UNSUPPORTED", "WORKSPACE_RECORDING_LOGIN_REQUIRED",
                        "WORKSPACE_RECORDING_INCOMPLETE", "PAGE_LOAD_FAILED", "AUTH_FORM_UNSUPPORTED", "AUTH_SUCCESS_NOT_CONFIRMED",
                        "AUTH_STALE_CONTROL").contains(error)) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                if (Set.of("WORKSPACE_ACTION_UNCONFIRMED", "WORKSPACE_LIMIT", "WORKSPACE_REMOTE_UNAVAILABLE").contains(error)) close();
                if (!"WORKSPACE_BUSY".equals(error)
                        && (Set.of("record", "stop", "release").contains(input.action()) || !"WORKSPACE_STALE_FRAME".equals(error)
                        && !("captureOrigin".equals(input.action()) && Set.of("WORKSPACE_COMMAND_REJECTED", "INVALID_WORKSPACE_COMMAND").contains(error)))) {
                    recordingReattachSupported = false;
                }
                if (RECORDING_ERRORS.contains(error)) logRecordingResult(input, error);
                return new BrowserWorkspaceReply(error, java.util.List.of());
            }
            boolean recordingContinuity = recordingError != null && !"WORKSPACE_BUSY".equals(recordingError);
            if (recordingError != null) {
                if (!reply.has("steps") || !reply.get("steps").isJsonArray()) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                if (recordingContinuity) {
                    var previous = desktop;
                    boolean legacyScreenshot = "frame".equals(input.action()) && !desktopObserved
                            && reply.has("frame") && !reply.has("desktop");
                    if (!RECORDING_ERRORS.contains(recordingError) || !Set.of("record", "stop", "frame").contains(input.action())
                            || reply.getAsJsonArray("steps").size() != 0 || !humanControlled
                            || !legacyScreenshot && (!reply.has("desktop") || previous == null || !desktopAvailable(previous.sessionId()))) {
                        throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                    }
                } else if (!Set.of("frame", "stop").contains(input.action())) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
            }
            var steps = new java.util.ArrayList<BrowserWorkspaceReply.Step>();
            if (reply.has("steps")) {
                if ((!Set.of("stop", "frame", "captureOrigin").contains(input.action()) && !("record".equals(input.action()) && recordingContinuity))
                        || !reply.get("steps").isJsonArray()
                        || reply.getAsJsonArray("steps").size() > BrowserInspectionStep.MAX_RECORDED_ACTIONS) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                for (var item : reply.getAsJsonArray("steps")) {
                    var checked = BrowserSemanticSteps.parse(item.getAsJsonObject(), true);
                    steps.add(new BrowserWorkspaceReply.Step(checked));
                }
            }
            BrowserWorkspaceReply.RecordingAuthentication recordingAuthentication = null;
            if (reply.has("recordingAuthentication")) {
                if (!Set.of("record", "frame", "stop", "captureOrigin").contains(input.action())
                        || !reply.get("recordingAuthentication").isJsonObject()) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                recordingAuthentication = BrowserWorkspaceReply.RecordingAuthentication.parse(
                        reply.getAsJsonObject("recordingAuthentication"), steps.size());
            }
            BrowserWorkspaceReply.RecordingBoundary recordingBoundary = null;
            if (reply.has("recordingBoundary")) {
                if (!Set.of("record", "frame", "stop", "captureOrigin").contains(input.action())
                        || !reply.get("recordingBoundary").isJsonObject()) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                recordingBoundary = BrowserWorkspaceReply.RecordingBoundary.parse(reply.getAsJsonObject("recordingBoundary"), steps.size());
            }
            if ("take".equals(input.action())) humanControlled = true;
            BrowserWorkspaceReply.Authentication authentication = null;
            if (reply.has("authentication")) {
                if (reply.has("steps") || reply.has("frame") && !"frame".equals(input.action())) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                authentication = BrowserWorkspaceAuthentication.parse(reply.getAsJsonObject("authentication"));
            }
            if ("release".equals(input.action()) || "resume".equals(input.action())
                    && authentication != null && "resumed".equals(authentication.state())) {
                humanControlled = false;
                notifyAll();
            }
            BrowserWorkspaceReply.Frame frame = null;
            if (reply.has("frame")) {
                if (!"frame".equals(input.action())) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                frame = BrowserWorkspaceFrames.parse(reply.getAsJsonObject("frame"));
            }
            if (reply.has("leaseExpiresAt") && (!reply.get("leaseExpiresAt").isJsonPrimitive()
                    || !reply.getAsJsonPrimitive("leaseExpiresAt").isNumber())) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
            Long leaseExpiresAt = reply.has("leaseExpiresAt") ? reply.get("leaseExpiresAt").getAsBigDecimal().longValueExact() : null;
            if (leaseExpiresAt != null && (leaseExpiresAt > deadline || leaseExpiresAt > System.currentTimeMillis() + 300_000)) {
                throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
            }
            if (reply.has("desktop")) {
                if (!nekoTransport || !Set.of("take", "frame", "record", "stop", "captureOrigin").contains(input.action()) || leaseExpiresAt == null
                        || leaseExpiresAt <= System.currentTimeMillis()) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                var checked = BrowserDesktopEndpoint.parse(reply.getAsJsonObject("desktop"));
                var previous = desktop;
                if ((Set.of("record", "stop", "captureOrigin").contains(input.action()) || recordingContinuity)
                        && (!humanControlled || previous == null || !previous.equals(checked))) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                if (previous != null && !previous.sessionId().equals(checked.sessionId())) clearDesktop();
                desktopObserved = true;
                desktop = checked;
                desktopExpiresAt = leaseExpiresAt;
            } else if (desktop != null && leaseExpiresAt != null) {
                desktopExpiresAt = leaseExpiresAt;
            }
            if (pageRecording && humanControlled) {
                if ("take".equals(input.action())) {
                    if (leaseExpiresAt == null || leaseExpiresAt <= System.currentTimeMillis()) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                    if (!awaitingReattachedFrame) frameLease = null;
                }
                if (leaseExpiresAt != null) frameLeaseExpiresAt = leaseExpiresAt;
            }
            if ("release".equals(input.action()) || "resume".equals(input.action())
                    && authentication != null && "resumed".equals(authentication.state())) clearDesktop();
            if ("record".equals(input.action())) {
                recordingReattachSupported = recordingError == null && (!reply.has("error") || reply.get("error").isJsonNull())
                        && holdsRecordingPage() && new JsonPrimitive(true).equals(reply.get("recordingReattachSupported"));
            } else if (recordingContinuity || "stop".equals(input.action()) && recordingError == null) {
                recordingReattachSupported = false;
            }
            if (recordingContinuity) logRecordingResult(input, recordingError);
            return new BrowserWorkspaceReply(null, steps, frame, leaseExpiresAt, authentication, recordingError, null, recordingAuthentication, recordingBoundary);
        } catch (Exception failed) {
            close();
            if (failed instanceof InterruptedException) Thread.currentThread().interrupt();
            throw failure("WORKSPACE_ACTION_UNCONFIRMED");
        }
    }

    private JsonObject exchangeWorkspace(JsonObject command) throws Exception {
        command.addProperty("type", "workspace");
        command.addProperty("deadline", deadline);
        var exchange = new FutureTask<>(() -> {
            if (!humanPending) {
                send(command);
                return read();
            }
            var pending = new HumanCommand(command, new CompletableFuture<>());
            if (!humanCommands.offer(pending)) throw failure("WORKSPACE_BUSY");
            return pending.reply().get();
        });
        Thread.startVirtualThread(exchange);
        try {
            var reply = exchange.get(Math.max(1, Math.min(4000, deadline - System.currentTimeMillis())), TimeUnit.MILLISECONDS);
            if (!command.get("id").equals(reply.get("id")) || !"workspace".equals(text(reply, "kind"))) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
            return reply;
        } finally { exchange.cancel(true); }
    }

    private boolean holdsRecordingPage() {
        return available() && !headlessReplay && !nekoTransport && managedTargetPolicy() && "INTERACTIVE".equals(domainBootstrap.executionMode())
                && domainBinding != null && domainRootReceipt != null && manualOnly && ownedReady && humanControlled && !executing && !humanPending
                && System.currentTimeMillis() < frameLeaseExpiresAt;
    }

    public synchronized boolean canReattachRecording() {
        return recordingReattachSupported && holdsRecordingPage();
    }

    /** The Manager holds the writer fence and has synchronized the new document's approved policy. */
    public synchronized long reattachRecording() {
        if (!canReattachRecording()) throw failure("WORKSPACE_HUMAN_CONTROL_REQUIRED");
        var command = new JsonObject();
        command.addProperty("id", UUID.randomUUID().toString());
        command.addProperty("action", "reattachRecording");
        try {
            var reply = exchangeWorkspace(command);
            if (!reply.keySet().equals(Set.of("kind", "id", "recordingContinues", "leaseExpiresAt"))
                    || !new JsonPrimitive(true).equals(reply.get("recordingContinues"))) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
            long now = System.currentTimeMillis();
            long expiry = BrowserPageReply.integer(reply, "leaseExpiresAt", now + 1, Math.min(deadline, now + 300_000));
            if (!canReattachRecording()) throw failure("WORKSPACE_ACTION_UNCONFIRMED");
            // Retain the previous ID solely to reject its reuse on the first view of the rotated lease.
            awaitingReattachedFrame = true;
            pageInputSequence = 0;
            frameLeaseExpiresAt = expiry;
            return expiry;
        } catch (Exception failed) {
            close();
            if (failed instanceof InterruptedException) Thread.currentThread().interrupt();
            throw failure("WORKSPACE_ACTION_UNCONFIRMED");
        }
    }

    /** Private expiry receipt for Manager. Only the projected reply enters the HTTP response. */
    public record PageResult(BrowserPageReply reply, Long leaseExpiresAt) { }

    public synchronized PageResult page(BrowserDomainReply.Binding binding, BrowserPageCommand command) {
        if (headlessReplay || nekoTransport || !managedTargetPolicy() || !"INTERACTIVE".equals(domainBootstrap.executionMode())) {
            return new PageResult(BrowserPageReply.failed("WORKSPACE_TRANSPORT_MISMATCH"), null);
        }
        requireDomain(binding);
        if (!binding.equals(domainBinding) || domainRootReceipt == null) throw failure("DOMAIN_UNVERIFIED");
        if (!manualOnly || !ownedReady || !humanControlled || executing || humanPending || System.currentTimeMillis() >= frameLeaseExpiresAt) {
            return new PageResult(BrowserPageReply.failed("WORKSPACE_HUMAN_CONTROL_REQUIRED"), null);
        }
        if (command.interaction() != null && (awaitingReattachedFrame || !command.interaction().leaseId().equals(frameLease))) {
            return new PageResult(BrowserPageReply.failed("WORKSPACE_STALE_FRAME"), null);
        }
        try {
            var raw = exchangeWorkspace(JSON.toJsonTree(command).getAsJsonObject());
            var reply = BrowserPageReply.parse(raw, "view".equals(command.action()), command.picksAssertion());
            requireDomain(binding);
            if (System.currentTimeMillis() >= frameLeaseExpiresAt) throw failure("WORKSPACE_ACTION_UNCONFIRMED");
            if (reply.error() != null) {
                if (Set.of("WORKSPACE_LIMIT", "WORKSPACE_ACTION_UNCONFIRMED", "WORKSPACE_REMOTE_UNAVAILABLE").contains(reply.error())) close();
                if (RECORDING_ERRORS.contains(reply.error()) || "WORKSPACE_SENSITIVE".equals(reply.error()) || command.interaction() != null
                        && Set.of("WORKSPACE_STALE_FRAME", "WORKSPACE_INPUT_SEQUENCE").contains(reply.error())) recordingReattachSupported = false;
                return new PageResult(reply, null);
            }
            long now = System.currentTimeMillis();
            long expiry = BrowserPageReply.integer(raw, "leaseExpiresAt", now + 1, Math.min(deadline, now + 300_000));
            if (reply.frame() != null) {
                String observed = reply.frame().leaseId();
                if (awaitingReattachedFrame ? observed.equals(frameLease) || reply.inputSequence() != 0
                        : frameLease != null && (!frameLease.equals(observed) || pageInputSequence != reply.inputSequence())) {
                    throw failure("WORKSPACE_ACTION_UNCONFIRMED");
                }
                awaitingReattachedFrame = false;
                frameLease = observed;
                fillSurface = Boolean.TRUE.equals(reply.frame().credentialFillSupported()) ? reply.frame().id() : null;
                pageInputSequence = reply.inputSequence();
            } else {
                long sequence = command.interaction().sequence();
                // The worker may acknowledge its one exact retry. Only its cursor survives this exchange in Collector.
                if ((sequence != pageInputSequence && sequence != pageInputSequence + 1)
                        || reply.inputSequence() != null && sequence != reply.inputSequence()) throw failure("WORKSPACE_ACTION_UNCONFIRMED");
                pageInputSequence = sequence;
            }
            frameLeaseExpiresAt = expiry;
            return new PageResult(reply, expiry);
        } catch (Exception failed) {
            close();
            if (failed instanceof InterruptedException) Thread.currentThread().interrupt();
            throw failure("WORKSPACE_ACTION_UNCONFIRMED");
        }
    }

    /** Private target-only state exchange; callers must hold the live recording writer fence. */
    public synchronized void fillRecordingCredential(BrowserDomainReply.Binding binding, BrowserRecordingFill input, BrowserInspectionLogin login) {
        long end = Math.min(deadline, System.currentTimeMillis() + 8000);
        Runnable guard = () -> {
            if (headlessReplay || nekoTransport || !managedTargetPolicy() || !manualOnly || !humanControlled || !ownedReady
                    || executing || humanPending || !"INTERACTIVE".equals(domainBootstrap.executionMode())
                    || !available() || domainRootReceipt == null) throw failure("RECORDING_FILL_UNAVAILABLE");
            requireDomain(binding);
            if (!binding.equals(domainBinding) || awaitingReattachedFrame || !input.frameId().equals(fillSurface)
                    || !input.leaseId().equals(frameLease) || System.currentTimeMillis() >= Math.min(end, frameLeaseExpiresAt)) {
                throw failure("RECORDING_FILL_STALE");
            }
        };
        try {
            input.exchange(login, deadline, guard, message -> fillExchange(message, end));
        } catch (IllegalArgumentException e) {
            if ("BROWSER_FLOW_PROTOCOL_ERROR".equals(e.getMessage())) {
                close();
                throw failure("RECORDING_FILL_UNCONFIRMED");
            }
            throw e;
        }
    }

    private JsonObject fillExchange(JsonObject message, long end) {
        FutureTask<JsonObject> result = new FutureTask<>(() -> {
            send(message);
            return read(2048);
        });
        Thread.startVirtualThread(result);
        try {
            return result.get(Math.max(1, end - System.currentTimeMillis()), TimeUnit.MILLISECONDS);
        } catch (Exception lost) {
            result.cancel(true);
            close();
            if (lost instanceof InterruptedException) Thread.currentThread().interrupt();
            throw failure("RECORDING_FILL_UNCONFIRMED");
        }
    }

    /** Private target-only state exchange; callers must hold the live recording writer fence. */
    public synchronized String sessionSnapshot(String readyText) {
        if (!manualOnly || !humanControlled || executing || humanPending || !available()
                || readyText == null || readyText.isBlank() || readyText.length() > 500) throw failure("SESSION_SAVE_DENIED");
        String id = UUID.randomUUID().toString();
        var command = JSON.toJsonTree(Map.of("type", "sessionSnapshot", "id", id,
                "deadline", deadline, "readyText", readyText)).getAsJsonObject();
        FutureTask<JsonObject> exchange = new FutureTask<>(() -> {
            send(command);
            return read();
        });
        Thread.startVirtualThread(exchange);
        try {
            var reply = exchange.get(Math.max(1, Math.min(4000, deadline - System.currentTimeMillis())), TimeUnit.MILLISECONDS);
            if (!available() || !id.equals(text(reply, "id")) || !"sessionSnapshot".equals(text(reply, "kind"))) {
                throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
            }
            if (reply.has("error")) {
                String code = text(reply, "error");
                if (!reply.keySet().equals(Set.of("kind", "id", "error"))
                        || !Set.of("AUTH_SUCCESS_NOT_CONFIRMED", "SESSION_STATE_LIMIT", "SESSION_SAVE_DENIED", "WORKSPACE_CLOSED",
                        "WORKSPACE_MANUAL_ONLY", "WORKSPACE_HUMAN_CONTROL_REQUIRED", "WORKSPACE_BUSY", "INVALID_DEADLINE",
                        "WORKSPACE_COMMAND_REJECTED", "SESSION_SNAPSHOT_REJECTED").contains(code)) {
                    throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                }
                throw failure(code);
            }
            if (!reply.keySet().equals(Set.of("kind", "id", "storageState")) || !reply.get("storageState").isJsonObject()) {
                throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
            }
            var captured = reply.getAsJsonObject("storageState");
            if (!captured.keySet().equals(Set.of("cookies", "origins")) || !captured.get("cookies").isJsonArray()
                    || !captured.get("origins").isJsonArray()) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
            String state = captured.toString();
            if (state.length() > 262144) throw failure("SESSION_STATE_LIMIT");
            return state;
        } catch (Exception failed) {
            exchange.cancel(true);
            if (failed instanceof InterruptedException) Thread.currentThread().interrupt();
            if (failed instanceof IllegalArgumentException known) {
                if ("BROWSER_FLOW_PROTOCOL_ERROR".equals(known.getMessage())) close();
                throw known;
            }
            close();
            throw failure("SESSION_SAVE_DENIED");
        }
    }

    private void logRecordingResult(BrowserWorkspaceCommand input, String code) {
        var current = desktop;
        LOG.info("Browser workspace recording result: commandId={}, action={}, code={}, live={}", input.id(), input.action(), code,
                current != null && humanControlled && desktopAvailable(current.sessionId()));
    }

    public boolean available() { return !closed.get() && process.isAlive() && System.currentTimeMillis() < deadline; }

    public boolean headlessReplay() { return headlessReplay; }

    /** The manager holds its current actor/client lease fence; this channel never admits a workspace action. */
    public synchronized BrowserDomainReply domainPending(BrowserDomainReply.Binding binding) {
        requireDomain(binding);
        var command = JSON.toJsonTree(Map.of("type", "domainPending", "binding", binding)).getAsJsonObject();
        return domainExchange(command, binding, null, null, null);
    }

    public synchronized BrowserDomainReply domainApply(BrowserDomainReply.Binding binding, long sequence, String nonce,
            String intentId, java.util.List<String> allowlist, BrowserDomainReply.Epoch epoch) {
        return domainApply(binding, sequence, nonce, intentId, allowlist, epoch, null, null);
    }

    /** Resource and document decisions share one private sequence fence, while their permissions remain distinct. */
    public synchronized BrowserDomainReply domainApply(BrowserDomainReply.Binding binding, long sequence, String nonce,
            String intentId, java.util.List<String> allowlist, BrowserDomainReply.Epoch epoch,
            BrowserTargetPolicy targetPolicy, String intentDecision) {
        return domainApply(binding, sequence, nonce, intentId, allowlist, epoch, targetPolicy, intentDecision, List.of());
    }

    /** Document address pins never inherit a resource transport grant for the same origin. */
    public synchronized BrowserDomainReply domainApply(BrowserDomainReply.Binding binding, long sequence, String nonce,
            String intentId, java.util.List<String> allowlist, BrowserDomainReply.Epoch epoch,
            BrowserTargetPolicy targetPolicy, String intentDecision, List<BrowserTargetPolicy.Grant> documentGrants) {
        return domainApply(binding, sequence, nonce, intentId, allowlist, epoch, targetPolicy, intentDecision, documentGrants, List.of());
    }

    /** Full sync includes explicit per-purpose restrictions as well as positive address pins. */
    public synchronized BrowserDomainReply domainApply(BrowserDomainReply.Binding binding, long sequence, String nonce,
            String intentId, java.util.List<String> allowlist, BrowserDomainReply.Epoch epoch, BrowserTargetPolicy targetPolicy,
            String intentDecision, List<BrowserTargetPolicy.Grant> documentGrants, List<BrowserTargetPolicy.Denial> denials) {
        requireDomain(binding);
        if (intentId != null) BrowserDomainReply.uuid(intentId);
        BrowserDomainReply.uuid(nonce);
        if (epoch == null) throw BrowserDomainReply.invalid();
        if (allowlist == null || allowlist.size() > 128) throw BrowserDomainReply.invalid();
        var origins = allowlist.stream().map(targetPolicy == null ? BrowserDomainReply::canonicalOrigin : BrowserTargetPolicy::canonicalOrigin).toList();
        if (new java.util.HashSet<>(origins).size() != origins.size()) throw BrowserDomainReply.invalid();
        var command = JSON.toJsonTree(Map.of("type", "domainApply", "binding", binding, "seq", sequence,
                "nonce", nonce, "allowlist", origins, "epoch", epoch)).getAsJsonObject();
        command.add("intentId", intentId == null ? com.google.gson.JsonNull.INSTANCE : new com.google.gson.JsonPrimitive(intentId));
        if (targetPolicy != null) {
            requireTargetBinding(targetPolicy.binding());
            if (intentId == null ? intentDecision != null : intentDecision == null || !Set.of("ALLOW", "DENY").contains(intentDecision)) {
                throw BrowserDomainReply.invalid();
            }
            command.add("targetPolicy", JSON.toJsonTree(targetPolicy));
            command.add("intentDecision", intentDecision == null ? com.google.gson.JsonNull.INSTANCE : new com.google.gson.JsonPrimitive(intentDecision));
            if (documentGrants == null || documentGrants.size() > BrowserTargetPolicy.GRANT_LIMIT) throw BrowserDomainReply.invalid();
            command.add("documentGrants", JSON.toJsonTree(documentGrants));
            if (denials == null || denials.size() > BrowserTargetPolicy.DENIAL_LIMIT) throw BrowserDomainReply.invalid();
            command.add("denials", JSON.toJsonTree(denials));
        } else if (domainBootstrap != null && domainBootstrap.targetPolicy() != null) throw BrowserDomainReply.invalid();
        return domainMutation(command, binding, sequence, nonce, epoch);
    }

    public synchronized BrowserTargetPolicy.RootReceipt rootAdmission() { return bootstrapAcknowledged ? domainRootReceipt : null; }

    private void requireTargetBinding(BrowserTargetPolicy.Binding candidate) {
        if (domainBootstrap == null || domainBootstrap.targetPolicy() == null) throw BrowserDomainReply.invalid();
        var expected = domainBootstrap.targetPolicy().binding();
        if (!expected.principal().equals(candidate.principal()) || !expected.workspace().equals(candidate.workspace())
                || !expected.rootFlowId().equals(candidate.rootFlowId()) || !expected.targetId().equals(candidate.targetId())
                || !expected.collectorZone().equals(candidate.collectorZone()) || !expected.browserSessionId().equals(candidate.browserSessionId())
                || expected.expiresAt() != candidate.expiresAt()) throw rejectDomain("DOMAIN_STALE");
    }

    private int domainFrameLimit() { return domainBootstrap != null && domainBootstrap.targetPolicy() != null ? 524_288 : 98_304; }

    /** Revocation retains the current owner generation; only an acknowledged workspace release may unbind it. */
    public synchronized BrowserDomainReply domainReset(BrowserDomainReply.Binding binding, long sequence, String nonce,
            BrowserDomainReply.Epoch epoch) {
        requireDomain(binding);
        BrowserDomainReply.uuid(nonce);
        if (epoch == null) throw BrowserDomainReply.invalid();
        var command = JSON.toJsonTree(Map.of("type", "domainReset", "binding", binding, "seq", sequence,
                "nonce", nonce, "epoch", epoch)).getAsJsonObject();
        if (domainBootstrap != null && domainBootstrap.targetPolicy() != null) {
            var empty = new BrowserTargetPolicy(BrowserTargetPolicy.PROTOCOL, domainBootstrap.targetPolicy().binding(), List.of(),
                    domainCapability().networkPolicyFingerprint());
            command.add("targetPolicy", JSON.toJsonTree(empty));
            command.add("documentGrants", JSON.toJsonTree(List.of()));
            command.add("denials", JSON.toJsonTree(List.of()));
            command.add("intentId", com.google.gson.JsonNull.INSTANCE);
            command.add("intentDecision", com.google.gson.JsonNull.INSTANCE);
        }
        var receipt = domainMutation(command, binding, sequence, nonce, epoch);
        if (domainBootstrap != null && domainBootstrap.targetPolicy() != null && "APPLIED".equals(receipt.status())) {
            if (retiredDomainContexts.size() >= 128) throw rejectDomain("DOMAIN_STALE");
            retiredDomainContexts.add(binding.contextId());
            domainBinding = null;
            domainRebindAllowed = true;
        }
        return receipt;
    }

    public synchronized BrowserDomainReply.Capability domainCapability() {
        if (!available() || !bootstrapAcknowledged || acknowledgedCapability == null) throw failure("DOMAIN_UNVERIFIED");
        return acknowledgedCapability;
    }

    public boolean managedTargetPolicy() { return domainBootstrap != null && domainBootstrap.targetPolicy() != null; }

    private void requireDomain(BrowserDomainReply.Binding binding) {
        if (domainBootstrap != null && domainBootstrap.targetPolicy() != null) {
            if (!bootstrapAcknowledged || !available()) throw failure("DOMAIN_CLOSED");
            if (binding == null || binding.deadline() != deadline || !domainBootstrap.binding().leaseId().equals(binding.leaseId())
                    || retiredDomainContexts.contains(binding.contextId()) || domainBinding != null && !domainBinding.equals(binding)
                    || domainBinding == null && !domainRebindAllowed) throw rejectDomain("DOMAIN_STALE");
            return;
        }
        if (!available()) throw failure("DOMAIN_CLOSED");
        if (domainBootstrap == null || !manualOnly || !humanControlled || executing || humanPending || desktop == null
                || !desktopAvailable(desktop.sessionId())) throw failure("DOMAIN_UNVERIFIED");
        if (binding == null) throw BrowserDomainReply.invalid();
        if (binding.deadline() != deadline || domainLeaseId != null && !domainLeaseId.equals(binding.leaseId())
                || domainBinding != null && (!domainBinding.equals(binding)
                    || domainDesktopSession != null && !desktop.sessionId().equals(domainDesktopSession))) {
            throw rejectDomain("DOMAIN_STALE");
        }
    }

    private BrowserDomainReply domainMutation(JsonObject command, BrowserDomainReply.Binding binding, long sequence,
            String nonce, BrowserDomainReply.Epoch epoch) {
        BrowserDomainReply.uuid(nonce);
        if (epoch == null || sequence < 1 || sequence > BrowserDomainReply.MAX_SAFE_INTEGER) throw BrowserDomainReply.invalid();
        String signature = command.toString();
        if (domainBinding == null && !domainRebindAllowed || sequence < domainSequence || sequence == domainSequence && !signature.equals(domainCommand)) {
            throw rejectDomain("DOMAIN_STALE");
        }
        var reply = domainExchange(command, binding, sequence, nonce, epoch);
        domainSequence = sequence;
        domainCommand = signature;
        return reply;
    }

    private BrowserDomainReply domainExchange(JsonObject command, BrowserDomainReply.Binding binding, Long sequence,
            String nonce, BrowserDomainReply.Epoch epoch) {
        String id = UUID.randomUUID().toString();
        String type = text(command, "type");
        command.addProperty("id", id);
        if (command.toString().getBytes(StandardCharsets.UTF_8).length > domainFrameLimit()) throw BrowserDomainReply.invalid();
        var current = desktop;
        boolean targetMode = domainBootstrap != null && domainBootstrap.targetPolicy() != null;
        if (!available() || current == null && !targetMode) throw failure("DOMAIN_CLOSED");
        String sessionId = current == null ? null : current.sessionId();
        var activeExecution = executionReply;
        var exchange = new FutureTask<>(() -> {
            if (targetMode && activeExecution != null && !activeExecution.isDone()) {
                var response = new CompletableFuture<JsonObject>();
                domainReplies.put(id, response);
                try {
                    send(command);
                    while (!response.isDone()) {
                        if (activeExecution.isDone()) return read(domainFrameLimit());
                        try { return response.get(100, TimeUnit.MILLISECONDS); }
                        catch (java.util.concurrent.TimeoutException waiting) { /* The execution reader owns this stream until its result. */ }
                    }
                    return response.get();
                } finally { domainReplies.remove(id); }
            }
            send(command);
            return read(domainFrameLimit());
        });
        Thread.startVirtualThread(exchange);
        // Target polling can include a bounded native DNS inspection; retain the legacy poll limit.
        long timeoutMs = "domainPending".equals(type) && !targetMode ? 4_000 : 15_000;
        try {
            boolean continuation = "domainApply".equals(type) && command.has("intentId") && !command.get("intentId").isJsonNull();
            var rawReply = exchange.get(Math.max(1, Math.min(timeoutMs, deadline - System.currentTimeMillis())), TimeUnit.MILLISECONDS);
            var parsedReply = diagnosticEnvelope(rawReply);
            if (parsedReply != rawReply) {
                LOG.warn("Browser domain worker diagnostic: stage={}", rawReply.get("diagnostic").getAsString());
            }
            var reply = BrowserDomainReply.parse(parsedReply, type, id, binding, sequence, nonce, epoch, continuation);
            requireDomain(binding);
            if (sessionId != null && (desktop == null || !sessionId.equals(desktop.sessionId()))
                    || acknowledgedCapability != null && !acknowledgedCapability.equals(reply.capability())) {
                throw failure("DOMAIN_STALE");
            }
            if (!reply.capability().matches(expectedDomainProvider, targetMode)) throw failure("DOMAIN_UNVERIFIED");
            domainBinding = binding;
            domainRebindAllowed = false;
            domainLeaseId = binding.leaseId();
            domainDesktopSession = sessionId;
            return reply;
        } catch (Exception failure) {
            exchange.cancel(true);
            if (failure instanceof InterruptedException) Thread.currentThread().interrupt();
            String message = failure.getMessage();
            String code = failure instanceof IllegalArgumentException && message != null && (message.matches("DOMAIN_[A-Z_]+")
                    || Set.of("BROWSER_TARGET_AUTHORIZATION_REQUIRED", "BROWSER_TARGET_HARD_DENY", "BROWSER_TARGET_DNS_UNRESOLVED", "BROWSER_TARGET_LIMIT",
                            "BROWSER_TARGET_WEBSOCKET_UNSUPPORTED", "BROWSER_TARGET_POLICY_CONFLICT", "BROWSER_TARGET_REALM_CHANGED").contains(message))
                    ? message : "DOMAIN_APPLY_FAILED";
            LOG.warn("Browser domain exchange rejected: operation={}, reason={}",
                    Set.of("domainPending", "domainApply", "domainReset").contains(type) ? type : "UNKNOWN", diagnosticFailure(failure));
            throw rejectDomain(code);
        }
    }

    static JsonObject diagnosticEnvelope(JsonObject reply) {
        if (reply == null || !reply.has("errorCode") || !reply.has("diagnostic")
                || !reply.get("diagnostic").isJsonPrimitive() || !reply.getAsJsonPrimitive("diagnostic").isString()) return reply;
        String stage = reply.get("diagnostic").getAsString();
        if (!Set.of("TARGET_OBSERVATION_GENERATION_INVALID", "TARGET_OBSERVATION_METADATA_INVALID",
                "TARGET_OBSERVATION_SNAPSHOT_CHANGED", "PUBLIC_WITHOUT_BROWSER_PURPOSE", "PUBLIC_DOCUMENT_PIN",
                "PRIVATE_WITHOUT_BROWSER_PURPOSE").contains(stage)) return reply;
        // Preserve strict binding, id, kind, error code and remaining-field validation in BrowserDomainReply.
        var envelope = reply.deepCopy();
        envelope.remove("diagnostic");
        return envelope;
    }

    /** Untrusted pre-ack data is diagnostic only, never an accepted result or an authorization receipt. */
    static String startupResultMetadata(JsonObject envelope) {
        JsonObject result = envelope != null && envelope.has("result") && envelope.get("result").isJsonObject()
                ? envelope.getAsJsonObject("result") : null;
        JsonObject diagnostic = result != null && result.has("diagnostic") && result.get("diagnostic").isJsonObject()
                ? result.getAsJsonObject("diagnostic") : null;
        return "status=" + startupEnum(result, "status", Set.of("PASSED", "FAILED", "REJECTED", "CANCELLED"))
                + ",stage=" + startupEnum(result, "stage", Set.of("PRECHECK", "BROWSER_START", "NAVIGATION", "STEP", "TIMEOUT", "CANCELLED", "COMPLETE"))
                + ",failure=" + startupEnum(result, "failureKind", Set.of("RUNTIME_FAILURE", "RUNTIME_TIMEOUT", "RUNTIME_CANCELLED",
                        "INVALID_TARGET_URL", "PAGE_LOAD_FAILED", "PAGE_READY_TIMEOUT", "NAVIGATION_FAILURE", "WORKER_PROTOCOL_ERROR",
                        "BROWSER_TARGET_AUTHORIZATION_REQUIRED", "BROWSER_TARGET_HARD_DENY", "BROWSER_TARGET_DNS_UNRESOLVED",
                        "BROWSER_TARGET_POLICY_CONFLICT", "BROWSER_TARGET_REALM_CHANGED"))
                + ",code=" + startupEnum(diagnostic, "errorCode", Set.of("NONE", "DOMAIN_UNVERIFIED", "DOMAIN_INVALID", "DOMAIN_APPLY_FAILED",
                        "BROWSER_EGRESS_UNSUPPORTED_PLATFORM", "BROWSER_EGRESS_CONFIGURATION_INVALID", "BROWSER_EGRESS_PROXY_MISSING",
                        "BROWSER_EGRESS_TOOL_MISSING", "BROWSER_EGRESS_CHROMIUM_MISSING", "BROWSER_EGRESS_REQUIRED",
                        "BROWSER_EGRESS_LAUNCH_FAILED", "BROWSER_EGRESS_UNVERIFIED", "BROWSER_EGRESS_CLEANUP_FAILED",
                        "BROWSER_EGRESS_NATIVE_PROTOCOL_REQUIRED", "BROWSER_EGRESS_OPERATOR_CONFIG_REQUIRED",
                        "BROWSER_EGRESS_TARGET_BINDING_REQUIRED", "BROWSER_EGRESS_CLOSED", "ENOENT", "EACCES",
                        "ERR_MODULE_NOT_FOUND", "ERR_PACKAGE_PATH_NOT_EXPORTED"));
    }

    static String startupEnvelopeMetadata(JsonObject reply, String expectedId) {
        boolean present = reply != null && reply.has("id") && reply.get("id").isJsonPrimitive()
                && reply.getAsJsonPrimitive("id").isString();
        return "kind=" + startupEnum(reply, "kind", Set.of("error", "result", "domainBootstrap", "workspace", "keepalive", "credential", "session", "human"))
                + ",error=" + startupEnum(reply, "error", Set.of("BROWSER_FLOW_PROTOCOL_ERROR", "INVALID_COMMAND", "INVALID_DEADLINE",
                        "WORKSPACE_MANUAL_ONLY", "WORKSPACE_UNAVAILABLE", "WORKSPACE_BUSY", "WORKSPACE_SENSITIVE",
                        "WORKSPACE_HUMAN_CONTROL", "WORKSPACE_ACTION_UNCONFIRMED"))
                + ",idPresent=" + present + ",idMatches=" + (present && expectedId != null && expectedId.equals(reply.get("id").getAsString()));
    }

    private static String startupEnum(JsonObject object, String key, Set<String> allowed) {
        if (object == null || !object.has(key) || object.get(key).isJsonNull()) return "NONE";
        if (!object.get(key).isJsonPrimitive() || !object.getAsJsonPrimitive(key).isString()) return "OTHER";
        String value = object.get(key).getAsString();
        return allowed.contains(value) ? value : "OTHER";
    }

    static String startupFailureCategory(Throwable error) {
        Throwable cause = error;
        for (int i = 0; i < 2 && (cause instanceof java.util.concurrent.ExecutionException
                || cause instanceof java.util.concurrent.CompletionException) && cause.getCause() != null; i++) cause = cause.getCause();
        if (cause instanceof com.google.gson.JsonParseException) return "MALFORMED_JSON";
        if (cause instanceof java.io.IOException) return "IO";
        if (cause instanceof java.util.concurrent.TimeoutException) return "TIMEOUT";
        if (cause instanceof InterruptedException) return "INTERRUPTED";
        if (cause instanceof IllegalArgumentException) {
            String code = cause.getMessage();
            if (BrowserTargetPolicy.isFailureCode(code)) return code;
            return switch (code == null ? "" : code) {
                case "RUNTIME_TIMEOUT" -> "TIMEOUT";
                case "RUNTIME_CANCELLED" -> "CANCELLED";
                case "BROWSER_FLOW_CLOSED" -> "EOF";
                case "DOMAIN_UNVERIFIED" -> "BOOTSTRAP_UNVERIFIED";
                case "DOMAIN_INVALID" -> "BOOTSTRAP_INVALID";
                case "BROWSER_FLOW_PROTOCOL_ERROR" -> "PROTOCOL";
                default -> "OTHER";
            };
        }
        return "OTHER";
    }

    static String diagnosticFailure(Throwable failure) {
        if (failure instanceof BrowserDomainReply.ValidationFailure rejected) return rejected.diagnostic();
        if (failure instanceof java.util.concurrent.TimeoutException) return "TIMEOUT";
        if (failure instanceof InterruptedException) return "INTERRUPTED";
        if (failure instanceof java.util.concurrent.ExecutionException) return "WORKER_IO";
        if (failure instanceof IllegalArgumentException) return "PROTOCOL_OR_LEASE";
        return "UNAVAILABLE";
    }

    static String diagnosticDomainCode(String code) {
        if (code == null) return "UNKNOWN";
        return switch (code) {
            case "DOMAIN_APPLY_FAILED", "DOMAIN_CLOSED", "DOMAIN_INVALID", "DOMAIN_STALE", "DOMAIN_UNVERIFIED",
                    "BROWSER_TARGET_AUTHORIZATION_REQUIRED", "BROWSER_TARGET_DNS_UNRESOLVED", "BROWSER_TARGET_HARD_DENY",
                    "BROWSER_TARGET_LIMIT", "BROWSER_TARGET_POLICY_CONFLICT", "BROWSER_TARGET_REALM_CHANGED",
                    "BROWSER_TARGET_WEBSOCKET_UNSUPPORTED" -> code;
            default -> "UNKNOWN";
        };
    }

    private IllegalArgumentException rejectDomain(String code) {
        LOG.warn("Browser domain scope closing: code={}", diagnosticDomainCode(code));
        String reason = BrowserTargetPolicy.isFailureCode(code) ? code : switch (code) {
            case "DOMAIN_INVALID" -> "RUNTIME_POLICY_INVALID";
            case "DOMAIN_EXPIRED" -> "RUNTIME_TIMEOUT";
            default -> "RUNTIME_UNAVAILABLE";
        };
        try { close(reason); }
        catch (RuntimeException cleanupFailed) { /* The closed scope retains its cleanup handle and confirmed draft. */ }
        return failure(code);
    }

    public BrowserWorkspaceReply.Desktop desktopView(String sameOriginBase) {
        var current = desktop;
        if (current == null || !desktopAvailable(current.sessionId())) return null;
        return current.publicView(sameOriginBase);
    }

    public boolean desktopAvailable(String sessionId) {
        var current = desktop;
        return available() && current != null && current.sessionId().equals(sessionId) && System.currentTimeMillis() < desktopExpiresAt;
    }

    /** Occupancy only; an in-flight handshake and a peer awaiting close confirmation remain busy. */
    public synchronized boolean desktopConnected() {
        var current = desktop;
        return available() && current != null && (!desktopSockets.isEmpty() || desktopPending.containsValue(current.sessionId()));
    }

    /**
     * The manager must hold its actor/client lease lock and persist returned steps even if rotation fails.
     * Release and retake share this monitor so a workflow cannot resume between desktop generations.
     */
    public synchronized BrowserWorkspaceReply transferWorkspaceIfDesktopIdle(boolean stopRecording) {
        return transferWorkspaceIfDesktopIdle(stopRecording, () -> { });
    }

    public synchronized BrowserWorkspaceReply transferWorkspaceIfDesktopIdle(boolean stopRecording, Runnable beforeRelease) {
        if (!available()) throw failure("BROWSER_FLOW_CLOSED");
        if (desktopConnected()) return new BrowserWorkspaceReply("WORKSPACE_VIEWER_CONNECTED", java.util.List.of());
        if (!humanControlled) return new BrowserWorkspaceReply(null, java.util.List.of());
        var stopped = stopRecording ? workspace(new BrowserWorkspaceCommand(UUID.randomUUID().toString(), "stop", null))
                : new BrowserWorkspaceReply(null, java.util.List.of());
        if (stopped.error() != null) return stopped;
        if ("WORKSPACE_BUSY".equals(stopped.recordingError())) {
            return new BrowserWorkspaceReply("WORKSPACE_BUSY", stopped.steps(), stopped.frame(), stopped.leaseExpiresAt(),
                    stopped.authentication(), stopped.recordingError(), null, stopped.recordingAuthentication(), stopped.recordingBoundary());
        }
        try {
            beforeRelease.run();
            var released = workspace(new BrowserWorkspaceCommand(UUID.randomUUID().toString(), "release", null));
            if (released.error() != null) throw failure("WORKSPACE_ACTION_UNCONFIRMED");
            var taken = workspace(new BrowserWorkspaceCommand(UUID.randomUUID().toString(), "take", null));
            if (taken.error() != null) throw failure("WORKSPACE_ACTION_UNCONFIRMED");
            return new BrowserWorkspaceReply(null, stopped.steps(), null, taken.leaseExpiresAt(), taken.authentication(), null, null, stopped.recordingAuthentication(), stopped.recordingBoundary());
        } catch (RuntimeException unavailable) {
            try { close(); }
            catch (RuntimeException cleanupFailed) { /* The closed scope retains its cleanup handle and confirmed steps. */ }
            return new BrowserWorkspaceReply("WORKSPACE_ACTION_UNCONFIRMED", stopped.steps(), null, null, null, null, null, stopped.recordingAuthentication(), stopped.recordingBoundary());
        }
    }

    public synchronized boolean revokeDesktop(String sessionId) {
        var current = desktop;
        if (current == null || !current.sessionId().equals(sessionId)) return false;
        close();
        return true;
    }

    /** Only an authenticated, connected desktop lease may request a private idle renewal. */
    public synchronized long desktopKeepalive(String sessionId) {
        requireDesktop(sessionId);
        if (!humanControlled || humanPending) throw failure("WORKSPACE_DESKTOP_CLOSED");
        String id = UUID.randomUUID().toString();
        var command = JSON.toJsonTree(Map.of("type", "keepalive", "id", id, "deadline", deadline)).getAsJsonObject();
        var exchange = new FutureTask<>(() -> {
            send(command);
            return read();
        });
        Thread.startVirtualThread(exchange);
        String workerCode = "NONE";
        try {
            var reply = exchange.get(Math.max(1, Math.min(4000, deadline - System.currentTimeMillis())), TimeUnit.MILLISECONDS);
            workerCode = "WORKSPACE_KEEPALIVE_REJECTED".equals(text(reply, "error")) ? "WORKSPACE_KEEPALIVE_REJECTED"
                    : text(reply, "error").isEmpty() ? "NONE" : "UNKNOWN";
            if (!id.equals(text(reply, "id")) || !"keepalive".equals(text(reply, "kind"))) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
            if ("WORKSPACE_KEEPALIVE_REJECTED".equals(text(reply, "error"))) {
                clearDesktop();
                throw failure("WORKSPACE_DESKTOP_CLOSED");
            }
            if (!text(reply, "error").isEmpty() || !reply.has("leaseExpiresAt") || !reply.get("leaseExpiresAt").isJsonPrimitive()
                    || !reply.getAsJsonPrimitive("leaseExpiresAt").isNumber()) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
            long expiry = reply.get("leaseExpiresAt").getAsBigDecimal().longValueExact();
            if (expiry <= System.currentTimeMillis() || expiry > deadline || expiry > System.currentTimeMillis() + 300_000) {
                throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
            }
            requireDesktop(sessionId);
            desktopExpiresAt = expiry;
            return expiry;
        } catch (Exception unavailable) {
            LOG.warn("Browser desktop keepalive failed: reason={}, workerCode={}", diagnosticFailure(unavailable), workerCode);
            exchange.cancel(true);
            if (unavailable instanceof InterruptedException) Thread.currentThread().interrupt();
            if (!"WORKSPACE_DESKTOP_CLOSED".equals(unavailable.getMessage())) close();
            throw failure("WORKSPACE_DESKTOP_CLOSED");
        }
    }

    /** Credentials are used at the final outbound boundary and never returned to the manager or browser. */
    public HttpResponse<byte[]> desktopRead(String sessionId, String path, HttpClient client) throws Exception {
        return requireDesktop(sessionId).read(path, client);
    }

    public CompletableFuture<WebSocket> desktopConnect(String sessionId, HttpClient client, WebSocket.Listener listener) {
        Object pending = new Object();
        BrowserDesktopEndpoint current;
        synchronized (this) {
            current = requireDesktop(sessionId);
            desktopPending.put(pending, sessionId);
        }
        // The HTTP client can synchronously invoke listeners that check the Manager lease.
        try {
            return current.connect(client, listener).thenApply(socket -> {
                desktopSockets.add(socket);
                if (!desktopAvailable(sessionId)) {
                    desktopSockets.remove(socket);
                    socket.abort();
                    throw failure("WORKSPACE_CLOSED");
                }
                return socket;
            }).whenComplete((socket, failure) -> desktopPending.remove(pending));
        } catch (RuntimeException unavailable) {
            desktopPending.remove(pending);
            throw unavailable;
        }
    }

    public void desktopDisconnected(WebSocket socket) { desktopSockets.remove(socket); }

    public boolean desktopPayloadSafe(String sessionId, byte[] payload) {
        return requireDesktop(sessionId).payloadSafe(payload);
    }

    private BrowserDesktopEndpoint requireDesktop(String sessionId) {
        var current = desktop;
        if (current == null || !desktopAvailable(sessionId)) throw failure("WORKSPACE_CLOSED");
        return current;
    }

    private void clearDesktop() {
        recordingReattachSupported = false;
        awaitingReattachedFrame = false;
        frameLease = null;
        frameLeaseExpiresAt = 0;
        desktop = null;
        desktopExpiresAt = 0;
        if (domainBootstrap == null || domainBootstrap.targetPolicy() == null) domainBinding = null;
        domainDesktopSession = null;
        for (var socket : desktopSockets) socket.abort();
        desktopSockets.clear();
        desktopPending.clear();
    }

    private JsonObject exchange(JsonObject command, String id, String token, BrowserInspectionLogin login,
                                BrowserInspectionSession session, BooleanSupplier cancelled) throws Exception {
        send(command);
        boolean released = false;
        boolean saved = false;
        for (int count = 0; count < 4; count++) {
            JsonObject reply = domainBootstrap != null && !bootstrapAcknowledged ? read(domainFrameLimit()) : read();
            if (Set.of("domainPending", "domainApply", "domainReset").contains(text(reply, "kind"))) {
                var pending = domainReplies.remove(text(reply, "id"));
                if (pending == null) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                pending.complete(reply);
                count--;
                continue;
            }
            if (domainBootstrap != null && !bootstrapAcknowledged
                    && (!id.equals(text(reply, "id")) || "error".equals(text(reply, "kind")))) {
                LOG.warn("Browser owned startup protocol: phase=ENVELOPE_REJECTED metadata={}", startupEnvelopeMetadata(reply, id));
            }
            if (!id.equals(text(reply, "id"))) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
            // A final result remains readable after cancellation; credential/session exchanges do not.
            if (!"result".equals(text(reply, "kind")) && (cancelled.getAsBoolean() || closed.get())) continue;
            if (domainBootstrap != null && !bootstrapAcknowledged && !Set.of("domainBootstrap", "result").contains(text(reply, "kind"))) {
                throw failure("DOMAIN_UNVERIFIED");
            }
            switch (text(reply, "kind")) {
                case "result" -> {
                    if (domainBootstrap != null && !bootstrapAcknowledged) {
                        LOG.warn("Browser owned startup protocol: phase=RESULT_BEFORE_ACK metadata={}", startupResultMetadata(reply));
                        // The root can fail to resolve before an admission receipt exists. Accept only a reason for closing.
                        var result = reply.has("result") && reply.get("result").isJsonObject() ? reply.getAsJsonObject("result") : null;
                        String reason = text(result, "failureKind");
                        if (id.equals(text(result, "runId")) && "1".equals(text(result, "taskId"))
                                && "FAILED".equals(text(result, "status")) && "BROWSER_START".equals(text(result, "stage"))
                                && BrowserTargetPolicy.isFailureCode(reason)) throw failure(reason);
                        throw failure("DOMAIN_UNVERIFIED");
                    }
                    return reply.getAsJsonObject("result");
                }
                case "domainBootstrap" -> {
                    if (domainBootstrap == null || bootstrapAcknowledged) throw failure("DOMAIN_INVALID");
                    var receipt = BrowserDomainReply.parse(reply, "domainBootstrap", id, domainBootstrap.binding(),
                            domainBootstrap.seq(), domainBootstrap.nonce(), domainBootstrap.epoch());
                    if (!"APPLIED".equals(receipt.status()) || !receipt.capability().matches(expectedDomainProvider, managedTargetPolicy())) {
                        throw failure("DOMAIN_UNVERIFIED");
                    }
                    if (managedTargetPolicy()) {
                        // The root grant has its own generation. Only the browser owner's capability stays stable across applies.
                        if (receipt.rootAdmission() == null || !domainBootstrap.rootAdmission().origin().equals(receipt.rootAdmission().origin())) {
                            throw failure("DOMAIN_UNVERIFIED");
                        }
                        domainRootReceipt = receipt.rootAdmission();
                    }
                    domainBinding = domainBootstrap.binding();
                    domainLeaseId = domainBinding.leaseId();
                    domainSequence = domainBootstrap.seq();
                    acknowledgedCapability = receipt.capability();
                    bootstrapAcknowledged = true;
                }
                case "credential" -> {
                    String origin = text(reply, "origin");
                    if (released || login == null || !token.equals(text(reply, "releaseToken"))
                            || !BrowserLoginChannel.sameOrigin(login.origin(), origin)
                            || !BrowserLoginChannel.sameOrigin(origin, text(reply, "frameOrigin"))) throw failure("CREDENTIAL_RELEASE_DENIED");
                    var material = login.release(origin);
                    if (cancelled.getAsBoolean() || closed.get()) throw failure("RUNTIME_CANCELLED");
                    send(JSON.toJsonTree(Map.of("id", id, "username", material.username(), "password", material.password())).getAsJsonObject());
                    released = true;
                }
                case "human" -> {
                    if (headlessReplay) throw failure("WORKSPACE_TRANSPORT_MISMATCH");
                    var finalReply = serveHuman(cancelled, id);
                    if (finalReply != null) return finalReply;
                }
                case "session" -> {
                    if (saved || session == null || !reply.has("storageState")) throw failure("SESSION_SAVE_DENIED");
                    session.save(text(reply, "origin"), reply.get("storageState").toString());
                    send(JSON.toJsonTree(Map.of("id", id, "saved", true)).getAsJsonObject());
                    saved = true;
                }
                default -> {
                    if (domainBootstrap != null && !bootstrapAcknowledged && !"error".equals(text(reply, "kind"))) {
                        LOG.warn("Browser owned startup protocol: phase=ENVELOPE_REJECTED metadata={}", startupEnvelopeMetadata(reply, id));
                    }
                    throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                }
            }
        }
        throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
    }

    private JsonObject serveHuman(BooleanSupplier cancelled, String actionId) throws Exception {
        humanPending = true;
        try {
            while (!closed.get() && !cancelled.getAsBoolean() && System.currentTimeMillis() < deadline) {
                if (replies.ready()) {
                    var inbound = read();
                    if (dispatchDomainReply(inbound)) continue;
                    if ("result".equals(text(inbound, "kind")) && actionId.equals(text(inbound, "id"))) return inbound.getAsJsonObject("result");
                    throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                }
                var command = humanCommands.poll(100, TimeUnit.MILLISECONDS);
                if (command == null) continue;
                if (closed.get() || cancelled.getAsBoolean() || System.currentTimeMillis() >= deadline) {
                    command.reply().completeExceptionally(failure("RUNTIME_CANCELLED"));
                    return null;
                }
                try {
                    send(command.value());
                    JsonObject reply;
                    do {
                        reply = read();
                    } while (dispatchDomainReply(reply));
                    if ("result".equals(text(reply, "kind")) && actionId.equals(text(reply, "id"))) {
                        command.reply().completeExceptionally(failure("RUNTIME_CANCELLED"));
                        return reply.getAsJsonObject("result");
                    }
                    if (!"workspace".equals(text(reply, "kind")) || !text(command.value(), "id").equals(text(reply, "id"))) {
                        throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                    }
                    command.reply().complete(reply);
                    if (reply.has("authentication") && "resumed".equals(text(reply.getAsJsonObject("authentication"), "state"))) return null;
                } catch (Exception failure) {
                    command.reply().completeExceptionally(failure);
                    throw failure;
                }
            }
            // Keep the sole pipe reader alive for the final cancellation result; never release more credentials.
            return null;
        } finally { humanPending = false; }
    }

    private boolean dispatchDomainReply(JsonObject reply) {
        if (!Set.of("domainPending", "domainApply", "domainReset").contains(text(reply, "kind"))) return false;
        var pending = domainReplies.remove(text(reply, "id"));
        if (pending == null) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
        pending.complete(reply);
        return true;
    }

    private record HumanCommand(JsonObject value, CompletableFuture<JsonObject> reply) {
        @Override public String toString() { return "HumanCommand[redacted]"; }
    }

    private void send(JsonObject value) throws Exception {
        byte[] bytes = (value + "\n").getBytes(StandardCharsets.UTF_8);
        if (bytes.length > 600_000) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
        synchronized (process.getOutputStream()) {
            process.getOutputStream().write(bytes);
            process.getOutputStream().flush();
        }
    }

    private JsonObject read() throws Exception { return read(600_000); }

    private JsonObject read(int limit) throws Exception {
        StringBuilder line = new StringBuilder();
        for (int i = 0; i < limit; i++) {
            int next = replies.read();
            if (next < 0) throw failure("BROWSER_FLOW_CLOSED");
            if (next == '\n') {
                if (line.toString().getBytes(StandardCharsets.UTF_8).length > limit) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
                return JSON.fromJson(line.toString(), JsonObject.class);
            }
            line.append((char) next);
        }
        throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
    }

    public boolean cleaned() { return cleaned; }

    @Override public void close() {
        close(null);
    }

    private void close(String domainFailure) {
        if (!closed.compareAndSet(false, true)) return;
        // A worker interrupted by policy cleanup can only report that it received SIGTERM.
        domainStopReason = domainFailure;
        domainReplies.values().forEach(reply -> reply.completeExceptionally(failure("DOMAIN_CLOSED")));
        domainReplies.clear();
        clearDesktop();
        cleanupProcess();
    }

    /**
     * Explicit later recovery only; repeated action cancellation never adds another cleanup grace period.
     * Returns true only for confirmed complete cleanup; an open scope is never stopped by this method.
     */
    public boolean retryCleanup() {
        if (!closed.get()) return false;
        cleanupProcess();
        return cleaned;
    }

    private void cleanupProcess() {
        synchronized (cleanup) {
            if (cleaned) return;
            cleanupProcessLocked();
        }
    }

    private void cleanupProcessLocked() {
        cleaned = BrowserRuntimeRunner.terminateTree(process, cleanup);
        if (cleaned) slots.release();
        // The process can exit before its buffered final frame has been read. Do not truncate it by closing the reader.
        boolean interrupted = Thread.interrupted();
        long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(200);
        try {
            var pending = executionReply;
            while (pending != null && !pending.isDone() && System.nanoTime() < end) {
                try { pending.get(Math.max(1, end - System.nanoTime()), TimeUnit.NANOSECONDS); }
                catch (InterruptedException cancelled) { interrupted = true; }
                catch (Exception unavailable) { break; }
            }
        } finally { if (interrupted) Thread.currentThread().interrupt(); }
        try { replies.close(); } catch (Exception ignored) { }
        try { process.getOutputStream().close(); } catch (Exception ignored) { }
    }

    private static String text(JsonObject value, String key) {
        return value != null && value.has(key) && value.get(key).isJsonPrimitive() ? value.get(key).getAsString() : "";
    }

    static JsonObject modelCommand(BrowserRuntimeRunner.ModelSnapshot model) {
        var modelCommand = JSON.toJsonTree(Map.of("MIDSCENE_MODEL_BASE_URL", model.baseUrl(),
                "MIDSCENE_MODEL_NAME", model.modelName(), "MIDSCENE_MODEL_FAMILY", model.modelFamily(),
                "MIDSCENE_MODEL_API_KEY", model.apiKey() == null ? "" : model.apiKey(),
                "MIDSCENE_MODEL_PROTOCOL", model.protocol() == null ? "chat-completions" : model.protocol())).getAsJsonObject();
        if ("bedrock-chat-completions-sigv4".equals(model.protocol())) {
            if (model.owner() == null || model.workspace() == null) throw failure("MODEL_NOT_CONFIGURED");
            modelCommand.addProperty("HERTZBEAT_MODEL_OWNER", model.owner());
            modelCommand.addProperty("HERTZBEAT_MODEL_WORKSPACE", model.workspace());
        }
        return modelCommand;
    }

    private static IllegalArgumentException failure(String code) { return new IllegalArgumentException(code); }
}
