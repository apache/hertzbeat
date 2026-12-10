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
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.io.InputStreamReader;
import java.io.Reader;
import java.net.http.HttpClient;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Map;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** Private pipe to a dedicated operator browser. Frames and state are never written to artifacts or logs. */
public final class BrowserOperatorProcess implements AutoCloseable {
    private static final Gson JSON = new Gson();
    private static final java.util.Set<BrowserOperatorProcess> STARTUP_CLEANUP = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private final Process process;
    private final Reader replies;
    private final AtomicBoolean closed = new AtomicBoolean();
    private final BrowserRuntimeRunner.ProcessCleanup cleanup = new BrowserRuntimeRunner.ProcessCleanup();
    private volatile boolean cleaned;
    private final BrowserDomainBootstrap bootstrap;
    private final boolean nativeDesktop;
    private final String expectedDomainProvider;
    private final BrowserWorkspaceSlots slots;
    private final Set<WebSocket> desktopSockets = ConcurrentHashMap.newKeySet();
    private volatile BrowserDesktopEndpoint desktop;
    private BrowserDomainReply bootstrapReply;
    private long domainSequence;

    private BrowserOperatorProcess(Process process, BrowserDomainBootstrap bootstrap, boolean nativeDesktop,
                                   String expectedDomainProvider, BrowserWorkspaceSlots slots) {
        this.process = process;
        this.bootstrap = bootstrap;
        this.nativeDesktop = nativeDesktop;
        this.expectedDomainProvider = expectedDomainProvider;
        this.slots = slots;
        this.replies = new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8);
    }

    static synchronized BrowserOperatorProcess open(BrowserRuntimeProperties properties, Map<String, Object> configuration,
                                                    BrowserDomainBootstrap bootstrap, BrowserWorkspaceSlots slots) {
        reapStartupCleanup();
        if (!STARTUP_CLEANUP.isEmpty()) throw failure("OPERATOR_CLEANUP_UNCONFIRMED");
        if (properties.requiresDomainBootstrap() && bootstrap == null) throw failure("DOMAIN_UNVERIFIED");
        if (bootstrap != null && (bootstrap.targetPolicy() == null || !properties.supportsManagedTransport(properties.getWorkspaceTransport()))) {
            throw failure("BROWSER_EGRESS_REQUIRED");
        }
        if (properties.chromiumProxy()) {
            var binding = bootstrap.targetPolicy().binding();
            if (!"operator".equals(binding.targetId()) || !binding.rootFlowId().matches("session:.+")
                    || !"INTERACTIVE".equals(bootstrap.executionMode()) || !"EXPLICIT_USER_START".equals(bootstrap.rootAdmission().source())
                    || !(configuration.get("loginUrl") instanceof String loginUrl)) throw failure("DOMAIN_UNVERIFIED");
            bootstrap.requireTarget(loginUrl, bootstrap.binding().deadline());
        }
        var worker = properties.resolveWorker().resolveSibling("operator-worker.mjs");
        if (!properties.isEnabled() || properties.workerProblem(worker) != null) throw failure("OPERATOR_UNAVAILABLE");
        BrowserOperatorProcess session = null;
        try {
            var builder = new ProcessBuilder(properties.getNode(), worker.toString());
            builder.directory(worker.getParent().toFile());
            builder.redirectError(ProcessBuilder.Redirect.DISCARD);
            var environment = builder.environment();
            environment.clear();
            for (String name : new String[]{"PATH", "TMPDIR", "TEMP", "LANG", "LC_ALL", "HTTP_PROXY", "HTTPS_PROXY",
                    "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "NODE_USE_ENV_PROXY"}) {
                String value = System.getenv(name);
                if (value != null) environment.put(name, value);
            }
            var home = properties.resolveArtifacts().resolve(".runtime-home");
            Files.createDirectories(home);
            environment.put("HOME", home.toString());
            if (!properties.getPlaywrightBrowsersPath().isBlank()) environment.put("PLAYWRIGHT_BROWSERS_PATH", properties.getPlaywrightBrowsersPath());
            String transport = BrowserRuntimeRunner.configureWorkspaceEnvironment(environment, properties);
            BrowserRuntimeRunner.configureEgressEnvironment(environment, properties, bootstrap != null);
            session = new BrowserOperatorProcess(slots.start(builder, "SESSION_BUSY"), bootstrap, bootstrap != null && "neko".equals(transport),
                    properties.domainProvider(), slots);
            var request = new java.util.HashMap<String, Object>();
            request.put("type", "open");
            request.put("config", configuration);
            if (bootstrap != null) request.put("domainBootstrap", bootstrap.command());
            var reply = session.exchangeInternal(request);
            if (bootstrap != null) {
                session.bootstrapReply = session.privateReply(reply, "domainBootstrap", bootstrap.binding(), bootstrap.seq(), bootstrap.nonce(), bootstrap.epoch(), false);
                if (!"APPLIED".equals(session.bootstrapReply.status()) || session.bootstrapReply.rootAdmission() == null
                        || !bootstrap.rootAdmission().origin().equals(session.bootstrapReply.rootAdmission().origin())) throw failure("DOMAIN_UNVERIFIED");
                session.domainSequence = bootstrap.seq();
            }
            return session;
        } catch (Exception ignored) {
            if (session != null) {
                session.close();
                if (!session.cleaned()) STARTUP_CLEANUP.add(session);
            }
            if (ignored instanceof IllegalArgumentException known
                    && ("SESSION_BUSY".equals(known.getMessage()) || BrowserTargetPolicy.isFailureCode(known.getMessage()))) throw known;
            throw failure("OPERATOR_UNAVAILABLE");
        }
    }

    /** Serialized, bounded commands. Caller must authenticate ownership before invoking this method. */
    public synchronized JsonObject exchange(Map<String, Object> command) {
        String type = String.valueOf(command.get("type"));
        if (!Set.of("frame", "click", "text", "key", "scroll", "finish").contains(type)
                || desktop != null && !"finish".equals(type)) throw failure("INVALID_OPERATOR_INPUT");
        var reply = exchangeInternal(command);
        if (reply.has("domainReply") || reply.has("desktop")) {
            close();
            throw failure("OPERATOR_PROTOCOL_ERROR");
        }
        return reply;
    }

    public boolean usesNativeDesktop() { return nativeDesktop; }

    /** Request private credentials through the worker pipe and return only a same-origin public descriptor. */
    public synchronized BrowserWorkspaceReply.Desktop openDesktop(String sameOriginBase) {
        if (!nativeDesktop || !alive() || System.currentTimeMillis() >= bootstrap.binding().deadline()) throw failure("OPERATOR_CLOSED");
        var reply = exchangeInternal(Map.of("type", "desktop"));
        try {
            if (!reply.keySet().equals(Set.of("id", "ok", "desktop"))) throw failure("OPERATOR_PROTOCOL_ERROR");
            var checked = BrowserDesktopEndpoint.parse(reply.getAsJsonObject("desktop"));
            if (desktop != null && !desktop.equals(checked)) throw failure("OPERATOR_PROTOCOL_ERROR");
            desktop = checked;
            return requireDesktop(checked.sessionId()).publicView(sameOriginBase);
        } catch (RuntimeException malformed) {
            close();
            throw failure("OPERATOR_PROTOCOL_ERROR");
        }
    }

    public String desktopSessionId() {
        var current = desktop;
        if (current == null) throw failure("OPERATOR_CLOSED");
        return requireDesktop(current.sessionId()).sessionId();
    }

    private BrowserDesktopEndpoint requireDesktop(String sessionId) {
        var current = desktop;
        if (current == null || !current.sessionId().equals(sessionId) || !alive()
                || System.currentTimeMillis() >= bootstrap.binding().deadline()) throw failure("OPERATOR_CLOSED");
        return current;
    }

    public HttpResponse<byte[]> desktopRead(String sessionId, String path, HttpClient client) throws Exception {
        return requireDesktop(sessionId).read(path, client);
    }

    public CompletableFuture<WebSocket> desktopConnect(String sessionId, HttpClient client, WebSocket.Listener listener) {
        var current = requireDesktop(sessionId);
        return current.connect(client, listener).thenApply(socket -> {
            desktopSockets.add(socket);
            try { requireDesktop(sessionId); }
            catch (RuntimeException retired) {
                desktopSockets.remove(socket);
                socket.abort();
                throw retired;
            }
            return socket;
        });
    }

    public void desktopDisconnected(WebSocket socket) { desktopSockets.remove(socket); }

    public boolean desktopPayloadSafe(String sessionId, byte[] payload) { return requireDesktop(sessionId).payloadSafe(payload); }

    private synchronized JsonObject exchangeInternal(Map<String, Object> command) {
        if (closed.get() || !process.isAlive()) throw failure("OPERATOR_CLOSED");
        String id = UUID.randomUUID().toString();
        JsonObject request = new JsonObject();
        command.forEach((key, value) -> {
            // Private protocol fields can require explicit JSON null. Ordinary Java nulls stay omitted.
            if (value != null) request.add(key, value instanceof JsonElement element ? element : JSON.toJsonTree(value));
        });
        request.addProperty("id", id);
        if (request.toString().getBytes(StandardCharsets.UTF_8).length > (bootstrap == null ? 16384 : 524_288)) throw failure("INVALID_OPERATOR_INPUT");
        FutureTask<JsonObject> operation = new FutureTask<>(() -> {
            process.getOutputStream().write((request + "\n").getBytes(StandardCharsets.UTF_8));
            process.getOutputStream().flush();
            var line = new StringBuilder();
            for (int size = 0; size < 2_000_000; size++) {
                int next = replies.read();
                if (next < 0) throw failure("OPERATOR_CLOSED");
                if (next == '\n') {
                    JsonObject response = JSON.fromJson(line.toString(), JsonObject.class);
                    if (!id.equals(response.get("id").getAsString())) throw failure("OPERATOR_PROTOCOL_ERROR");
                    return response;
                }
                line.append((char) next);
            }
            throw failure("OPERATOR_FRAME_LIMIT");
        });
        Thread.startVirtualThread(operation);
        try {
            JsonObject response = operation.get(20, TimeUnit.SECONDS);
            if (!response.get("ok").getAsBoolean()) {
                String code = response.get("error").getAsString();
                throw failure(code.matches("[A-Z_]{1,64}") ? code : "OPERATOR_UNAVAILABLE");
            }
            return response;
        } catch (IllegalArgumentException rejected) {
            throw rejected;
        } catch (Exception ignored) {
            close();
            operation.cancel(true);
            throw failure("OPERATOR_UNAVAILABLE");
        }
    }

    public boolean alive() { return !closed.get() && process.isAlive(); }

    public boolean cleaned() { return cleaned; }

    /** A failed handshake must not discard the only handle to an unconfirmed native cleanup. New launches stay blocked. */
    public static void reapStartupCleanup() { STARTUP_CLEANUP.removeIf(BrowserOperatorProcess::retryCleanup); }

    public boolean retryCleanup() {
        if (!closed.get()) return false;
        synchronized (cleanup) {
            if (!cleaned && BrowserRuntimeRunner.terminateTree(process, cleanup)) {
                cleaned = true;
                slots.release();
            }
            return cleaned;
        }
    }

    public BrowserDomainReply bootstrapReply() {
        if (bootstrapReply == null || !alive()) throw failure("DOMAIN_UNVERIFIED");
        return bootstrapReply;
    }

    public synchronized BrowserDomainReply domainPending(BrowserDomainReply.Binding binding) {
        requireBinding(binding);
        return privateReply(exchangeInternal(Map.of("type", "domainPending", "binding", binding)), "domainPending", binding, null, null, null, false);
    }

    public synchronized BrowserDomainReply domainApply(BrowserDomainReply.Binding binding, long sequence, String nonce,
            BrowserDomainReply.Epoch epoch, List<String> allowlist, BrowserTargetPolicy targetPolicy, List<BrowserTargetPolicy.Grant> documentGrants,
            List<BrowserTargetPolicy.Denial> denials, String intentId, String intentDecision) {
        requireBinding(binding);
        if (sequence <= domainSequence || targetPolicy == null || documentGrants.size() > 64 || denials.size() > 512) throw failure("DOMAIN_STALE");
        var request = new java.util.HashMap<String, Object>();
        request.put("type", "domainApply");
        request.put("binding", binding);
        request.put("seq", sequence);
        request.put("nonce", nonce);
        request.put("epoch", epoch);
        request.put("allowlist", allowlist);
        request.put("targetPolicy", targetPolicy);
        request.put("documentGrants", documentGrants);
        request.put("denials", denials);
        request.put("intentId", intentId == null ? com.google.gson.JsonNull.INSTANCE : intentId);
        request.put("intentDecision", intentDecision == null ? com.google.gson.JsonNull.INSTANCE : intentDecision);
        var receipt = privateReply(exchangeInternal(request), "domainApply", binding, sequence, nonce, epoch, intentId != null);
        domainSequence = sequence;
        return receipt;
    }

    private void requireBinding(BrowserDomainReply.Binding binding) {
        if (bootstrap == null || bootstrapReply == null || !bootstrap.binding().equals(binding) || !alive()
                || System.currentTimeMillis() >= binding.deadline()) throw failure("DOMAIN_STALE");
    }

    private BrowserDomainReply privateReply(JsonObject response, String kind, BrowserDomainReply.Binding binding, Long sequence,
            String nonce, BrowserDomainReply.Epoch epoch, boolean continuation) {
        try {
            if (!response.has("domainReply") || !response.get("domainReply").isJsonObject()) throw failure("DOMAIN_UNVERIFIED");
            var receipt = BrowserDomainReply.parse(response.getAsJsonObject("domainReply"), kind, response.get("id").getAsString(),
                    binding, sequence, nonce, epoch, continuation);
            if (!receipt.capability().matches(expectedDomainProvider, true) || !"VERIFIED".equals(receipt.capability().status())
                    || bootstrapReply != null && !bootstrapReply.capability().equals(receipt.capability())) throw failure("DOMAIN_UNVERIFIED");
            return receipt;
        } catch (RuntimeException invalid) {
            close();
            throw invalid;
        }
    }

    @Override public void close() {
        if (!closed.compareAndSet(false, true)) return;
        desktop = null;
        desktopSockets.forEach(WebSocket::abort);
        desktopSockets.clear();
        retryCleanup();
        try { replies.close(); } catch (java.io.IOException ignored) { }
        try { process.getOutputStream().close(); } catch (java.io.IOException ignored) { }
    }

    private static IllegalArgumentException failure(String code) { return new IllegalArgumentException(code); }
}
