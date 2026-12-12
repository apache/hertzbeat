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
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.manager.controller.InspectionWorkflowControllerAdvice;
import org.apache.hertzbeat.manager.controller.InspectionWorkflowExecutionController;
import org.apache.hertzbeat.manager.inspection.runtime.GraphonProcessDriver;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess;
import org.apache.hertzbeat.manager.inspection.domain.BrowserFlowAuthorization;
import org.apache.hertzbeat.manager.inspection.domain.BrowserRunAuthorization;
import org.apache.hertzbeat.manager.inspection.domain.BrowserTargetPolicyStore;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** Authenticated HTTP contract, isolated H2 and the actual local graph worker; no browser or credential access. */
class InspectionDraftTrialApiTest {
    @Test
    void trialHttpAdmissionPreservesPublicationAndRunsTheFrozenInput() throws Exception {
        String python = System.getProperty("hertzbeat.test.graphon.python");
        String worker = System.getProperty("hertzbeat.test.graphon.worker");
        String imports = System.getProperty("hertzbeat.test.graphon.pythonPath");
        Assumptions.assumeTrue(python != null && worker != null && imports != null);
        var source = InspectionWorkflowStoreTest.source();
        var sql = new JdbcTemplate(source);
        var store = new InspectionWorkflowStore(sql, new TransactionTemplate(new DataSourceTransactionManager(source)), mock(ModelProfileService.class));
        var reviews = new BrowserFlowAuthorization(mock(BrowserTargetPolicyStore.class), store, mock(InspectionRecordingStore.class));
        var authorization = new BrowserRunAuthorization(sql, reviews);
        var owner = new InspectionRecordingStore.Owner("trial-operator", "trial-workspace");
        var saved = store.saveDraft(null, "Synthetic saved plan", 0, InspectionWorkflowStoreTest.definition());
        store.publish(saved.id(), 1);
        var before = store.draft(saved.id());
        var driver = new GraphonProcessDriver(new GraphonProcessDriver.Configuration(Path.of(python), Path.of(worker), imports));
        try (var executor = new InspectionGraphExecutionService(store, driver, (request, cancelled) -> {
            throw new AssertionError("No external action is part of this synthetic graph");
        }); var context = mockStatic(SurenessContextHolder.class)) {
            var provider = new StaticListableBeanFactory(Map.of("executor", executor)).getBeanProvider(InspectionGraphExecutionService.class);
            var controller = new InspectionWorkflowExecutionController(store, mock(InspectionActionStore.class), provider,
                    mock(InspectionReportService.class));
            executor.setAuthorization(authorization);
            var access = mock(BrowserDomainHttpAccess.class);
            when(access.owner()).thenReturn(owner);
            controller.setDomainAccess(access);
            var mvc = MockMvcBuilders.standaloneSetup(controller).setControllerAdvice(new InspectionWorkflowControllerAdvice()).build();
            var body = new JsonObject();
            body.addProperty("clientRequestId", java.util.UUID.randomUUID().toString());
            body.addProperty("workflowId", saved.id());
            body.addProperty("name", "Unsaved trial name");
            body.addProperty("expectedDraftVersion", 1);
            body.addProperty("definitionJson", InspectionWorkflowStoreTest.definition().toString());
            body.addProperty("inputsJson", "{\"score\":17}");
            body.addProperty("timeoutMs", 5000);
            mvc.perform(post("/api/inspection-workflows/draft-runs").contentType(MediaType.APPLICATION_JSON).content(body.toString()))
                    .andExpect(status().isForbidden());
            assertTrue(store.runs(saved.id()).isEmpty());
            SubjectSum subject = mock(SubjectSum.class);
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            String response = mvc.perform(post("/api/inspection-workflows/draft-runs").contentType(MediaType.APPLICATION_JSON).content(body.toString()))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
            String id = JsonParser.parseString(response).getAsJsonObject().getAsJsonObject("data").get("id").getAsString();
            long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(8);
            while (store.run(id).finishedAt() == null && System.nanoTime() < deadline) Thread.sleep(20);
            var run = store.run(id);
            assertEquals("SUCCEEDED", run.status(), run.errorCode());
            assertEquals(17, JsonParser.parseString(run.outputsJson()).getAsJsonObject().get("score").getAsInt());
            assertTrue(run.processCleaned());
            assertEquals(owner, authorization.manifest(id).owner());
            assertEquals(before, store.draft(saved.id()));
            assertEquals(saved.id() + "@draft-1", run.workflowRef());
            // Discard the first response as if the connection closed after the server committed.
            body.remove("workflowId");
            body.addProperty("expectedDraftVersion", 0);
            body.addProperty("clientRequestId", java.util.UUID.randomUUID().toString());
            String first = mvc.perform(post("/api/inspection-workflows/draft-runs").contentType(MediaType.APPLICATION_JSON).content(body.toString()))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
            String retry = mvc.perform(post("/api/inspection-workflows/draft-runs").contentType(MediaType.APPLICATION_JSON).content(body.toString()))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
            assertEquals(JsonParser.parseString(first).getAsJsonObject().getAsJsonObject("data").get("id"),
                    JsonParser.parseString(retry).getAsJsonObject().getAsJsonObject("data").get("id"));
        }
    }
}
