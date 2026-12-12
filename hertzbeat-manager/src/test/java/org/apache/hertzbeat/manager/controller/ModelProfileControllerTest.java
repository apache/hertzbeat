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
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** The shared model catalog is protected independently of frontend navigation. */
class ModelProfileControllerTest {
    @Test
    void deniesAnonymousAndUserRoleButAllowsAdmin() throws Exception {
        var profiles = mock(ModelProfileService.class);
        when(profiles.list()).thenReturn(List.of());
        var mvc = MockMvcBuilders.standaloneSetup(new ModelProfileController(profiles))
                .setControllerAdvice(new ModelProfileControllerAdvice()).build();
        try (var context = mockStatic(SurenessContextHolder.class)) {
            mvc.perform(get("/api/models/profiles")).andExpect(status().isForbidden());
            SubjectSum subject = mock(SubjectSum.class);
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("user"));
            mvc.perform(get("/api/models/profiles")).andExpect(status().isForbidden());
            when(subject.getRoles()).thenReturn(List.of("admin"));
            mvc.perform(get("/api/models/profiles")).andExpect(status().isOk());
        }
    }
}
