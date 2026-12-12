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

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.google.gson.JsonObject;
import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainBootstrap;
import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply;
import org.apache.hertzbeat.collector.runtime.browser.BrowserFlowProcess;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserVisualResult;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.inspection.BrowserInspectionCredentialResolver;
import org.apache.hertzbeat.manager.inspection.BrowserInspectionSessions;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainOwnedScopes;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy;
import org.apache.hertzbeat.manager.inspection.domain.BrowserTargetScopeService;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class InspectionBrowserWorkspaceControllerTest {
    private static final String BASE = "/api/inspection-workflows/runs/run/browser-workspaces";

    @Test
    void onlyInteractiveOwnerCanTakeAndResumeWithoutRecordingThroughRunCommands() throws Exception {
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var domains = mock(BrowserDomainOwnedScopes.class);
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        flows.setOwnedDomains(domains);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionBrowserWorkspaceController(flows)).build();
        var owner = new Owner("alice", "workspace-a");
        var process = mock(BrowserFlowProcess.class);
        long deadline = System.currentTimeMillis() + 60_000;
        String context = UUID.randomUUID().toString();
        String url = "http://example.test/";
        var admission = new BrowserTargetScopeService.Admission(owner, "flow", "target", "collector", "EXPLICIT_USER_START", "INTERACTIVE", false, null);
        var session = new BrowserDomainPolicy.Session("run", "root", context, "collector", deadline);
        var bootstrap = new BrowserDomainBootstrap(new BrowserDomainReply.Binding(context, context, deadline), 1, context,
                List.of("http://example.test:80"), new BrowserDomainReply.Epoch(context, "0", "0"));
        when(domains.prepare(admission, "run", "root", url, deadline))
                .thenReturn(new BrowserDomainOwnedScopes.Prepared(owner, session, "http://example.test:80", null, bootstrap));
        when(gateway.openFlow(url, deadline, bootstrap)).thenReturn(process);
        when(process.available()).thenReturn(true);
        var opened = mock(BrowserVisualResult.class);
        when(opened.passed()).thenReturn(true);
        when(process.execute(any(), isNull(), isNull(), isNull(), anyLong(), any())).thenReturn(opened);
        when(process.workspace(any())).thenAnswer(call -> {
            BrowserWorkspaceCommand command = call.getArgument(0);
            var authentication = "resume".equals(command.action()) ? new BrowserWorkspaceReply.Authentication("resumed", List.of(), false) : null;
            return new BrowserWorkspaceReply(null, List.of(), null, deadline, authentication);
        });
        var parameters = new JsonObject();
        parameters.addProperty("url", url);
        flows.executeManaged("run", "root", "ref", "open", parameters, null, deadline, 1000, () -> false, admission);
        try (var auth = mockStatic(SurenessContextHolder.class); var workspace = mockStatic(AuthTokenRequestContext.class)) {
            var subject = mock(SubjectSum.class);
            auth.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(subject.getPrincipal()).thenReturn("bob");
            workspace.when(AuthTokenRequestContext::currentAuthenticatedWorkspaceId).thenReturn("workspace-a");
            mvc.perform(get(BASE)).andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
            mvc.perform(command("tab", "take")).andExpect(status().isForbidden());
            when(subject.getPrincipal()).thenReturn("alice");
            workspace.when(AuthTokenRequestContext::currentAuthenticatedWorkspaceId).thenReturn("workspace-b");
            mvc.perform(get(BASE)).andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
            mvc.perform(command("tab", "take")).andExpect(status().isForbidden());
            workspace.when(AuthTokenRequestContext::currentAuthenticatedWorkspaceId).thenReturn("workspace-a");
            when(process.headlessReplay()).thenReturn(true);
            mvc.perform(get(BASE)).andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
            mvc.perform(command("tab", "take")).andExpect(status().isConflict());
            when(process.headlessReplay()).thenReturn(false);
            mvc.perform(get(BASE)).andExpect(status().isOk()).andExpect(jsonPath("$.data[0]").value("root"));
            mvc.perform(command("tab", "take")).andExpect(status().isOk());
            mvc.perform(command("other-tab", "frame")).andExpect(status().isConflict());
            mvc.perform(command("tab", "record")).andExpect(status().isForbidden());
            mvc.perform(command("tab", "stop")).andExpect(status().isForbidden());
            mvc.perform(command("tab", "frame")).andExpect(status().isOk());
            mvc.perform(command("tab", "resume")).andExpect(status().isOk());
            mvc.perform(command("tab", "frame")).andExpect(status().isConflict());
            doThrow(new InspectionBrowserFlows.WorkspaceException(403, "BROWSER_DOMAIN_FORBIDDEN")).when(domains).requireOwner(owner);
            mvc.perform(get(BASE)).andExpect(status().isForbidden());
            mvc.perform(command("tab", "take")).andExpect(status().isForbidden());
            verify(process, times(3)).workspace(any());
        } finally {
            flows.close("run");
        }
    }

    private static MockHttpServletRequestBuilder command(String client, String action) {
        return post(BASE + "/root/commands").contentType(MediaType.APPLICATION_JSON)
                .content("{\"id\":\"" + UUID.randomUUID() + "\",\"clientId\":\"" + client + "\",\"action\":\"" + action + "\"}");
    }

    @Test
    void requiresAdminAndPrincipalBeforeRoutingAndRejectsInputCommands() throws Exception {
        var flows = mock(InspectionBrowserFlows.class);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionBrowserWorkspaceController(flows)).build();
        try (var auth = mockStatic(SurenessContextHolder.class)) {
            mvc.perform(get(BASE)).andExpect(status().isForbidden());
            var subject = mock(SubjectSum.class);
            auth.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("guest"));
            mvc.perform(command("client", "take")).andExpect(status().isForbidden());
            when(subject.getRoles()).thenReturn(List.of("admin"));
            mvc.perform(get(BASE)).andExpect(status().isForbidden());
            when(subject.getPrincipal()).thenReturn("operator");
            mvc.perform(post(BASE + "/root/commands").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"id\":\"one\",\"clientId\":\"client\",\"action\":\"text\",\"target\":\"secret\"}"))
                    .andExpect(status().isBadRequest());
            verifyNoInteractions(flows);
            var owner = new Owner("operator", AuthTokenRequestContext.currentAuthenticatedWorkspaceId());
            when(flows.runWorkspace(eq("run"), eq("root"), eq(owner), eq("client"), any()))
                    .thenReturn(new BrowserWorkspaceReply(null, List.of()));
            mvc.perform(command("client", "take")).andExpect(status().isOk());
        }
    }
}
