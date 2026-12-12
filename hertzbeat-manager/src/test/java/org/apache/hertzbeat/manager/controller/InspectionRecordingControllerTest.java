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

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingRuntime;
import org.apache.hertzbeat.manager.inspection.InspectionDirectRecording;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class InspectionRecordingControllerTest {
    private static final String ID = "11111111-1111-4111-8111-111111111111";

    @AfterEach
    void clear() {
        SurenessContextHolder.clear();
        AuthTokenRequestContext.clear();
    }

    @Test
    void pageEndpointRequiresAdminAndReturnsNoStore() throws Exception {
        var runtime = mock(InspectionRecordingRuntime.class);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionRecordingController(
                mock(InspectionRecordingStore.class), runtime, mock(InspectionDirectRecording.class))).build();
        var response = mvc.perform(MockMvcRequestBuilders.post("/api/inspection-workflows/recordings/" + ID + "/page")
                .contentType("application/json").content("{\"clientId\":\"" + ID + "\",\"scope\":\"direct-recording\",\"id\":\"poll\",\"action\":\"view\"}"))
                .andReturn().getResponse();
        assertEquals(403, response.getStatus());
        assertEquals("no-store", response.getHeader("Cache-Control"));
        org.mockito.Mockito.verifyNoInteractions(runtime);
    }

    @Test
    void checksPageAccessBeforeDecodingAndKeepsMalformedInputOutOfExceptions() throws Exception {
        var runtime = mock(InspectionRecordingRuntime.class);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionRecordingController(
                mock(InspectionRecordingStore.class), runtime, mock(InspectionDirectRecording.class))).build();
        String path = "/api/inspection-workflows/recordings/" + ID + "/page";
        String marker = "sampleMalformedPageValue";
        String body = "{\"id\":" + marker + "}";
        var denied = mvc.perform(MockMvcRequestBuilders.post(path).contentType("application/json").content(body)).andReturn();
        var subject = mock(SubjectSum.class);
        when(subject.getPrincipal()).thenReturn("alice");
        when(subject.getRoles()).thenReturn(List.of("admin"));
        SurenessContextHolder.bindSubject(subject);
        var malformed = mvc.perform(MockMvcRequestBuilders.post(path).contentType("application/json").content(body)).andReturn();
        assertEquals(400, malformed.getResponse().getStatus());
        assertEquals("no-store", malformed.getResponse().getHeader("Cache-Control"));
        assertFalse(malformed.getResponse().getContentAsString().contains(marker));
        var failure = malformed.getResolvedException();
        assertNotNull(failure);
        assertAll(() -> assertEquals(403, denied.getResponse().getStatus()),
                () -> assertFalse(failure.toString().contains(marker)), () -> assertNull(failure.getCause()));
        org.mockito.Mockito.verifyNoInteractions(runtime);
    }

    @Test
    void boundsThePageBodyAndRejectsAmbiguousCommandFields() throws Exception {
        var runtime = mock(InspectionRecordingRuntime.class);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionRecordingController(
                mock(InspectionRecordingStore.class), runtime, mock(InspectionDirectRecording.class))).build();
        var subject = mock(SubjectSum.class);
        when(subject.getPrincipal()).thenReturn("alice");
        when(subject.getRoles()).thenReturn(List.of("admin"));
        SurenessContextHolder.bindSubject(subject);
        String path = "/api/inspection-workflows/recordings/" + ID + "/page";
        String view = "{\"clientId\":\"" + ID + "\",\"scope\":\"direct-recording\",\"action\":\"view\",\"id\":\"poll\"}";
        var invalid = List.of(view.replace("\"poll\"", "17"), view.replace("\"poll\"", "\"first\",\"id\":\"poll\""),
                view.replace("\"poll\"", "\"poll\",\"unexpected\":true"), view + " {}", "null");
        var oversized = mvc.perform(MockMvcRequestBuilders.post(path).contentType("application/json").content(" ".repeat(8192) + view)).andReturn();
        assertEquals(413, oversized.getResponse().getStatus());
        for (String body : invalid) {
            assertEquals(400, mvc.perform(MockMvcRequestBuilders.post(path).contentType("application/json").content(body))
                    .andReturn().getResponse().getStatus());
        }
        org.mockito.Mockito.verifyNoInteractions(runtime);
    }

    @Test
    void deniesAnonymousAndMalformedRequestsWithoutEchoingInput() throws Exception {
        var store = mock(InspectionRecordingStore.class);
        var runtime = mock(InspectionRecordingRuntime.class);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionRecordingController(store, runtime, mock(InspectionDirectRecording.class))).build();
        var denied = mvc.perform(MockMvcRequestBuilders.get("/api/inspection-workflows/recordings/" + ID)).andReturn().getResponse();
        assertEquals(403, denied.getStatus());
        assertEquals("no-store", denied.getHeader("Cache-Control"));
        verify(store, never()).get(any(), any());
        var malformed = mvc.perform(MockMvcRequestBuilders.post("/api/inspection-workflows/recordings/" + ID + "/commands")
                .contentType("application/json").content("{\"value\":\"disposable-human-password\",")).andReturn().getResponse();
        assertEquals(400, malformed.getStatus());
        assertFalse(malformed.getContentAsString().contains("disposable-human-password"));
        verify(runtime, never()).command(any(), any(), any(), any(), any());
    }

    @Test
    void derivesIdentityFromTheAuthenticatedRequestAndKeepsAuthenticationOutOfReplies() throws Exception {
        var store = mock(InspectionRecordingStore.class);
        var runtime = mock(InspectionRecordingRuntime.class);
        var subject = mock(SubjectSum.class);
        when(subject.getPrincipal()).thenReturn("alice");
        when(subject.getRoles()).thenReturn(List.of("admin"));
        SurenessContextHolder.bindSubject(subject);
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("workspace-a");
        when(runtime.command(any(), any(), any(), any(), any())).thenReturn(new InspectionRecordingRuntime.Result(
                new BrowserWorkspaceReply(null, List.of()), null));
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionRecordingController(store, runtime, mock(InspectionDirectRecording.class))).build();
        var response = mvc.perform(MockMvcRequestBuilders.post("/api/inspection-workflows/recordings/" + ID + "/commands")
                .contentType("application/json").content("{\"clientId\":\"22222222-2222-4222-8222-222222222222\",\"scope\":\"root\","
                        + "\"id\":\"auth-input\",\"action\":\"authInput\",\"target\":\"33333333-3333-4333-8333-333333333333\","
                        + "\"value\":\"disposable-human-password\"}")).andReturn().getResponse();
        assertEquals(200, response.getStatus());
        assertEquals("no-store", response.getHeader("Cache-Control"));
        assertFalse(response.getContentAsString().contains("disposable-human-password"));
        var owner = ArgumentCaptor.forClass(InspectionRecordingStore.Owner.class);
        var command = ArgumentCaptor.forClass(BrowserWorkspaceCommand.class);
        verify(runtime).command(owner.capture(), eq(ID), any(), eq("root"), command.capture());
        assertEquals(new InspectionRecordingStore.Owner("alice", "workspace-a"), owner.getValue());
        assertFalse(command.getValue().toString().contains("disposable-human-password"));
    }

    @Test
    void passesOriginCaptureCommandsOnlyWithAuthenticatedOwnerAndValidDocumentBinding() throws Exception {
        var runtime = mock(InspectionRecordingRuntime.class);
        var subject = mock(SubjectSum.class);
        when(subject.getPrincipal()).thenReturn("alice");
        when(subject.getRoles()).thenReturn(List.of("admin"));
        SurenessContextHolder.bindSubject(subject);
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("workspace-a");
        when(runtime.command(any(), any(), any(), any(), any())).thenReturn(new InspectionRecordingRuntime.Result(
                new BrowserWorkspaceReply(null, List.of()), null));
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionRecordingController(
                mock(InspectionRecordingStore.class), runtime, mock(InspectionDirectRecording.class))).build();
        String body = """
                {"clientId":"client","scope":"root","id":"capture","action":"captureOrigin",
                 "origin":"https://example.org","documentId":"1-2-3-4"}
                """;
        assertEquals(200, mvc.perform(MockMvcRequestBuilders.post("/api/inspection-workflows/recordings/" + ID + "/commands")
                .contentType("application/json").content(body)).andReturn().getResponse().getStatus());
        var command = ArgumentCaptor.forClass(BrowserWorkspaceCommand.class);
        verify(runtime).command(eq(new InspectionRecordingStore.Owner("alice", "workspace-a")), eq(ID), eq("client"), eq("root"), command.capture());
        assertEquals("https://example.org", command.getValue().origin());
        assertEquals("1-2-3-4", command.getValue().documentId());
        assertEquals(400, mvc.perform(MockMvcRequestBuilders.post("/api/inspection-workflows/recordings/" + ID + "/commands")
                .contentType("application/json").content(body.replace("https://example.org", "https://example.org?token=secret")))
                .andReturn().getResponse().getStatus());
    }

    @Test
    void protectsDirectRecordingAdmissionAndDiscoveryBeforeCallingTheExecutor() throws Exception {
        var direct = mock(InspectionDirectRecording.class);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionRecordingController(
                mock(InspectionRecordingStore.class), mock(InspectionRecordingRuntime.class), direct)).build();
        assertEquals(403, mvc.perform(MockMvcRequestBuilders.get("/api/inspection-workflows/recordings/executors"))
                .andReturn().getResponse().getStatus());
        var subject = mock(SubjectSum.class);
        when(subject.getPrincipal()).thenReturn("ordinary-user");
        when(subject.getRoles()).thenReturn(List.of("user"));
        SurenessContextHolder.bindSubject(subject);
        assertEquals(403, mvc.perform(MockMvcRequestBuilders.post("/api/inspection-workflows/recordings/direct")
                .contentType("application/json").content("{}"))
                .andReturn().getResponse().getStatus());
        assertEquals(403, mvc.perform(MockMvcRequestBuilders.post("/api/inspection-workflows/recordings/" + ID + "/restart")
                .contentType("application/json").content("{\"expectedRevision\":7,\"clientId\":\"" + ID + "\",\"requestId\":\"" + ID + "\"}"))
                .andReturn().getResponse().getStatus());
        verify(direct, never()).executors();
        verify(direct, never()).start(any(), any());
        verify(direct, never()).restart(any(), any(), any());
    }

    @Test
    void bindsDirectCreationAndCloseToTheAuthenticatedWorkspace() throws Exception {
        var direct = mock(InspectionDirectRecording.class);
        var subject = mock(SubjectSum.class);
        when(subject.getPrincipal()).thenReturn("alice");
        when(subject.getRoles()).thenReturn(List.of("admin"));
        SurenessContextHolder.bindSubject(subject);
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("workspace-a");
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionRecordingController(
                mock(InspectionRecordingStore.class), mock(InspectionRecordingRuntime.class), direct)).build();
        var started = mvc.perform(MockMvcRequestBuilders.post("/api/inspection-workflows/recordings/direct")
                .contentType("application/json").content("{\"requestId\":\"" + ID + "\"}"))
                .andReturn().getResponse();
        assertEquals(200, started.getStatus());
        assertEquals("no-store", started.getHeader("Cache-Control"));
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        verify(direct).start(eq(owner), any());
        var closed = mvc.perform(MockMvcRequestBuilders.post("/api/inspection-workflows/recordings/" + ID + "/close")
                .contentType("application/json").content("{\"expectedRevision\":7,\"clientId\":\"" + ID + "\"}"))
                .andReturn().getResponse();
        assertEquals(200, closed.getStatus());
        verify(direct).close(owner, ID, ID, 7);
        var restarted = mvc.perform(MockMvcRequestBuilders.post("/api/inspection-workflows/recordings/" + ID + "/restart")
                .contentType("application/json").content("{\"expectedRevision\":7,\"clientId\":\"" + ID + "\",\"requestId\":\"" + ID + "\"}"))
                .andReturn().getResponse();
        assertEquals(200, restarted.getStatus());
        assertEquals("no-store", restarted.getHeader("Cache-Control"));
        verify(direct).restart(owner, ID, new InspectionDirectRecording.Restart(ID, ID, 7));
        assertEquals(200, mvc.perform(MockMvcRequestBuilders.get("/api/inspection-workflows/recordings/" + ID))
                .andReturn().getResponse().getStatus());
        verify(direct).get(owner, ID);
    }
}
