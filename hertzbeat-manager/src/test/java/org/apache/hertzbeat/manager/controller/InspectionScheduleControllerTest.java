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
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import org.apache.hertzbeat.manager.inspection.InspectionScheduleStore;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowScheduler;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class InspectionScheduleControllerTest {
    @Test
    void deniesScheduleReadsAndWritesBeforeAnyStorageAccess() throws Exception {
        var store = mock(InspectionScheduleStore.class);
        var scheduler = mock(InspectionWorkflowScheduler.class);
        var mvc = MockMvcBuilders.standaloneSetup(new InspectionScheduleController(store, scheduler))
                .setControllerAdvice(new InspectionWorkflowControllerAdvice()).build();
        String path = "/api/inspection-workflows/synthetic/schedule";
        try (var context = mockStatic(SurenessContextHolder.class)) {
            mvc.perform(get(path)).andExpect(status().isForbidden());
            SubjectSum subject = mock(SubjectSum.class);
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("user"));
            mvc.perform(get(path)).andExpect(status().isForbidden());
            mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON).content("""
                    {"expectedVersion":0,"workflowRef":"synthetic@1","enabled":false,
                     "intervalMs":60000,"inputsJson":"{}","timeoutMs":1000}
                    """))
                    .andExpect(status().isForbidden());
            verifyNoInteractions(store, scheduler);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(store.get("synthetic")).thenReturn(new InspectionScheduleStore.Schedule(
                    "synthetic", 0, "", false, 60_000, "{}", 30_000, null));
            when(store.occurrences("synthetic")).thenReturn(List.of());
            mvc.perform(get(path)).andExpect(status().isOk());
        }
    }
}
