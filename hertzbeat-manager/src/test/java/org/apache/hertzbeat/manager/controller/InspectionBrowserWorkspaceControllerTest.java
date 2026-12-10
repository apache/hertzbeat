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
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class InspectionBrowserWorkspaceControllerTest {
    @Test
    void requiresAdminAndPrincipalBeforeRoutingAndRejectsInputCommands() throws Exception {
        var flows = mock(InspectionBrowserFlows.class);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionBrowserWorkspaceController(flows)).build();
        String path = "/api/inspection-workflows/runs/run/browser-workspaces";
        try (var auth = mockStatic(SurenessContextHolder.class)) {
            mvc.perform(get(path)).andExpect(status().isForbidden());
            var subject = mock(SubjectSum.class);
            auth.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("guest"));
            mvc.perform(post(path + "/scope/commands").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"id\":\"one\",\"clientId\":\"client\",\"action\":\"take\"}")).andExpect(status().isForbidden());
            when(subject.getRoles()).thenReturn(List.of("admin"));
            mvc.perform(get(path)).andExpect(status().isForbidden());
            when(subject.getPrincipal()).thenReturn("operator");
            mvc.perform(post(path + "/scope/commands").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"id\":\"one\",\"clientId\":\"client\",\"action\":\"text\",\"target\":\"secret\"}"))
                    .andExpect(status().isBadRequest());
            verifyNoInteractions(flows);
            when(flows.workspace(eq("run"), eq("scope"), eq("operator"), eq("client"), any()))
                    .thenReturn(new BrowserWorkspaceReply(null, List.of()));
            mvc.perform(post(path + "/scope/commands").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"id\":\"one\",\"clientId\":\"client\",\"action\":\"take\"}"))
                    .andExpect(status().isOk());
        }
    }
}
