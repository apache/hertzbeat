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

package org.apache.hertzbeat.manager.controller;

import java.io.ByteArrayOutputStream;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.hertzbeat.manager.inspection.BrowserDesktopAccess;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserDesktopSessions;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.AbstractWebSocketHandler;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import org.springframework.web.socket.server.HandshakeInterceptor;

/** Bounded, lease-bound bidirectional transport; Neko retains its own control and permission checks. */
public final class InspectionBrowserDesktopWebSocketHandler extends AbstractWebSocketHandler implements HandshakeInterceptor {
    private static final String WS_SUFFIX = "/api/ws";
    private static final String ACCESS = InspectionBrowserDesktopWebSocketHandler.class.getName() + ".access";
    private static final String BRIDGE = InspectionBrowserDesktopWebSocketHandler.class.getName() + ".bridge";
    private static final String GUARD = InspectionBrowserDesktopWebSocketHandler.class.getName() + ".guard";
    private final BrowserDesktopRoutes routes;
    private final InspectionBrowserDesktopSessions sessions;
    private final HttpClient client;

    public InspectionBrowserDesktopWebSocketHandler(BrowserDesktopRoutes routes, InspectionBrowserDesktopSessions sessions) {
        this(routes, sessions, InspectionBrowserDesktopController.HTTP);
    }

    InspectionBrowserDesktopWebSocketHandler(BrowserDesktopRoutes routes, InspectionBrowserDesktopSessions sessions, HttpClient client) {
        this.routes = routes;
        this.sessions = sessions;
        this.client = client;
    }

    @Override
    public boolean beforeHandshake(ServerHttpRequest request, ServerHttpResponse response, WebSocketHandler handler,
                                   Map<String, Object> attributes) {
        response.getHeaders().setCacheControl("no-store");
        try {
            String actor = InspectionBrowserWorkspaceController.actor();
            String path = request.getURI().getRawPath();
            if (request instanceof org.springframework.http.server.ServletServerHttpRequest servlet) {
                path = path.substring(servlet.getServletRequest().getContextPath().length());
            }
            if (request.getURI().getRawQuery() != null || !path.endsWith(WS_SUFFIX)) {
                response.setStatusCode(HttpStatus.BAD_REQUEST);
                return false;
            }
            var access = routes.resolve(path.substring(0, path.length() - WS_SUFFIX.length()), actor);
            var guard = sessions.open(request.getHeaders().getFirst(HttpHeaders.AUTHORIZATION), actor);
            attributes.put(ACCESS, access);
            attributes.put(GUARD, guard);
            return true;
        } catch (InspectionBrowserFlows.WorkspaceException denied) {
            response.setStatusCode(HttpStatus.valueOf(denied.status()));
            return false;
        } catch (ResponseStatusException denied) {
            response.setStatusCode(HttpStatus.FORBIDDEN);
            return false;
        }
    }

    @Override public void afterHandshake(ServerHttpRequest request, ServerHttpResponse response, WebSocketHandler handler, Exception failure) { }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        session.setTextMessageSizeLimit(InspectionBrowserDesktopController.MAX_PAYLOAD);
        session.setBinaryMessageSizeLimit(InspectionBrowserDesktopController.MAX_PAYLOAD);
        var access = (BrowserDesktopAccess) session.getAttributes().get(ACCESS);
        var guard = (InspectionBrowserDesktopSessions.Guard) session.getAttributes().get(GUARD);
        var bridge = new Bridge(new ConcurrentWebSocketSessionDecorator(session, 5000, InspectionBrowserDesktopController.MAX_PAYLOAD), access, guard);
        session.getAttributes().put(BRIDGE, bridge);
        try {
            guard.bind(() -> bridge.failClosed(CloseStatus.POLICY_VIOLATION));
            bridge.check();
            bridge.upstream = access.connect(client, bridge);
            bridge.upstream.whenComplete((socket, failure) -> {
                if (failure != null) bridge.close(CloseStatus.SERVER_ERROR);
                if (socket != null && bridge.closed.get()) {
                    socket.abort();
                    access.disconnected(socket);
                }
            });
            bridge.watch();
            bridge.keepalive();
        } catch (RuntimeException denied) { bridge.close(CloseStatus.POLICY_VIOLATION); }
    }

    @Override protected void handleTextMessage(WebSocketSession session, TextMessage message) { bridge(session).send(message.getPayload()); }

    @Override
    protected void handleBinaryMessage(WebSocketSession session, BinaryMessage message) {
        byte[] bytes = new byte[message.getPayloadLength()];
        message.getPayload().get(bytes);
        bridge(session).send(bytes);
    }

    @Override public void handleTransportError(WebSocketSession session, Throwable failure) { bridge(session).close(CloseStatus.SERVER_ERROR); }

    @Override public void afterConnectionClosed(WebSocketSession session, CloseStatus status) { bridge(session).close(status); }

    private static Bridge bridge(WebSocketSession session) { return (Bridge) session.getAttributes().get(BRIDGE); }

    private static final class Bridge implements WebSocket.Listener {
        private final WebSocketSession downstream;
        private final BrowserDesktopAccess access;
        private final InspectionBrowserDesktopSessions.Guard guard;
        private final AtomicBoolean closed = new AtomicBoolean();
        private final AtomicBoolean closing = new AtomicBoolean();
        private final AtomicBoolean revoking = new AtomicBoolean();
        private final AtomicInteger queued = new AtomicInteger();
        private final StringBuilder text = new StringBuilder();
        private final ByteArrayOutputStream binary = new ByteArrayOutputStream();
        private volatile CompletableFuture<WebSocket> upstream;
        private CompletableFuture<Void> writes = CompletableFuture.completedFuture(null);
        private CompletableFuture<WebSocket> closeFrame;
        private volatile WebSocket socket;

        private Bridge(WebSocketSession downstream, BrowserDesktopAccess access, InspectionBrowserDesktopSessions.Guard guard) {
            this.downstream = downstream;
            this.access = access;
            this.guard = guard;
        }

        private void check() {
            guard.check();
            access.check();
        }

        private synchronized void send(Object payload) {
            if (closing.get() || closed.get()) return;
            int length = payload instanceof String value ? value.getBytes(StandardCharsets.UTF_8).length : ((byte[]) payload).length;
            if (queued.addAndGet(length) > InspectionBrowserDesktopController.MAX_PAYLOAD || closed.get()) {
                close(CloseStatus.TOO_BIG_TO_PROCESS);
                return;
            }
            writes = writes.thenCompose(ignored -> {
                if (closing.get()) return CompletableFuture.<WebSocket>completedFuture(null);
                check();
                return upstream.thenCompose(peer -> {
                    if (closing.get()) return CompletableFuture.completedFuture(peer);
                    check();
                    return payload instanceof String value ? peer.sendText(value, true) : peer.sendBinary(ByteBuffer.wrap((byte[]) payload), true);
                });
            }).thenAccept(ignored -> { });
            writes.whenComplete((ignored, failure) -> {
                queued.addAndGet(-length);
                if (failure != null) close(CloseStatus.POLICY_VIOLATION);
            });
        }

        @Override public void onOpen(WebSocket peer) {
            socket = peer;
            if (closed.get()) peer.abort();
            else peer.request(1);
        }

        @Override
        public CompletionStage<?> onText(WebSocket peer, CharSequence data, boolean last) {
            if (closing.get()) {
                peer.request(1);
                return null;
            }
            if (text.length() + data.length() > InspectionBrowserDesktopController.MAX_PAYLOAD) {
                close(CloseStatus.TOO_BIG_TO_PROCESS);
                return null;
            }
            text.append(data);
            try {
                check();
                if (last) {
                    byte[] bytes = text.toString().getBytes(StandardCharsets.UTF_8);
                    if (bytes.length > InspectionBrowserDesktopController.MAX_PAYLOAD || !access.payloadSafe(bytes)) {
                        close(CloseStatus.POLICY_VIOLATION);
                        return null;
                    }
                    downstream.sendMessage(new TextMessage(text.toString()));
                    text.setLength(0);
                }
                peer.request(1);
            } catch (Exception denied) { close(CloseStatus.POLICY_VIOLATION); }
            return null;
        }

        @Override
        public CompletionStage<?> onBinary(WebSocket peer, ByteBuffer data, boolean last) {
            if (closing.get()) {
                peer.request(1);
                return null;
            }
            if (binary.size() + data.remaining() > InspectionBrowserDesktopController.MAX_PAYLOAD) {
                close(CloseStatus.TOO_BIG_TO_PROCESS);
                return null;
            }
            byte[] chunk = new byte[data.remaining()];
            data.get(chunk);
            binary.writeBytes(chunk);
            try {
                check();
                if (last) {
                    byte[] bytes = binary.toByteArray();
                    if (!access.payloadSafe(bytes)) {
                        close(CloseStatus.POLICY_VIOLATION);
                        return null;
                    }
                    downstream.sendMessage(new BinaryMessage(bytes));
                    binary.reset();
                }
                peer.request(1);
            } catch (Exception denied) { close(CloseStatus.POLICY_VIOLATION); }
            return null;
        }

        @Override
        public CompletionStage<?> onClose(WebSocket peer, int statusCode, String reason) {
            if (closed.get()) return null;
            if (statusCode != 1000 && statusCode != 1001) {
                failClosed(CloseStatus.SERVER_ERROR);
                return null;
            }
            if (!closing.getAndSet(true)) closeTimeout();
            return sendCloseFrame(peer).whenComplete((ignored, failure) -> {
                if (failure == null) finish(CloseStatus.NORMAL);
                else failClosed(CloseStatus.SERVER_ERROR);
            });
        }

        @Override public void onError(WebSocket peer, Throwable failure) { close(CloseStatus.SERVER_ERROR); }

        private void watch() {
            CompletableFuture.delayedExecutor(1, TimeUnit.SECONDS).execute(() -> {
                if (closed.get()) return;
                try {
                    check();
                    if (!downstream.isOpen() && !closing.get()) {
                        close(CloseStatus.NORMAL);
                        return;
                    }
                    watch();
                } catch (RuntimeException denied) { close(CloseStatus.POLICY_VIOLATION); }
            });
        }

        private void keepalive() {
            CompletableFuture.delayedExecutor(access.keepaliveDelayMillis(), TimeUnit.MILLISECONDS).execute(() -> {
                if (closed.get() || closing.get()) return;
                try {
                    if (!downstream.isOpen()) {
                        close(CloseStatus.NORMAL);
                        return;
                    }
                    guard.check();
                    access.keepalive();
                    keepalive();
                } catch (RuntimeException denied) { close(CloseStatus.POLICY_VIOLATION); }
            });
        }

        private void close(CloseStatus status) {
            if (closed.get()) return;
            if (status.getCode() != 1000 && status.getCode() != 1001 && status.getCode() != 1005) {
                failClosed(status);
                return;
            }
            if (!closing.compareAndSet(false, true)) return;
            CompletableFuture<Void> pending;
            synchronized (this) { pending = writes; }
            pending.thenCompose(ignored -> upstream).thenCompose(this::sendCloseFrame).whenComplete((ignored, failure) -> {
                if (failure != null) failClosed(CloseStatus.SERVER_ERROR);
            });
            closeTimeout();
        }

        private void closeTimeout() {
            CompletableFuture.delayedExecutor(1, TimeUnit.SECONDS).execute(() -> {
                if (!closed.get()) failClosed(CloseStatus.SERVER_ERROR);
            });
        }

        private synchronized CompletableFuture<WebSocket> sendCloseFrame(WebSocket peer) {
            if (closeFrame == null) {
                closeFrame = peer.sendClose(1000, "");
                peer.request(1);
            }
            return closeFrame;
        }

        private void failClosed(CloseStatus status) {
            if (closed.get() || !revoking.compareAndSet(false, true)) return;
            closing.set(true);
            try { access.revoke(); }
            finally { finish(status); }
        }

        private void finish(CloseStatus status) {
            if (!closed.compareAndSet(false, true)) return;
            guard.close();
            var peer = socket;
            if (peer != null) {
                peer.abort();
                access.disconnected(peer);
            }
            try { if (downstream.isOpen()) downstream.close(status); } catch (Exception ignored) { }
        }

        @Override public String toString() { return "BrowserDesktopBridge[redacted]"; }
    }
}
