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

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import org.apache.hertzbeat.manager.inspection.InspectionDeletionService;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class InspectionDeletionControllerTest {
    @Test void allMaintenanceEndpointsRequireAdministratorBeforeServiceAccess() throws Exception {
        var service = mock(InspectionDeletionService.class);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionDeletionController(service))
                .setControllerAdvice(new InspectionWorkflowControllerAdvice()).build();
        try (var context = mockStatic(SurenessContextHolder.class)) {
            var subject = mock(SubjectSum.class);
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("user"));
            for (String path : List.of("/flow/deletion-preview", "/flow/versions", "/flow/history", "/deletions")) {
                mvc.perform(get("/api/inspection-workflows" + path)).andExpect(status().isForbidden());
            }
            for (String path : List.of("/flow/delete", "/runs/delete", "/versions/ref/retire", "/deletions/id/retry")) {
                mvc.perform(post("/api/inspection-workflows" + path).contentType(MediaType.APPLICATION_JSON).content("{\"stopSchedule\":false}"))
                        .andExpect(status().isForbidden());
            }
            verifyNoInteractions(service);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(service.pending()).thenThrow(new InspectionWorkflowStore.WorkflowException("INSPECTION_DELETE_STORAGE_UNAVAILABLE"));
            mvc.perform(get("/api/inspection-workflows/deletions")).andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.msg").value("INSPECTION_DELETE_STORAGE_UNAVAILABLE"));
            mvc.perform(post("/api/inspection-workflows/flow/delete").contentType(MediaType.APPLICATION_JSON).content("{}"))
                    .andExpect(status().isBadRequest());
        }
    }
}
