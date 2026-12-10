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
import java.util.function.Supplier;
import java.util.stream.Stream;
import org.apache.hertzbeat.manager.variable.SharedVariableStore;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** All shared-variable routes enforce the administrator boundary in the API layer. */
class SharedVariableControllerTest {

    private static final String ID = "00000000-0000-4000-8000-000000000001";
    private static final String WRITE = "{\"name\":\"threshold\",\"type\":\"NUMBER\","
            + "\"valueJson\":\"42\",\"expectedVersion\":0}";

    @ParameterizedTest(name = "{0}")
    @MethodSource("routes")
    void deniesAnonymousAndUserRoleButAllowsAdmin(
            String ignored, Supplier<MockHttpServletRequestBuilder> request) throws Exception {
        var store = mock(SharedVariableStore.class);
        when(store.list()).thenReturn(List.of());
        var mvc = MockMvcBuilders.standaloneSetup(new SharedVariableController(store))
                .setControllerAdvice(new SharedVariableControllerAdvice()).build();

        try (var context = mockStatic(SurenessContextHolder.class)) {
            mvc.perform(request.get()).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.msg").value("SHARED_VARIABLE_ADMIN_REQUIRED"));

            SubjectSum subject = mock(SubjectSum.class);
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            when(subject.getRoles()).thenReturn(List.of("user"));
            mvc.perform(request.get()).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.msg").value("SHARED_VARIABLE_ADMIN_REQUIRED"));
            verifyNoInteractions(store);

            when(subject.getRoles()).thenReturn(List.of("admin"));
            mvc.perform(request.get()).andExpect(status().isOk());
        }
    }

    static Stream<Arguments> routes() {
        return Stream.of(
                Arguments.of("list", (Supplier<MockHttpServletRequestBuilder>) () ->
                        get("/api/shared-variables")),
                Arguments.of("create", (Supplier<MockHttpServletRequestBuilder>) () ->
                        post("/api/shared-variables")
                                .contentType(MediaType.APPLICATION_JSON).content(WRITE)),
                Arguments.of("revise", (Supplier<MockHttpServletRequestBuilder>) () ->
                        post("/api/shared-variables/{id}/revisions", ID)
                                .contentType(MediaType.APPLICATION_JSON).content(WRITE)));
    }
}
