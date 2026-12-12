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
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.google.gson.JsonParser;
import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainBootstrap;
import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply;
import org.apache.hertzbeat.collector.runtime.browser.BrowserFlowProcess;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserVisualResult;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainOwnedScopes;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy;
import org.apache.hertzbeat.manager.inspection.domain.BrowserTargetScopeService;
import org.junit.jupiter.api.Test;

class InspectionBrowserWorkspaceTest {
    @Test
    void managedHeadlessReplayAcknowledgesItsSiteWithoutOpeningAnOperatorDomainChannel() {
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var process = mock(BrowserFlowProcess.class);
        var domains = mock(BrowserDomainOwnedScopes.class);
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        flows.setOwnedDomains(domains);
        var owner = new InspectionRecordingStore.Owner("alice", "workspace");
        var admission = new BrowserTargetScopeService.Admission(owner, "flow", "target", "collector", "EXPLICIT_USER_START", "UNATTENDED", false, null);
        long deadline = System.currentTimeMillis() + 10_000;
        String context = UUID.randomUUID().toString();
        var session = new BrowserDomainPolicy.Session("run", "root", context, "collector", deadline);
        var bootstrap = new BrowserDomainBootstrap(new BrowserDomainReply.Binding(context, context, deadline), 1, context,
                List.of("http://example.test:80"), new BrowserDomainReply.Epoch(context, "0", "0"));
        var task = JsonParser.parseString("{\"url\":\"http://example.test/\"}").getAsJsonObject();
        when(domains.prepare(admission, "run", "root", "http://example.test/", deadline))
                .thenReturn(new BrowserDomainOwnedScopes.Prepared(owner, session, "http://example.test:80", null, bootstrap));
        when(gateway.openFlow("http://example.test/", deadline, bootstrap)).thenReturn(process);
        when(process.available()).thenReturn(true);
        when(process.headlessReplay()).thenReturn(true);
        var result = mock(BrowserVisualResult.class);
        when(result.passed()).thenReturn(true);
        when(process.execute(any(), isNull(), isNull(), isNull(), anyLong(), any())).thenReturn(result);

        flows.executeManaged("run", "root", "ref", "open", task, null, deadline, 1000, () -> false, admission);
        verify(domains).acknowledge(any());
        var denied = assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> flows.runDomain("run", "root", owner));
        assertEquals("WORKSPACE_TRANSPORT_MISMATCH", denied.getMessage());
        when(process.headlessReplay()).thenReturn(false);
        var take = new BrowserWorkspaceCommand("take", "take", null);
        assertEquals(List.of(), flows.workspaces("run", owner));
        assertEquals(List.of(), flows.workspaces("run"));
        assertEquals(403, assertThrows(InspectionBrowserFlows.WorkspaceException.class,
                () -> flows.runWorkspace("run", "root", owner, "tab", take)).status());
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> flows.workspaceOwned("run", "root", owner, "tab", take));
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> flows.runDomain("run", "root", owner));
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> flows.prepareDocumentClaim("run", "root", "alice", null, "writer", false));
        verify(process, never()).workspace(any());
        verify(process, never()).domainPending(any());
        verify(process, never()).close();
        flows.close("run");
    }

    @Test
    void directRecordingRequiresItsDocumentWriterEvenForTheSameOwner() {
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var process = mock(BrowserFlowProcess.class);
        var domains = mock(BrowserDomainOwnedScopes.class);
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        flows.setOwnedDomains(domains);
        var owner = new InspectionRecordingStore.Owner("alice", "workspace");
        long deadline = System.currentTimeMillis() + 60_000;
        String context = UUID.randomUUID().toString();
        String scope = "direct-recording";
        String url = "http://example.test/";
        var session = new BrowserDomainPolicy.Session("run", scope, context, "collector", deadline);
        var bootstrap = new BrowserDomainBootstrap(new BrowserDomainReply.Binding(context, context, deadline), 1, context,
                List.of("http://example.test:80"), new BrowserDomainReply.Epoch(context, "0", "0"));
        when(domains.prepare(owner, "run", scope, url, deadline, "recording:id"))
                .thenReturn(new BrowserDomainOwnedScopes.Prepared(owner, session, "http://example.test:80", null, bootstrap));
        when(gateway.openRecording(url, deadline, bootstrap)).thenReturn(process);
        when(process.available()).thenReturn(true);
        var opened = mock(BrowserVisualResult.class);
        when(opened.passed()).thenReturn(true);
        when(process.execute(any(), isNull(), isNull(), isNull(), anyLong(), any())).thenReturn(opened);
        when(process.workspace(any())).thenReturn(new BrowserWorkspaceReply(null, List.of()));
        var task = JsonParser.parseString("{\"url\":\"http://example.test/\"}").getAsJsonObject();
        flows.executeOwned(owner, "run", scope, "recording:id", task, deadline, deadline, () -> false);
        var take = new BrowserWorkspaceCommand("take", "take", null);
        assertEquals(List.of(), flows.workspaces("run", owner));
        assertEquals(List.of(scope), flows.workspaces("run"));
        assertEquals(403, assertThrows(InspectionBrowserFlows.WorkspaceException.class,
                () -> flows.runWorkspace("run", scope, owner, "tab", take)).status());
        verify(process, never()).workspace(any());
        flows.workspaceOwned("run", scope, owner, "writer", take);
        var record = new BrowserWorkspaceCommand("record", "record", null);
        flows.workspaceOwned("run", scope, owner, "writer", record);
        verify(process).workspace(record);
        flows.close("run");
    }

    @Test
    void headlessReplayStaysAliveWithoutAdvertisingOperatorControls() {
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var process = mock(BrowserFlowProcess.class);
        when(gateway.openFlow(any(), org.mockito.ArgumentMatchers.anyLong())).thenReturn(process);
        when(process.available()).thenReturn(true);
        when(process.headlessReplay()).thenReturn(true);
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        var task = JsonParser.parseString("{\"url\":\"http://example.test/\"}").getAsJsonObject();
        flows.execute("run", "scope", "ref", "open", task, null, System.currentTimeMillis() + 10000, 1000, () -> false);

        assertEquals(List.of(), flows.workspaces("run"));
        var command = new BrowserWorkspaceCommand("take-1", "take", null);
        var unavailable = assertThrows(InspectionBrowserFlows.WorkspaceException.class,
                () -> flows.workspace("run", "scope", "alice", "tab-1", command));
        assertEquals("WORKSPACE_TRANSPORT_MISMATCH", unavailable.getMessage());
        flows.reapUnavailable();
        verify(process, never()).workspace(any());
        verify(process, never()).close();
        flows.close("run");
    }

    @Test
    void rejectsForeignAuthenticationCommandsBeforeSendingAnythingToTheBrowser() {
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var process = mock(BrowserFlowProcess.class);
        when(gateway.openFlow(any(), org.mockito.ArgumentMatchers.anyLong())).thenReturn(process);
        when(process.available()).thenReturn(true);
        when(process.workspace(any())).thenReturn(new BrowserWorkspaceReply(null, List.of()));
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        var task = JsonParser.parseString("{\"url\":\"http://127.0.0.1/\"}").getAsJsonObject();
        flows.execute("run", "scope", "ref", "open", task, null, System.currentTimeMillis() + 10000, 1000, () -> false);
        flows.workspace("run", "scope", "alice", "tab-1", new BrowserWorkspaceCommand("take", "take", null));
        org.mockito.Mockito.clearInvocations(process);
        for (String actor : List.of("alice", "bob")) {
            String client = "alice".equals(actor) ? "tab-2" : "tab-1";
            for (var command : List.of(
                    new BrowserWorkspaceCommand("input", "authInput", "11111111-1111-4111-8111-111111111111", null, "disposable-value"),
                    new BrowserWorkspaceCommand("submit", "authSubmit", null))) {
                var failure = assertThrows(InspectionBrowserFlows.WorkspaceException.class,
                        () -> flows.workspace("run", "scope", actor, client, command));
                assertEquals(409, failure.status());
                assertEquals("WORKSPACE_OWNER_CONFLICT", failure.getMessage());
            }
        }
        verify(process, never()).workspace(any());
        flows.close("run");
    }

    @Test
    void bindsExistingScopeToPrincipalAndClientAndRejectsForeignOrClosedScopes() {
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var process = mock(BrowserFlowProcess.class);
        when(gateway.openFlow(any(), org.mockito.ArgumentMatchers.anyLong())).thenReturn(process);
        when(process.available()).thenReturn(true);
        when(process.workspace(any())).thenReturn(new BrowserWorkspaceReply(null, List.of()));
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        var task = JsonParser.parseString("{\"url\":\"http://127.0.0.1/\"}").getAsJsonObject();
        flows.execute("run", "scope", "ref", "open", task, null, System.currentTimeMillis() + 10000, 1000, () -> false);
        assertEquals(List.of("scope"), flows.workspaces("run"));
        var take = new BrowserWorkspaceCommand("take-1", "take", null);
        flows.workspace("run", "scope", "alice", "tab-1", take);
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> flows.workspace("run", "scope", "bob", "tab-1", take));
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> flows.workspace("run", "scope", "alice", "tab-2", take));
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> flows.workspace("other", "scope", "alice", "tab-1", take));
        verify(process, times(1)).workspace(any());
        flows.workspace("run", "scope", "alice", "tab-1", new BrowserWorkspaceCommand("release-1", "release", null));
        flows.workspace("run", "scope", "bob", "tab-2", new BrowserWorkspaceCommand("take-2", "take", null));
        when(process.cleaned()).thenReturn(true);
        flows.closeScope("run", "scope");
        assertEquals(List.of(), flows.workspaces("run"));
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> flows.workspace("run", "scope", "bob", "tab-2", take));
    }
}
