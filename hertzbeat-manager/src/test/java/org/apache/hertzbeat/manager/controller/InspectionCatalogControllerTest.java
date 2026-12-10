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
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import org.apache.hertzbeat.manager.inspection.InspectionCatalogQuery;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowScheduler;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** Catalog is read-only, administrator scoped and exposes dispatch availability explicitly. */
class InspectionCatalogControllerTest {
    @Test
    void historyInventoryRejectsNonAdministratorsBeforeReading() throws Exception {
        var inventory = mock(org.apache.hertzbeat.manager.inspection.InspectionHistoryInventory.class);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionHistoryInventoryController(inventory)).build();
        try (var context = mockStatic(SurenessContextHolder.class)) {
            mvc.perform(get("/api/inspection-workflows/history-inventory")).andExpect(status().isForbidden());
            verifyNoInteractions(inventory);
            var subject = mock(SubjectSum.class);
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(inventory.read()).thenReturn(new org.apache.hertzbeat.manager.inspection.InspectionHistoryInventory.View(
                    java.util.Map.of("workflow_run", 0L),
                    new org.apache.hertzbeat.manager.inspection.InspectionHistoryInventory.FilesView("AVAILABLE", java.util.Map.of(), 0L), false, true));
            mvc.perform(get("/api/inspection-workflows/history-inventory")).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.productRestoreAvailable").value(false));
        }
    }

    @Test
    void deniesBeforeQueryAndReturnsBoundedPageContract() throws Exception {
        var query = mock(InspectionCatalogQuery.class);
        var scheduler = mock(InspectionWorkflowScheduler.class);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionCatalogController(query, scheduler))
                .setControllerAdvice(new InspectionWorkflowControllerAdvice()).build();
        try (var context = mockStatic(SurenessContextHolder.class)) {
            mvc.perform(get("/api/inspection-workflows/catalog")).andExpect(status().isForbidden());
            verifyNoInteractions(query, scheduler);
            var subject = mock(SubjectSum.class);
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(query.page(1, 10, "Synthetic")).thenReturn(new InspectionCatalogQuery.Page(List.of(), 0, 1, 10));
            mvc.perform(get("/api/inspection-workflows/catalog").param("page", "1").param("search", "Synthetic"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.catalog.page").value(1))
                    .andExpect(jsonPath("$.data.dispatchEnabled").value(false));
            when(query.page(-1, 10, "")).thenThrow(new InspectionWorkflowStore.WorkflowException("INVALID_CATALOG_PAGE"));
            mvc.perform(get("/api/inspection-workflows/catalog").param("page", "-1"))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.msg").value("INVALID_CATALOG_PAGE"));
        }
    }
}
