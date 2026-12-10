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
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import org.apache.hertzbeat.manager.model.ModelVerificationService;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class ModelVerificationControllerTest {
    private final ModelVerificationService verifications = mock(ModelVerificationService.class);

    @Test
    void deniesAnonymousAndUserRolesBeforeCallingTheProbe() throws Exception {
        var mvc = MockMvcBuilders.standaloneSetup(new ModelVerificationController(verifications))
                .setControllerAdvice(new ModelProfileControllerAdvice()).build();
        try (var context = mockStatic(SurenessContextHolder.class)) {
            mvc.perform(get("/api/models/verifications")).andExpect(status().isForbidden());
            mvc.perform(post("/api/models/verifications/profile-1@1")).andExpect(status().isForbidden());

            SubjectSum subject = mock(SubjectSum.class);
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("user"));
            mvc.perform(get("/api/models/verifications")).andExpect(status().isForbidden());
            mvc.perform(post("/api/models/verifications/profile-1@1")).andExpect(status().isForbidden());
        }
    }

    @Test
    void allowsAdminAndBindsTheAuthenticatedPrincipalToTheProbe() throws Exception {
        var receipt = new ModelVerificationService.Receipt("profile-1@1", "OK", 12, 3);
        when(verifications.list()).thenReturn(List.of(receipt));
        when(verifications.test("administrator", "profile-1@1")).thenReturn(receipt);
        var mvc = MockMvcBuilders.standaloneSetup(new ModelVerificationController(verifications))
                .setControllerAdvice(new ModelProfileControllerAdvice()).build();
        try (var context = mockStatic(SurenessContextHolder.class)) {
            SubjectSum subject = mock(SubjectSum.class);
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("admin"));
            when(subject.getPrincipal()).thenReturn("administrator");

            mvc.perform(get("/api/models/verifications")).andExpect(status().isOk());
            mvc.perform(post("/api/models/verifications/profile-1@1")).andExpect(status().isOk());
        }
        verify(verifications).test("administrator", "profile-1@1");
    }
}
