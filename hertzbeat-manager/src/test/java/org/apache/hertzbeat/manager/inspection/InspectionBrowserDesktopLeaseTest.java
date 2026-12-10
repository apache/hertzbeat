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
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.google.gson.JsonParser;
import java.util.List;
import org.apache.hertzbeat.collector.runtime.browser.BrowserFlowProcess;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply;
import org.junit.jupiter.api.Test;

class InspectionBrowserDesktopLeaseTest {
    @Test
    void checksActorTabRunScopeExpiryAndGenerationWithoutAllowingAnOccupiedWorkspaceToBeTaken() {
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var process = mock(BrowserFlowProcess.class);
        when(gateway.openFlow(any(), anyLong())).thenReturn(process);
        when(process.available()).thenReturn(true);
        when(process.desktopAvailable("desktop-session")).thenReturn(true);
        when(process.desktopView(anyString())).thenAnswer(invocation ->
                new BrowserWorkspaceReply.Desktop("neko", invocation.getArgument(0), "desktop-session", 1280, 720));
        when(process.workspace(any())).thenReturn(new BrowserWorkspaceReply(null, List.of(), null, System.currentTimeMillis() + 60_000));
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        flows.execute("run", "scope", "reference", "open", JsonParser.parseString("{\"url\":\"http://127.0.0.1/\"}").getAsJsonObject(),
                null, System.currentTimeMillis() + 90_000, 1000, () -> false);
        assertStatus(409, () -> flows.desktop("run", "scope", "alice", "tab-1"));
        var reply = flows.workspace("run", "scope", "alice", "tab-1", new BrowserWorkspaceCommand("take", "take", null));
        assertEquals("/api/inspection-workflows/runs/run/browser-workspaces/scope/desktop/tab-1", reply.desktop().serverUrl());
        var access = flows.desktop("run", "scope", "alice", "tab-1");
        access.check();
        org.junit.jupiter.api.Assertions.assertTrue(access.keepaliveDelayMillis() <= 20_000);
        assertFalse(access.toString().contains("alice"));
        assertStatus(409, () -> flows.desktop("run", "scope", "bob", "tab-1"));
        assertStatus(409, () -> flows.desktop("run", "scope", "alice", "tab-2"));
        assertStatus(404, () -> flows.desktop("foreign", "scope", "alice", "tab-1"));
        assertStatus(404, () -> flows.desktop("run", "foreign", "alice", "tab-1"));
        assertStatus(409, () -> flows.workspace("run", "scope", "bob", "tab-2", new BrowserWorkspaceCommand("foreign", "take", null)));
        verify(process, times(1)).workspace(any());
        when(process.desktopKeepalive("desktop-session")).thenReturn(System.currentTimeMillis() + 70_000);
        access.keepalive();
        verify(process).desktopKeepalive("desktop-session");
        flows.workspace("run", "scope", "alice", "tab-1", new BrowserWorkspaceCommand("release", "release", null));
        assertStatus(410, access::check);
        assertStatus(409, () -> flows.desktop("run", "scope", "alice", "tab-1"));
        flows.workspace("run", "scope", "bob", "tab-2", new BrowserWorkspaceCommand("retake", "take", null));
        var replacement = flows.desktop("run", "scope", "bob", "tab-2");
        assertStatus(410, access::check);
        flows.closeScope("run", "scope");
        assertStatus(410, replacement::check);
    }

    @Test
    void schedulesConnectionRenewalBeforeShortWorkspaceIdleDeadline() {
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var process = mock(BrowserFlowProcess.class);
        when(gateway.openFlow(any(), anyLong())).thenReturn(process);
        when(process.available()).thenReturn(true);
        when(process.desktopAvailable("short-session")).thenReturn(true);
        when(process.desktopView(anyString())).thenReturn(new BrowserWorkspaceReply.Desktop("neko", "/proxy", "short-session", 1280, 720));
        when(process.workspace(any())).thenReturn(new BrowserWorkspaceReply(null, List.of(), null, System.currentTimeMillis() + 1000));
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        flows.execute("run", "scope", "reference", "open", JsonParser.parseString("{\"url\":\"http://127.0.0.1/\"}").getAsJsonObject(),
                null, System.currentTimeMillis() + 90_000, 1000, () -> false);
        flows.workspace("run", "scope", "alice", "tab-1", new BrowserWorkspaceCommand("take", "take", null));
        long delay = flows.desktop("run", "scope", "alice", "tab-1").keepaliveDelayMillis();
        org.junit.jupiter.api.Assertions.assertTrue(delay >= 100 && delay <= 334);
        flows.close("run");
    }

    @Test
    void rejectsExpiredDesktopEvenWhenTheProcessIsAliveAndDoesNotTransferItsOwner() {
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var process = mock(BrowserFlowProcess.class);
        when(gateway.openFlow(any(), anyLong())).thenReturn(process);
        when(process.available()).thenReturn(true);
        when(process.desktopAvailable("expired-session")).thenReturn(true);
        when(process.desktopView(anyString())).thenReturn(new BrowserWorkspaceReply.Desktop("neko", "/proxy", "expired-session", 1280, 720));
        when(process.workspace(any())).thenReturn(new BrowserWorkspaceReply(null, List.of(), null, System.currentTimeMillis() - 1));
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        flows.execute("run", "scope", "reference", "open", JsonParser.parseString("{\"url\":\"http://127.0.0.1/\"}").getAsJsonObject(),
                null, System.currentTimeMillis() + 90_000, 1000, () -> false);
        flows.workspace("run", "scope", "alice", "tab-1", new BrowserWorkspaceCommand("take", "take", null));
        assertStatus(410, () -> flows.desktop("run", "scope", "alice", "tab-1"));
        assertStatus(409, () -> flows.workspace("run", "scope", "bob", "tab-2", new BrowserWorkspaceCommand("foreign", "take", null)));
        verify(process, times(1)).workspace(any());
        when(process.available()).thenReturn(false);
        assertStatus(410, () -> flows.desktop("run", "scope", "alice", "tab-1"));
        flows.close("run");
    }

    private static void assertStatus(int expected, Runnable action) {
        assertEquals(expected, assertThrows(InspectionBrowserFlows.WorkspaceException.class, action::run).status());
    }
}
