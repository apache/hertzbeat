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

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import org.apache.hertzbeat.manager.credential.BrowserSessionOperators;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserDesktopSessions;
import org.apache.hertzbeat.manager.ui.session.UiSessionService;
import org.apache.hertzbeat.manager.ui.session.UiSessionView;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketMessage;
import org.springframework.web.socket.WebSocketSession;

class InspectionBrowserDesktopWebSocketHandlerTest {
    private static final String PATH = "/api/inspection-workflows/runs/run/browser-workspaces/scope/desktop/tab-1/api/ws";

    @Test
    void everyHandshakeRequiresAdminActorExactPathAndCurrentLeaseAndNeverAcceptsQueryToken() {
        var flows = mock(InspectionBrowserFlows.class);
        var operators = mock(BrowserSessionOperators.class);
        var authority = mock(BrowserDomainHttpAccess.class);
        var routes = new BrowserDesktopRoutes(flows, operators, authority);
        var client = mock(HttpClient.class);
        var sessions = mock(InspectionBrowserDesktopSessions.class);
        var guard = mock(InspectionBrowserDesktopSessions.Guard.class);
        when(sessions.open(any(), eq("alice"))).thenReturn(guard);
        var handler = new InspectionBrowserDesktopWebSocketHandler(routes, sessions, client);
        var request = mock(ServerHttpRequest.class);
        var response = mock(ServerHttpResponse.class);
        when(request.getURI()).thenReturn(URI.create("http://localhost" + PATH));
        when(response.getHeaders()).thenReturn(new HttpHeaders());
        when(request.getHeaders()).thenReturn(new HttpHeaders());
        Map<String, Object> attributes = new HashMap<>();
        try (var auth = mockStatic(SurenessContextHolder.class)) {
            assertFalse(handler.beforeHandshake(request, response, handler, attributes));
            verify(response).setStatusCode(HttpStatus.FORBIDDEN);
            var subject = mock(SubjectSum.class);
            auth.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("guest"));
            assertFalse(handler.beforeHandshake(request, response, handler, attributes));
            when(subject.getRoles()).thenReturn(List.of("admin"));
            assertFalse(handler.beforeHandshake(request, response, handler, attributes));
            when(subject.getPrincipal()).thenReturn("alice");
            when(request.getURI()).thenReturn(URI.create("http://localhost" + PATH + "?token=forbidden"));
            assertFalse(handler.beforeHandshake(request, response, handler, attributes));
            verify(response).setStatusCode(HttpStatus.BAD_REQUEST);
            verifyNoInteractions(flows, client);
            when(request.getURI()).thenReturn(URI.create("http://localhost" + PATH));
            when(flows.desktop("run", "scope", "alice", "tab-1"))
                    .thenThrow(new InspectionBrowserFlows.WorkspaceException(409, "WORKSPACE_OWNER_CONFLICT"));
            assertFalse(handler.beforeHandshake(request, response, handler, attributes));
            verify(response).setStatusCode(HttpStatus.CONFLICT);
            var access = mock(InspectionBrowserFlows.DesktopAccess.class);
            org.mockito.Mockito.doReturn(access).when(flows).desktop("run", "scope", "alice", "tab-1");
            assertTrue(handler.beforeHandshake(request, response, handler, attributes));
            var owner = new Owner("alice", "default");
            when(authority.owner()).thenReturn(owner);
            when(operators.desktop(owner, "renewal", "tab-1")).thenReturn(access);
            when(request.getURI()).thenReturn(URI.create("http://localhost/api/browser-sessions/operators/renewal/desktop/tab-1/api/ws"));
            assertTrue(handler.beforeHandshake(request, response, handler, new HashMap<>()));
            verify(operators).desktop(owner, "renewal", "tab-1");
            assertTrue(attributes.containsValue(access));
            verifyNoInteractions(client);
        }
    }

    @Test
    void relaysBoundedTextAndBinaryBothWaysAndClosesImmediatelyWhenItsLeaseIsRevoked() throws Exception {
        var flows = mock(InspectionBrowserFlows.class);
        var routes = new BrowserDesktopRoutes(flows, mock(BrowserSessionOperators.class), mock(BrowserDomainHttpAccess.class));
        var client = mock(HttpClient.class);
        var sessions = mock(InspectionBrowserDesktopSessions.class);
        var guard = mock(InspectionBrowserDesktopSessions.Guard.class);
        when(sessions.open(any(), eq("alice"))).thenReturn(guard);
        var access = mock(InspectionBrowserFlows.DesktopAccess.class);
        var socket = mock(WebSocket.class);
        when(socket.sendText(any(), eq(true))).thenReturn(CompletableFuture.completedFuture(socket));
        when(socket.sendBinary(any(), eq(true))).thenReturn(CompletableFuture.completedFuture(socket));
        when(access.payloadSafe(any())).thenReturn(true);
        when(access.keepaliveDelayMillis()).thenReturn(20_000L);
        when(access.connect(eq(client), any())).thenReturn(CompletableFuture.completedFuture(socket));
        var active = new AtomicBoolean(true);
        doAnswer(invocation -> {
            if (!active.get()) throw new InspectionBrowserFlows.WorkspaceException(410, "WORKSPACE_DESKTOP_CLOSED");
            return null;
        }).when(access).check();
        var handler = new InspectionBrowserDesktopWebSocketHandler(routes, sessions, client);
        var request = mock(ServerHttpRequest.class);
        var response = mock(ServerHttpResponse.class);
        when(request.getURI()).thenReturn(URI.create("http://localhost" + PATH));
        when(response.getHeaders()).thenReturn(new HttpHeaders());
        when(request.getHeaders()).thenReturn(new HttpHeaders());
        Map<String, Object> attributes = new HashMap<>();
        try (var auth = mockStatic(SurenessContextHolder.class)) {
            var subject = mock(SubjectSum.class);
            auth.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(subject.getPrincipal()).thenReturn("alice");
            when(flows.desktop("run", "scope", "alice", "tab-1")).thenReturn(access);
            assertTrue(handler.beforeHandshake(request, response, handler, attributes));
        }
        var session = mock(WebSocketSession.class);
        when(session.getAttributes()).thenReturn(attributes);
        when(session.getId()).thenReturn("downstream-session");
        when(session.isOpen()).thenReturn(true);
        handler.afterConnectionEstablished(session);
        var listener = ArgumentCaptor.forClass(WebSocket.Listener.class);
        verify(access).connect(eq(client), listener.capture());
        listener.getValue().onOpen(socket);
        handler.handleMessage(session, new TextMessage("client-text"));
        handler.handleMessage(session, new BinaryMessage(new byte[]{1, 2, 3}));
        verify(socket).sendText("client-text", true);
        verify(socket).sendBinary(ByteBuffer.wrap(new byte[]{1, 2, 3}), true);
        listener.getValue().onText(socket, "server-", false);
        listener.getValue().onText(socket, "text", true);
        listener.getValue().onBinary(socket, ByteBuffer.wrap(new byte[]{4, 5}), true);
        var forwarded = ArgumentCaptor.forClass(WebSocketMessage.class);
        verify(session, org.mockito.Mockito.times(2)).sendMessage(forwarded.capture());
        org.junit.jupiter.api.Assertions.assertEquals("server-text", forwarded.getAllValues().get(0).getPayload());
        org.junit.jupiter.api.Assertions.assertEquals(ByteBuffer.wrap(new byte[]{4, 5}), forwarded.getAllValues().get(1).getPayload());
        active.set(false);
        listener.getValue().onText(socket, "must-not-cross", true);
        verify(session).close(CloseStatus.POLICY_VIOLATION);
        verify(socket).abort();
        verify(access).disconnected(socket);
        handler.afterConnectionClosed(session, CloseStatus.NORMAL);
    }

    @Test
    void theRegisteredSpringRouteKeepsTheDefaultSameOriginHandshakeCheck() throws Exception {
        var registry = new org.springframework.web.socket.config.annotation.ServletWebSocketHandlerRegistry();
        new org.apache.hertzbeat.manager.config.InspectionBrowserDesktopWebSocketConfiguration(mock(BrowserDesktopRoutes.class),
                mock(InspectionBrowserDesktopSessions.class))
                .registerWebSocketHandlers(registry);
        var mapping = (org.springframework.web.servlet.handler.SimpleUrlHandlerMapping) registry.getHandlerMapping();
        var expected = java.util.Set.of(BrowserDesktopRoutes.WORKFLOW + "/api/ws", BrowserDesktopRoutes.OPERATOR + "/api/ws");
        org.junit.jupiter.api.Assertions.assertEquals(expected, mapping.getUrlMap().keySet());
        mapping.setApplicationContext(new org.springframework.web.context.support.StaticWebApplicationContext());
        for (String route : expected) {
            var registered = (org.springframework.web.socket.server.support.WebSocketHttpRequestHandler) mapping.getUrlMap().get(route);
            var origin = registered.getHandshakeInterceptors().stream()
                    .filter(org.springframework.web.socket.server.support.OriginHandshakeInterceptor.class::isInstance).findFirst().orElseThrow();
            String path = route.replace("{runId}", "run").replace("{scope}", "scope").replace("{id}", "renewal").replace("{clientId}", "tab-1");
            var request = new org.springframework.mock.web.MockHttpServletRequest("GET", path);
            request.setServerName("localhost");
            request.setServerPort(80);
            request.addHeader("Origin", "http://foreign.example");
            var response = new org.springframework.mock.web.MockHttpServletResponse();
            assertFalse(origin.beforeHandshake(new org.springframework.http.server.ServletServerHttpRequest(request),
                    new org.springframework.http.server.ServletServerHttpResponse(response), registered.getWebSocketHandler(), new HashMap<>()));
            org.junit.jupiter.api.Assertions.assertEquals(403, response.getStatus());
            request.removeHeader("Origin");
            request.addHeader("Origin", "http://localhost");
            assertTrue(origin.beforeHandshake(new org.springframework.http.server.ServletServerHttpRequest(request),
                    new org.springframework.http.server.ServletServerHttpResponse(new org.springframework.mock.web.MockHttpServletResponse()),
                    registered.getWebSocketHandler(), new HashMap<>()));
            org.springframework.web.util.ServletRequestPathUtils.parseAndCache(request);
            org.junit.jupiter.api.Assertions.assertSame(registered, mapping.getHandler(request).getHandler());
        }
    }

    @Test
    void currentAccountRevocationClosesTheFlowAndPeerEvenWithoutAnyWebsocketInput() throws Exception {
        var flows = mock(InspectionBrowserFlows.class);
        var routes = new BrowserDesktopRoutes(flows, mock(BrowserSessionOperators.class), mock(BrowserDomainHttpAccess.class));
        var client = mock(HttpClient.class);
        var access = mock(InspectionBrowserFlows.DesktopAccess.class);
        var socket = mock(WebSocket.class);
        var ui = mock(UiSessionService.class);
        when(ui.inspect("ui-access-A")).thenReturn(new UiSessionView(true, "alice", List.of("admin"), "default",
                java.time.Instant.now().plusSeconds(3600)));
        var sessions = new InspectionBrowserDesktopSessions(ui);
        when(access.keepaliveDelayMillis()).thenReturn(20_000L);
        when(access.connect(eq(client), any())).thenReturn(CompletableFuture.completedFuture(socket));
        var handler = new InspectionBrowserDesktopWebSocketHandler(routes, sessions, client);
        var request = mock(ServerHttpRequest.class);
        var response = mock(ServerHttpResponse.class);
        when(request.getURI()).thenReturn(URI.create("http://localhost" + PATH));
        when(response.getHeaders()).thenReturn(new HttpHeaders());
        var headers = new HttpHeaders();
        headers.setBearerAuth("ui-access-A");
        when(request.getHeaders()).thenReturn(headers);
        Map<String, Object> attributes = new HashMap<>();
        try (var auth = mockStatic(SurenessContextHolder.class)) {
            var subject = mock(SubjectSum.class);
            auth.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(subject.getPrincipal()).thenReturn("alice");
            when(flows.desktop("run", "scope", "alice", "tab-1")).thenReturn(access);
            assertTrue(handler.beforeHandshake(request, response, handler, attributes));
        }
        var session = mock(WebSocketSession.class);
        when(session.getAttributes()).thenReturn(attributes);
        when(session.getId()).thenReturn("revoked-session");
        when(session.isOpen()).thenReturn(true);
        handler.afterConnectionEstablished(session);
        var listener = ArgumentCaptor.forClass(WebSocket.Listener.class);
        verify(access).connect(eq(client), listener.capture());
        listener.getValue().onOpen(socket);
        when(ui.inspect("ui-access-A")).thenReturn(UiSessionView.anonymous());
        verify(access, org.mockito.Mockito.timeout(2500)).revoke();
        verify(session, org.mockito.Mockito.timeout(2500)).close(CloseStatus.POLICY_VIOLATION);
        verify(socket).abort();
        verify(access).disconnected(socket);
    }

    @Test
    void confirmedNormalClosePreservesThePageAndOnlyReleasesItsTransportAfterTheUpstreamAcknowledges() throws Exception {
        for (var status : List.of(CloseStatus.NORMAL, CloseStatus.GOING_AWAY, CloseStatus.NO_STATUS_CODE)) {
            var connected = connected();
            connected.handler().afterConnectionClosed(connected.session(), status);
            verify(connected.socket()).sendClose(1000, "");
            verify(connected.access(), org.mockito.Mockito.never()).revoke();
            verify(connected.socket(), org.mockito.Mockito.never()).abort();
            connected.listener().onClose(connected.socket(), 1000, "");
            verify(connected.socket()).abort();
            verify(connected.access()).disconnected(connected.socket());
            verify(connected.access(), org.mockito.Mockito.never()).revoke();
            connected.sessions().loggedOut(org.apache.hertzbeat.manager.ui.session.UiSessionLoggedOut.forToken("ui-access-A"));
            verify(connected.access(), org.mockito.Mockito.never()).revoke();
        }
    }

    @Test
    void logoutDuringCloseHandshakeStillRevokesTheDesktopBeforeAnyDataChannelCanLinger() throws Exception {
        var connected = connected();
        connected.handler().afterConnectionClosed(connected.session(), CloseStatus.NORMAL);
        connected.sessions().loggedOut(org.apache.hertzbeat.manager.ui.session.UiSessionLoggedOut.forToken(
                "ui-access-A", java.time.Instant.now().plusSeconds(3600)));
        verify(connected.access()).revoke();
        verify(connected.socket()).abort();
        verify(connected.session()).close(CloseStatus.POLICY_VIOLATION);
    }

    @Test
    void abnormalCloseAndAnUnacknowledgedCloseFailClosedInsteadOfLeavingAnUnmonitoredPeer() throws Exception {
        var abnormal = connected();
        abnormal.handler().afterConnectionClosed(abnormal.session(), CloseStatus.NO_CLOSE_FRAME);
        verify(abnormal.access()).revoke();
        verify(abnormal.socket()).abort();
        var unconfirmed = connected();
        unconfirmed.handler().afterConnectionClosed(unconfirmed.session(), CloseStatus.NORMAL);
        verify(unconfirmed.socket()).sendClose(1000, "");
        verify(unconfirmed.access(), org.mockito.Mockito.timeout(2500)).revoke();
        verify(unconfirmed.socket(), org.mockito.Mockito.timeout(2500)).abort();
    }

    private Connected connected() throws Exception {
        var flows = mock(InspectionBrowserFlows.class);
        var routes = new BrowserDesktopRoutes(flows, mock(BrowserSessionOperators.class), mock(BrowserDomainHttpAccess.class));
        var client = mock(HttpClient.class);
        var access = mock(InspectionBrowserFlows.DesktopAccess.class);
        var socket = mock(WebSocket.class);
        when(socket.sendClose(1000, "")).thenReturn(CompletableFuture.completedFuture(socket));
        var ui = mock(UiSessionService.class);
        when(ui.inspect("ui-access-A")).thenReturn(new UiSessionView(true, "alice", List.of("admin"), "default",
                java.time.Instant.now().plusSeconds(3600)));
        var sessions = new InspectionBrowserDesktopSessions(ui);
        when(access.keepaliveDelayMillis()).thenReturn(20_000L);
        when(access.connect(eq(client), any())).thenReturn(CompletableFuture.completedFuture(socket));
        var handler = new InspectionBrowserDesktopWebSocketHandler(routes, sessions, client);
        var request = mock(ServerHttpRequest.class);
        var response = mock(ServerHttpResponse.class);
        when(request.getURI()).thenReturn(URI.create("http://localhost" + PATH));
        when(response.getHeaders()).thenReturn(new HttpHeaders());
        var headers = new HttpHeaders();
        headers.setBearerAuth("ui-access-A");
        when(request.getHeaders()).thenReturn(headers);
        Map<String, Object> attributes = new HashMap<>();
        try (var auth = mockStatic(SurenessContextHolder.class)) {
            var subject = mock(SubjectSum.class);
            auth.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(subject.getPrincipal()).thenReturn("alice");
            when(flows.desktop("run", "scope", "alice", "tab-1")).thenReturn(access);
            assertTrue(handler.beforeHandshake(request, response, handler, attributes));
        }
        var session = mock(WebSocketSession.class);
        when(session.getAttributes()).thenReturn(attributes);
        when(session.getId()).thenReturn("close-handshake-session");
        when(session.isOpen()).thenReturn(true);
        handler.afterConnectionEstablished(session);
        var listener = ArgumentCaptor.forClass(WebSocket.Listener.class);
        verify(access).connect(eq(client), listener.capture());
        listener.getValue().onOpen(socket);
        return new Connected(handler, sessions, session, access, socket, listener.getValue());
    }

    private record Connected(InspectionBrowserDesktopWebSocketHandler handler, InspectionBrowserDesktopSessions sessions,
                             WebSocketSession session, InspectionBrowserFlows.DesktopAccess access, WebSocket socket, WebSocket.Listener listener) { }
}
