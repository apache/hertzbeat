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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import com.google.gson.JsonParser;
import java.util.List;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserOperatorProcess;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainOwnedScopes;
import org.junit.jupiter.api.Test;

class BrowserSessionOperatorsTest {
    @Test
    void returnsTheNativeRenewalOnlyToItsOpeningWorkspaceAndTab() {
        var owner = new Owner("operator", "alpha");
        var store = mock(BrowserSessionStore.class);
        when(store.encryptionReady()).thenReturn(true);
        var view = new BrowserSessionStore.View("synthetic", "Fixture", "https://fixture.invalid", "https://fixture.invalid",
                "Workspace", List.of(), "", 60, 0, "NEEDS_LOGIN", null, null, 0, null);
        when(store.get("synthetic")).thenReturn(view);
        var scopes = mock(BrowserDomainOwnedScopes.class);
        var prepared = mock(BrowserDomainOwnedScopes.Prepared.class);
        when(scopes.prepare(eq(owner), any(), eq("operator"), eq(view.loginUrl()), anyLong(), eq("session:synthetic"))).thenReturn(prepared);
        var process = mock(BrowserOperatorProcess.class);
        when(process.alive()).thenReturn(true);
        when(process.usesNativeDesktop()).thenReturn(true);
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        when(gateway.openOperator(any(), any())).thenReturn(process);
        var service = new BrowserSessionOperators(store, gateway);
        service.setScopes(scopes);
        var attempt = service.open(owner, "synthetic", "tab-a");
        var base = "/api/browser-sessions/operators/" + attempt.id() + "/desktop/tab-a";
        when(process.openDesktop(base)).thenReturn(new BrowserWorkspaceReply.Desktop("neko", base, "screen", 1280, 720));
        when(process.desktopSessionId()).thenReturn("screen");
        var frame = new BrowserSessionOperators.Input("frame", null, null, null, null, null, "tab-a");
        assertThrows(IllegalArgumentException.class, () -> service.command(new Owner("operator", "beta"), attempt.id(), frame));
        assertThrows(IllegalArgumentException.class, () -> service.command(owner, attempt.id(),
                new BrowserSessionOperators.Input("frame", null, null, null, null, null, "tab-b")));
        var response = service.command(owner, attempt.id(), frame);
        assertEquals(java.util.Set.of("desktop"), response.keySet());
        assertEquals(base, response.getAsJsonObject("desktop").get("serverUrl").getAsString());
        assertThrows(IllegalArgumentException.class, () -> service.command(owner, attempt.id(),
                new BrowserSessionOperators.Input("key", null, null, null, "Tab", null)));
        verify(process, never()).exchange(any());
        var access = service.desktop(owner, attempt.id(), "tab-a");
        access.check();
        service.cancel(owner, attempt.id());
        assertThrows(RuntimeException.class, access::check);
    }

    @Test
    void ownsInteractionDeduplicatesWindowsAndKeepsStateOffUi() {
        var store = mock(BrowserSessionStore.class);
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var process = mock(BrowserOperatorProcess.class);
        var view = new BrowserSessionStore.View("synthetic", "Fixture", "https://fixture.invalid", "https://fixture.invalid",
                "Workspace", List.of(), "", 60, 0, "NEEDS_LOGIN", null, null, 0, null);
        when(store.encryptionReady()).thenReturn(true);
        when(store.get("synthetic")).thenReturn(view);
        when(gateway.openOperator(any())).thenReturn(process);
        when(process.alive()).thenReturn(true);
        when(process.exchange(any())).thenReturn(JsonParser.parseString("{\"image\":\"synthetic\",\"width\":1120,\"height\":720,\"storageState\":{\"cookies\":[]}} ").getAsJsonObject());
        var service = new BrowserSessionOperators(store, gateway);
        var opened = service.open("owner", "synthetic");
        var frame = new BrowserSessionOperators.Input("frame", null, null, null, null, null);
        assertThrows(IllegalArgumentException.class, () -> service.command("another-admin", opened.id(), frame));
        verify(process, never()).exchange(any());
        assertEquals(false, service.command("owner", opened.id(), frame).has("storageState"));
        assertThrows(IllegalArgumentException.class, () -> service.open("owner", "synthetic"));
        service.cancel("owner", opened.id());
        verify(process).close();
        assertThrows(IllegalArgumentException.class, () -> service.command("owner", opened.id(), frame));
    }
}
