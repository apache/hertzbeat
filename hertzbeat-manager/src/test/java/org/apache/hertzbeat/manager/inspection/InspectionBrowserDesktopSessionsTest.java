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

package org.apache.hertzbeat.manager.inspection;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.google.gson.Gson;
import com.usthe.sureness.util.JsonWebTokenUtil;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.common.observability.gateway.ObservabilityAccessTokenGateway;
import org.apache.hertzbeat.manager.service.AccountService;
import org.apache.hertzbeat.manager.ui.session.UiSessionLoggedOut;
import org.apache.hertzbeat.manager.ui.session.UiSessionService;
import org.apache.hertzbeat.manager.ui.session.UiSessionView;
import org.junit.jupiter.api.Test;

class InspectionBrowserDesktopSessionsTest {
    @Test
    void currentAccountCredentialAndRoleFailuresRevokeTheBoundDesktopUsingTheExistingSessionInspector() {
        JsonWebTokenUtil.setDefaultSecretKey("desktop-test-signing-key-private-fixture-012345678901234567890123456789012345678901234567890123456789");
        for (String reason : List.of("disabled", "outdated roles", "outdated credential version")) {
            var accounts = mock(AccountService.class);
            var sessions = new InspectionBrowserDesktopSessions(new UiSessionService(accounts));
            String token = JsonWebTokenUtil.issueJwt("alice", 3600L, List.of("admin"), new java.util.HashMap<>(Map.of(
                    AuthTokenScopes.CLAIM_TOKEN_SCOPE, AuthTokenScopes.UI_SESSION,
                    ObservabilityAccessTokenGateway.CLAIM_CREDENTIAL_VERSION, 7L)));
            var revoked = new AtomicInteger();
            var guard = sessions.open("Bearer " + token, "alice");
            guard.bind(revoked::incrementAndGet);
            guard.check();
            assertFalse(guard.toString().contains(token));
            assertFalse(new Gson().toJson(guard).contains(token));
            when(accounts.checkSessionAccess("alice", List.of("admin"), 7L)).thenReturn(reason);
            assertThrows(InspectionBrowserFlows.WorkspaceException.class, guard::check);
            assertEquals(1, revoked.get());
            assertThrows(InspectionBrowserFlows.WorkspaceException.class, guard::check);
            assertEquals(1, revoked.get());
        }
    }

    @Test
    void logoutOnlyRevokesTheMatchingTokenAndLateBindingCannotResurrectItsDesktop() {
        var service = mock(UiSessionService.class);
        var view = new UiSessionView(true, "alice", List.of("admin"), "default", Instant.now().plusSeconds(3600));
        when(service.inspect("ui-access-A")).thenReturn(view);
        when(service.inspect("ui-access-B")).thenReturn(view);
        var sessions = new InspectionBrowserDesktopSessions(service);
        var first = sessions.open("Bearer ui-access-A", "alice");
        var other = sessions.open("Bearer ui-access-B", "alice");
        var firstRevoked = new AtomicInteger();
        var otherRevoked = new AtomicInteger();
        other.bind(otherRevoked::incrementAndGet);
        var event = UiSessionLoggedOut.forToken("ui-access-A", view.expiresAt());
        assertFalse(event.toString().contains("ui-access-A"));
        assertFalse(event.tokenFingerprint().contains("ui-access-A"));
        sessions.loggedOut(event);
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> first.bind(firstRevoked::incrementAndGet));
        assertEquals(1, firstRevoked.get());
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, first::check);
        other.check();
        assertEquals(0, otherRevoked.get());
        other.close();
        sessions.loggedOut(UiSessionLoggedOut.forToken("ui-access-B"));
        assertEquals(0, otherRevoked.get());
    }

    @Test
    void logoutBeforeHandshakeRegistrationRejectsTheOldTokenWithoutChangingGlobalSessionInspection() {
        var service = mock(UiSessionService.class);
        var view = new UiSessionView(true, "alice", List.of("admin"), "default", Instant.now().plusSeconds(3600));
        when(service.inspect("ui-access-A")).thenReturn(view);
        when(service.inspect("ui-access-B")).thenReturn(view);
        var sessions = new InspectionBrowserDesktopSessions(service);
        sessions.loggedOut(UiSessionLoggedOut.forToken("ui-access-A", view.expiresAt()));
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> sessions.open("Bearer ui-access-A", "alice"));
        assertEquals(view, service.inspect("ui-access-A"));
        var other = sessions.open("Bearer ui-access-B", "alice");
        other.check();
        other.close();
    }

    @Test
    void logoutDuringInitialInspectionCannotPublishAnAuthorizedGuardAfterTheEvent() throws Exception {
        var service = mock(UiSessionService.class);
        var view = new UiSessionView(true, "alice", List.of("admin"), "default", Instant.now().plusSeconds(3600));
        var inspecting = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        when(service.inspect("ui-access-A")).thenAnswer(invocation -> {
            inspecting.countDown();
            org.junit.jupiter.api.Assertions.assertTrue(finish.await(2, TimeUnit.SECONDS));
            return view;
        });
        var sessions = new InspectionBrowserDesktopSessions(service);
        var opening = new FutureTask<>(() -> sessions.open("Bearer ui-access-A", "alice"));
        Thread.startVirtualThread(opening);
        org.junit.jupiter.api.Assertions.assertTrue(inspecting.await(2, TimeUnit.SECONDS));
        sessions.loggedOut(UiSessionLoggedOut.forToken("ui-access-A", view.expiresAt()));
        finish.countDown();
        var failed = assertThrows(java.util.concurrent.ExecutionException.class, () -> opening.get(2, TimeUnit.SECONDS));
        org.junit.jupiter.api.Assertions.assertInstanceOf(InspectionBrowserFlows.WorkspaceException.class, failed.getCause());
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> sessions.open("Bearer ui-access-A", "alice"));
    }

    @Test
    void rejectsMissingSessionsForeignPrincipalsAndNonAdminRoles() {
        var service = mock(UiSessionService.class);
        var sessions = new InspectionBrowserDesktopSessions(service);
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> sessions.open(null, "alice"));
        when(service.inspect("ui-access-A")).thenReturn(new UiSessionView(true, "alice", List.of("admin"), "default", Instant.now().plusSeconds(3600)));
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> sessions.open("Bearer ui-access-A", "bob"));
        when(service.inspect("ui-access-A")).thenReturn(new UiSessionView(true, "alice", List.of("guest"), "default", Instant.now().plusSeconds(3600)));
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> sessions.open("Bearer ui-access-A", "alice"));
        when(service.inspect("ui-access-A")).thenReturn(UiSessionView.anonymous());
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> sessions.open("Bearer ui-access-A", "alice"));
        when(service.inspect("ui-access-A")).thenReturn(new UiSessionView(true, "alice", List.of("admin"), "default", null));
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> sessions.open("Bearer ui-access-A", "alice"));
    }
}
