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
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.head;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.net.http.HttpClient;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.apache.hertzbeat.manager.credential.BrowserSessionOperators;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class InspectionBrowserDesktopControllerTest {
    private static final String BASE = "/api/inspection-workflows/runs/run/browser-workspaces/scope/desktop/tab-1";

    @Test
    void requiresAdminAndPrincipalAndOnlyForwardsTheExactReadPathsWithoutBrowserSuppliedQueries() throws Exception {
        var flows = mock(InspectionBrowserFlows.class);
        var operators = mock(BrowserSessionOperators.class);
        var authority = mock(BrowserDomainHttpAccess.class);
        var routes = new BrowserDesktopRoutes(flows, operators, authority);
        var client = mock(HttpClient.class);
        var access = mock(InspectionBrowserFlows.DesktopAccess.class);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionBrowserDesktopController(routes, client)).build();
        try (var auth = mockStatic(SurenessContextHolder.class)) {
            mvc.perform(get(BASE + "/api/whoami")).andExpect(status().isForbidden());
            var subject = mock(SubjectSum.class);
            auth.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("guest"));
            mvc.perform(get(BASE + "/api/whoami")).andExpect(status().isForbidden());
            when(subject.getRoles()).thenReturn(List.of("admin"));
            mvc.perform(get(BASE + "/api/whoami")).andExpect(status().isForbidden());
            when(subject.getPrincipal()).thenReturn("alice");
            mvc.perform(get(BASE + "/api/whoami?token=browser-supplied")).andExpect(status().isBadRequest());
            for (String forbidden : List.of("/api/login", "/api/logout", "/api/room/settings", "/api/room/control/take", "/api/sessions")) {
                mvc.perform(get(BASE + forbidden)).andExpect(status().isNotFound());
            }
            mvc.perform(post(BASE + "/api/whoami")).andExpect(status().isMethodNotAllowed());
            mvc.perform(head(BASE + "/api/whoami")).andExpect(status().isMethodNotAllowed());
            verifyNoInteractions(flows, client, access);
            org.mockito.Mockito.doReturn(access).when(flows).desktop("run", "scope", "alice", "tab-1");
            when(access.payloadSafe(any())).thenReturn(true);
            byte[] payload = "{\"id\":\"desktop-session\",\"profile\":{\"is_admin\":false}}".getBytes(StandardCharsets.UTF_8);
            for (String path : List.of("/api/whoami", "/api/room/keyboard/map", "/api/room/keyboard/modifiers", "/api/room/screen", "/api/room/clipboard")) {
                var reply = mock(HttpResponse.class);
                when(reply.statusCode()).thenReturn(200);
                when(reply.body()).thenReturn(payload);
                when(access.read(path, client)).thenReturn(reply);
                mvc.perform(get(BASE + path)).andExpect(status().isOk()).andExpect(content().bytes(payload))
                        .andExpect(header().string("Cache-Control", "no-store")).andExpect(header().doesNotExist("Set-Cookie"))
                        .andExpect(header().doesNotExist("Location"));
                verify(access).read(path, client);
            }
            var owner = new Owner("alice", "default");
            when(authority.owner()).thenReturn(owner);
            when(operators.desktop(owner, "renewal", "tab-1")).thenReturn(access);
            mvc.perform(get("/api/browser-sessions/operators/renewal/desktop/tab-1/api/whoami"))
                    .andExpect(status().isOk()).andExpect(content().bytes(payload)).andExpect(header().string("Cache-Control", "no-store"));
            verify(operators).desktop(owner, "renewal", "tab-1");
        }
    }

    @Test
    void concealsUpstreamErrorsRedirectsAndAnyPayloadContainingPrivateMaterial() throws Exception {
        var flows = mock(InspectionBrowserFlows.class);
        var routes = new BrowserDesktopRoutes(flows, mock(BrowserSessionOperators.class), mock(BrowserDomainHttpAccess.class));
        var client = mock(HttpClient.class);
        var access = mock(InspectionBrowserFlows.DesktopAccess.class);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionBrowserDesktopController(routes, client)).build();
        try (var auth = mockStatic(SurenessContextHolder.class)) {
            var subject = mock(SubjectSum.class);
            auth.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(subject.getPrincipal()).thenReturn("alice");
            when(flows.desktop("run", "scope", "alice", "tab-1")).thenThrow(new InspectionBrowserFlows.WorkspaceException(409, "WORKSPACE_OWNER_CONFLICT"));
            mvc.perform(get(BASE + "/api/whoami")).andExpect(status().isConflict());
            verifyNoInteractions(client, access);
            org.mockito.Mockito.doReturn(access).when(flows).desktop("run", "scope", "alice", "tab-1");
            when(access.read("/api/whoami", client)).thenThrow(new IllegalStateException("Bearer synthetic-private-token http://127.0.0.1:32123"));
            var failure = mvc.perform(get(BASE + "/api/whoami")).andExpect(status().isBadGateway()).andReturn().getResponse().getContentAsString();
            org.junit.jupiter.api.Assertions.assertFalse(failure.contains("synthetic-private-token"));
            org.junit.jupiter.api.Assertions.assertFalse(failure.contains("127.0.0.1"));
            var reply = mock(HttpResponse.class);
            org.mockito.Mockito.doReturn(reply).when(access).read("/api/whoami", client);
            when(reply.statusCode()).thenReturn(302);
            mvc.perform(get(BASE + "/api/whoami")).andExpect(status().isBadGateway()).andExpect(header().doesNotExist("Location"));
            when(reply.statusCode()).thenReturn(200);
            when(reply.body()).thenReturn("synthetic-private-token".getBytes(StandardCharsets.UTF_8));
            when(access.payloadSafe(any())).thenReturn(false);
            mvc.perform(get(BASE + "/api/whoami")).andExpect(status().isBadGateway())
                    .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("synthetic-private-token"))));
        }
    }
}
