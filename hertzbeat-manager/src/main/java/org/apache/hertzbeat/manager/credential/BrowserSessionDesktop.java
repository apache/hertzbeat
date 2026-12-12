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

package org.apache.hertzbeat.manager.credential;

import java.net.http.HttpClient;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import org.apache.hertzbeat.collector.runtime.browser.BrowserOperatorProcess;
import org.apache.hertzbeat.manager.inspection.BrowserDesktopAccess;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows.WorkspaceException;

/** A login attempt has a fixed expiry, including while its remote desktop is connected. */
final class BrowserSessionDesktop implements BrowserDesktopAccess {
    private final BrowserOperatorProcess process;
    private final String sessionId;
    private final long expiresAt;
    private final BooleanSupplier retired;
    private final Runnable cancel;

    BrowserSessionDesktop(BrowserOperatorProcess process, long expiresAt, BooleanSupplier retired, Runnable cancel) {
        this.process = process;
        this.expiresAt = expiresAt;
        this.retired = retired;
        this.cancel = cancel;
        this.sessionId = currentSession();
    }

    private String currentSession() {
        if (retired.getAsBoolean() || System.currentTimeMillis() >= expiresAt) throw new WorkspaceException(410, "OPERATOR_CLOSED");
        try { return process.desktopSessionId(); }
        catch (IllegalArgumentException closed) { throw new WorkspaceException(410, "OPERATOR_CLOSED"); }
    }

    @Override public void check() { if (!sessionId.equals(currentSession())) throw new WorkspaceException(410, "OPERATOR_CLOSED"); }

    @Override public HttpResponse<byte[]> read(String path, HttpClient client) throws Exception {
        check();
        return process.desktopRead(sessionId, path, client);
    }

    @Override public CompletableFuture<WebSocket> connect(HttpClient client, WebSocket.Listener listener) {
        check();
        return process.desktopConnect(sessionId, client, listener);
    }

    @Override public boolean payloadSafe(byte[] payload) { return process.desktopPayloadSafe(sessionId, payload); }

    @Override public void keepalive() { check(); }

    @Override public long keepaliveDelayMillis() { return Math.max(100L, Math.min(20_000L, expiresAt - System.currentTimeMillis())); }

    @Override public void disconnected(WebSocket socket) { process.desktopDisconnected(socket); }

    @Override public void revoke() { if (!retired.getAsBoolean()) cancel.run(); }
}
