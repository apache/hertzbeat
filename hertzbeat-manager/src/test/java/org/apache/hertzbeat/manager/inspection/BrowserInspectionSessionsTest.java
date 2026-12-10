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
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionLogin;
import org.apache.hertzbeat.collector.runtime.browser.BrowserStepResult;
import org.apache.hertzbeat.collector.runtime.browser.BrowserVisualResult;
import org.apache.hertzbeat.manager.credential.BrowserSessionStore;
import org.junit.jupiter.api.Test;

class BrowserInspectionSessionsTest {
    @Test void expiryAfterReuseAllowsNewRunButExpiryAfterLoginRequiresHuman() {
        var store = mock(BrowserSessionStore.class);
        var view = new BrowserSessionStore.View("session", "Synthetic", "https://example.test/app", "https://example.test",
                "Ready", List.of(), "cred:synthetic@1", 60, 4, "READY", 1L, Long.MAX_VALUE, 0, null);
        when(store.get("session")).thenReturn(view);
        when(store.state("session", "https://example.test/app")).thenReturn(new BrowserSessionStore.State(view, null));
        var service = new BrowserInspectionSessions(store, mock(BrowserInspectionCredentialResolver.class));
        var result = mock(BrowserVisualResult.class);
        when(result.failureKind()).thenReturn("AUTH_EXPIRED");
        when(result.steps()).thenReturn(List.of());
        try (var lease = service.acquire("session", "https://example.test/app", "first")) { lease.finish(result); }
        verify(store).invalidate("session", 4, "AUTH_EXPIRED");
        var login = mock(BrowserStepResult.class);
        when(login.type()).thenReturn("login");
        when(login.status()).thenReturn("PASSED");
        when(result.steps()).thenReturn(List.of(login));
        try (var lease = service.acquire("session", "https://example.test/app", "next")) { lease.finish(result); }
        verify(store).invalidate("session", 4, "LOGIN_FAILED");
    }

    @Test void validStateDoesNotResolvePasswordAndAdmissionIsReleased() {
        var store = mock(BrowserSessionStore.class);
        var credentials = mock(BrowserInspectionCredentialResolver.class);
        var view = new BrowserSessionStore.View("session", "Synthetic", "https://example.test/app", "https://example.test",
                "Ready", List.of(), "cred:synthetic@1", 60, 4, "READY", 1L, Long.MAX_VALUE, 0, null);
        when(store.get("session")).thenReturn(view);
        when(store.state("session", "https://example.test/app"))
                .thenReturn(new BrowserSessionStore.State(view, "{\"cookies\":[],\"origins\":[]}"));
        var service = new BrowserInspectionSessions(store, credentials);
        try (var lease = service.acquire("session", "https://example.test/app", "run")) {
            verify(credentials, never()).resolve(anyString(), anyString(), anyString(), any(), anyString());
            assertEquals("SESSION_BUSY", assertThrows(IllegalArgumentException.class,
                    () -> service.acquire("session", "https://example.test/app", "another")).getMessage());
            var material = new BrowserInspectionLogin("https://example.test", "fictional", "fictional", "Account", "Password", "Sign in", "Ready");
            when(credentials.resolve(eq(view.credentialRef()), anyString(), anyString(), any(), eq("run"))).thenReturn(BrowserInspectionLogin.deferred("https://example.test", "ai", "", "", "", "Ready", origin -> material));
            assertEquals("fictional", lease.login().release("https://example.test").username());
            var result = mock(BrowserVisualResult.class);
            when(result.failureKind()).thenReturn("LOGIN_HUMAN_REQUIRED");
            lease.finish(result);
            verify(store).invalidate("session", 4, "LOGIN_HUMAN_REQUIRED");
        }
        try (var second = service.acquire("session", "https://example.test/app", "next")) {
            assertEquals("BrowserSessionLease[REDACTED]", second.toString());
        }
    }

    @Test void pendingAuthenticationRejectsBeforeCredentialOrBrowserAdmission() {
        var store = mock(BrowserSessionStore.class);
        var credentials = mock(BrowserInspectionCredentialResolver.class);
        when(store.get("session")).thenReturn(new BrowserSessionStore.View("session", "Synthetic", "https://example.test", "https://example.test",
                "Ready", List.of(), "", 60, 4, "AUTH_REQUIRED", 1L, Long.MAX_VALUE, 1, "AUTH_REQUIRED"));
        when(store.state("session", "https://example.test"))
                .thenThrow(new IllegalArgumentException("SESSION_AUTH_REQUIRED"));
        var service = new BrowserInspectionSessions(store, credentials);
        for (int attempt = 0; attempt < 2; attempt++) {
            assertEquals("SESSION_AUTH_REQUIRED", assertThrows(IllegalArgumentException.class,
                    () -> service.acquire("session", "https://example.test", "run")).getMessage());
        }
        verify(credentials, never()).resolve(anyString(), anyString(), anyString(), any(), anyString());
    }

    @Test void phaseSuccessDoesNotMarkAnInterruptedLoginAsAuthenticated() {
        var store = mock(BrowserSessionStore.class);
        var view = new BrowserSessionStore.View("session", "Synthetic", "https://example.test/app", "https://example.test",
                "Ready", List.of(), "", 60, 4, "READY", 1L, Long.MAX_VALUE, 0, null);
        when(store.get("session")).thenReturn(view);
        when(store.state("session", "https://example.test/app")).thenReturn(new BrowserSessionStore.State(view, null));
        var service = new BrowserInspectionSessions(store, mock(BrowserInspectionCredentialResolver.class));
        var result = mock(BrowserVisualResult.class);
        when(result.failureKind()).thenReturn("RUNTIME_CANCELLED");
        when(result.steps()).thenReturn(List.of(new BrowserStepResult(-100, "login-navigation", "PASSED", 1, null)));
        try (var lease = service.acquire("session", "https://example.test/app", "cancelled")) { lease.finish(result); }
        verify(store, never()).checked("session", 4);
        when(result.failureKind()).thenReturn("LOGIN_NETWORK_ORIGIN_BLOCKED");
        try (var lease = service.acquire("session", "https://example.test/app", "blocked")) { lease.finish(result); }
        verify(store).invalidate("session", 4, "LOGIN_NETWORK_ORIGIN_BLOCKED");
    }

}
