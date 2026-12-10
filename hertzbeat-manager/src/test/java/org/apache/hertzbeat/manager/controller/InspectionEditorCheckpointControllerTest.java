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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import org.apache.hertzbeat.manager.inspection.InspectionEditorCheckpointStore;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class InspectionEditorCheckpointControllerTest {
    private static final String KEY = "12345678-1234-4234-8234-123456789012";

    @ParameterizedTest
    @ValueSource(strings = {"INVALID_EDITOR_CHECKPOINT_CREATE_REQUEST_ID", "EDITOR_CHECKPOINT_CREATE_REQUEST_CONFLICT", "EDITOR_CHECKPOINT_CREATE_RETIRED"})
    void createErrorsUseStableHttpCodesAndTheAuthenticatedOwner(String code) throws Exception {
        var store = mock(InspectionEditorCheckpointStore.class);
        when(store.save(eq("alice"), any())).thenThrow(new InspectionWorkflowStore.WorkflowException(code));
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionEditorCheckpointController(store))
                .setControllerAdvice(new InspectionWorkflowControllerAdvice()).build();
        try (var context = mockStatic(SurenessContextHolder.class)) {
            mvc.perform(post("/api/inspection-editor-checkpoints").contentType(MediaType.APPLICATION_JSON).content(body()))
                    .andExpect(status().isForbidden());
            verifyNoInteractions(store);
            var subject = mock(SubjectSum.class);
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(subject.getPrincipal()).thenReturn("alice");
            int expected = code.endsWith("RETIRED") ? 410 : code.endsWith("CONFLICT") ? 409 : 400;
            mvc.perform(post("/api/inspection-editor-checkpoints").contentType(MediaType.APPLICATION_JSON).content(body()))
                    .andExpect(status().is(expected)).andExpect(jsonPath("$.msg").value(code));
            verify(store).save(eq("alice"), argThat(write -> KEY.equals(write.createRequestId())));
        }
    }

    @Test
    void responseStillContainsOnlyTheCheckpoint() throws Exception {
        var store = mock(InspectionEditorCheckpointStore.class);
        when(store.save(eq("alice"), any())).thenReturn(new InspectionEditorCheckpointStore.Checkpoint(KEY, 1, KEY, null, 0, "{}", 1));
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionEditorCheckpointController(store))
                .setControllerAdvice(new InspectionWorkflowControllerAdvice()).build();
        try (var context = mockStatic(SurenessContextHolder.class)) {
            var subject = mock(SubjectSum.class);
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(subject.getPrincipal()).thenReturn("alice");
            String response = mvc.perform(post("/api/inspection-editor-checkpoints").contentType(MediaType.APPLICATION_JSON).content(body()))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.createRequestId").doesNotExist())
                    .andExpect(jsonPath("$.data.ownerId").doesNotExist()).andReturn().getResponse().getContentAsString();
            assertEquals(7, new ObjectMapper().readTree(response).get("data").size());
        }
    }

    private static String body() throws Exception {
        return new ObjectMapper().writeValueAsString(new InspectionEditorCheckpointStore.Write(null, 0, null, KEY, null, 0, "{}", KEY));
    }
}
