/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.manager.setup.identity;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.support.GlobalExceptionHandler;
import org.apache.hertzbeat.observability.traces.controller.TraceOperationQueryController;
import org.apache.hertzbeat.observability.traces.service.EntityTraceQueryService;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Duration;

/** Controller defense with production global advice, independent of upstream filter assembly. */
class TraceOperationControllerBoundaryTest {
    @AfterEach
    void clear() {
        AuthTokenRequestContext.clear();
    }

    @Test
    void absentOrInconsistentAuthenticatedContextStaysUnauthorizedUnderGlobalAdvice()
            throws Exception {
        var service = mock(EntityTraceQueryService.class);
        var mvc =
                MockMvcBuilders.standaloneSetup(
                                new TraceOperationQueryController(
                                        service,
                                        new ObservabilityQueryAdmissionService(
                                                1, 1, 1, 1, 1, Duration.ofMillis(20))))
                        .setControllerAdvice(new GlobalExceptionHandler())
                        .build();
        mvc.perform(post("/api/traces/query-v2").contentType("application/json").content("{}"))
                .andExpect(status().isUnauthorized());
        AuthTokenRequestContext.bindWorkspaceId("team-a");
        mvc.perform(post("/api/traces/query-v2").contentType("application/json").content("{}"))
                .andExpect(status().isUnauthorized());
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("team-b");
        mvc.perform(post("/api/traces/query-v2").contentType("application/json").content("{}"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }
}
