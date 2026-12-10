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
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;

/** Private, one-use credential release after the trusted worker validates current DOM and origins. */
final class BrowserLoginChannel implements AutoCloseable {
    private static final Gson JSON = new Gson();
    private final InputStream messages;
    private final java.io.Reader decoded;
    private final OutputStream input;
    private final BrowserInspectionLogin login;
    private final BrowserInspectionSession session;
    private final String runId;
    private final String token;
    private final BooleanSupplier cancelled;
    private final AtomicBoolean closed = new AtomicBoolean();

    BrowserLoginChannel(InputStream messages, OutputStream input, BrowserInspectionLogin login,
                        String runId, String token, BooleanSupplier cancelled) {
        this(messages, input, login, null, runId, token, cancelled);
    }

    BrowserLoginChannel(InputStream messages, OutputStream input, BrowserInspectionLogin login, BrowserInspectionSession session,
                        String runId, String token, BooleanSupplier cancelled) {
        this.session = session;
        this.messages = messages;
        this.decoded = new java.io.InputStreamReader(messages, StandardCharsets.UTF_8);
        this.input = input;
        this.login = login;
        this.runId = runId;
        this.token = token;
        this.cancelled = cancelled;
    }

    void start() { Thread.startVirtualThread(this::serve); }

    void serve() {
        try {
            boolean released = false;
            for (int count = 0; count < (session == null ? 1 : 2); count++) {
                String line = readMessage();
                if (line == null || closed.get() || cancelled.getAsBoolean()) return;
                JsonObject request = JSON.fromJson(line.substring(line.indexOf(':') + 1), JsonObject.class);
                String origin = text(request, "origin");
                if (!runId.equals(text(request, "runId")) || !token.equals(text(request, "releaseToken"))) {
                    throw new IllegalArgumentException("CREDENTIAL_RELEASE_DENIED");
                }
                if (line.startsWith("HB_SESSION:")) {
                    if (session == null || !request.has("storageState")) throw new IllegalArgumentException("SESSION_SAVE_DENIED");
                    session.save(origin, request.get("storageState").toString());
                    send(Map.of("releaseToken", token, "saved", "true"));
                    return;
                }
                if (released || login == null || !sameOrigin(login.origin(), origin) || !sameOrigin(origin, text(request, "frameOrigin"))) {
                    throw new IllegalArgumentException("CREDENTIAL_RELEASE_DENIED");
                }
                if (closed.get() || cancelled.getAsBoolean()) return;
                BrowserInspectionLogin material = login.release(origin);
                if (closed.get() || cancelled.getAsBoolean()) return;
                send(Map.of("releaseToken", token, "username", material.username(), "password", material.password()));
                released = true;
            }
        } catch (Exception ignored) {
            // Never log protocol, resolver or transport exceptions: they may contain credential material.
            try { if (!closed.get()) send(Map.of("releaseToken", token, "error", "CREDENTIAL_RELEASE_DENIED")); }
            catch (Exception unavailable) { /* The worker may already have been cancelled. */ }
        } finally { close(); }
    }

    private String readMessage() throws java.io.IOException {
        StringBuilder line = new StringBuilder();
        for (int read = 0; read < 540_000; read++) {
            int next = decoded.read();
            if (next < 0) return null;
            if (next == '\n') {
                String value = line.toString();
                if (value.startsWith("HB_LOGIN:") || value.startsWith("HB_SESSION:")) return value;
                line.setLength(0);
            } else {
                if (line.length() >= 270_000) throw new java.io.IOException("LOGIN_PROTOCOL_LIMIT");
                line.append((char) next);
            }
        }
        throw new java.io.IOException("LOGIN_PROTOCOL_LIMIT");
    }

    private void send(Map<String, String> response) throws java.io.IOException {
        input.write((JSON.toJson(response) + "\n").getBytes(StandardCharsets.UTF_8));
        input.flush();
    }

    static boolean sameOrigin(String expected, String actual) {
        try {
            URI left = URI.create(expected);
            URI right = URI.create(actual);
            return ("https".equals(left.getScheme()) || "http".equals(left.getScheme()))
                    && left.getScheme().equals(right.getScheme()) && left.getHost() != null
                    && left.getHost().equalsIgnoreCase(right.getHost()) && left.getUserInfo() == null && right.getUserInfo() == null
                    && port(left) == port(right) && right.getRawQuery() == null && right.getRawFragment() == null
                    && (right.getPath() == null || right.getPath().isEmpty());
        } catch (RuntimeException invalid) { return false; }
    }

    private static int port(URI uri) { return uri.getPort() < 0 ? "https".equals(uri.getScheme()) ? 443 : 80 : uri.getPort(); }

    private static String text(JsonObject value, String key) {
        return value != null && value.has(key) && value.get(key).isJsonPrimitive() ? value.get(key).getAsString() : "";
    }

    @Override public void close() {
        if (!closed.compareAndSet(false, true)) return;
        try { messages.close(); } catch (java.io.IOException ignored) { }
        try { input.close(); } catch (java.io.IOException ignored) { }
    }
}
