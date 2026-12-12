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
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.apache.hertzbeat.manager.inspection.InspectionActionStore;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class InspectionWorkflowExecutionControllerTest {
    @TempDir Path directory;

    @Test
    void servesOwnedArtifactsThroughAuthenticatedNonStaticPath() throws Exception {
        var store = mock(InspectionWorkflowStore.class);
        var actions = mock(InspectionActionStore.class);
        var factory = new StaticListableBeanFactory();
        var controller = new InspectionWorkflowExecutionController(store, actions,
                factory.getBeanProvider(org.apache.hertzbeat.manager.inspection.InspectionGraphExecutionService.class),
                mock(org.apache.hertzbeat.manager.inspection.InspectionReportService.class));
        var mvc = MockMvcBuilders.standaloneSetup(controller).setControllerAdvice(new InspectionWorkflowControllerAdvice()).build();
        Path image = directory.resolve("report.html");
        Files.write(image, new byte[]{1, 2, 3});
        when(actions.read("run-id", "report.html")).thenReturn(image);
        try (var context = mockStatic(SurenessContextHolder.class)) {
            mvc.perform(get("/api/inspection-workflows/runs/run-id/artifact").param("file", "report.html"))
                    .andExpect(status().isForbidden());
            SubjectSum subject = mock(SubjectSum.class);
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("guest"));
            mvc.perform(get("/api/inspection-workflows/runs/run-id/report")).andExpect(status().isForbidden());
            mvc.perform(get("/api/inspection-workflows/runs/run-id/artifact").param("file", "report.html")).andExpect(status().isForbidden());
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/inspection-workflows/runs/run-id/cancel"))
                    .andExpect(status().isForbidden());
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/inspection-workflows/draft-runs")
                    .contentType(org.springframework.http.MediaType.APPLICATION_JSON).content("{\"expectedDraftVersion\":0,\"timeoutMs\":5000}"))
                    .andExpect(status().isForbidden());
            when(subject.getRoles()).thenReturn(List.of("admin"));
            mvc.perform(get("/api/inspection-workflows/runs/run-id/artifact").param("file", "report.html"))
                    .andExpect(status().isOk()).andExpect(content().bytes(new byte[]{1, 2, 3}))
                    .andExpect(content().contentType("text/html;charset=utf-8"))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header().string(
                            "Content-Security-Policy", org.hamcrest.Matchers.containsString("sandbox; default-src 'none'")));
        }
    }

    @Test
    void readableReportRequiresAdminAndCannotRewriteOriginalArtifact() throws Exception {
        var store = mock(InspectionWorkflowStore.class);
        var actions = mock(InspectionActionStore.class);
        var reports = mock(org.apache.hertzbeat.manager.inspection.InspectionReportService.class);
        var controller = new InspectionWorkflowExecutionController(store, actions,
                new StaticListableBeanFactory().getBeanProvider(org.apache.hertzbeat.manager.inspection.InspectionGraphExecutionService.class), reports);
        var mvc = MockMvcBuilders.standaloneSetup(controller).build();
        when(reports.readable("run-id", java.util.Locale.ENGLISH)).thenReturn("<h1>Recorded result</h1>".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        try (var context = mockStatic(SurenessContextHolder.class)) {
            mvc.perform(get("/api/inspection-workflows/runs/run-id/report")).andExpect(status().isForbidden());
            mvc.perform(get("/api/inspection-workflows/runs/run-id/report-data")).andExpect(status().isForbidden());
            mvc.perform(get("/api/inspection-workflows/runs/run-id/trajectory")).andExpect(status().isForbidden());
            org.mockito.Mockito.verifyNoInteractions(reports);
            SubjectSum subject = mock(SubjectSum.class);
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            mvc.perform(get("/api/inspection-workflows/runs/run-id/report").param("locale", "en"))
                    .andExpect(status().isOk()).andExpect(content().string("<h1>Recorded result</h1>"))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header().string("Cache-Control", "no-store"));
            org.mockito.Mockito.verifyNoInteractions(actions);
        }
    }

}
