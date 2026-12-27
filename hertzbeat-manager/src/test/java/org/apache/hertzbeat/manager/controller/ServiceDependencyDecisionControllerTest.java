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

import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import org.apache.hertzbeat.manager.service.entity.ServiceDependencyDecisionService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;

@ExtendWith(MockitoExtension.class)
class ServiceDependencyDecisionControllerTest {

    @Mock
    private ServiceDependencyDecisionService decisions;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.standaloneSetup(
                new ServiceDependencyDecisionController(decisions)).build();
    }

    @Test
    void preservesConflictStatusAndReason() throws Exception {
        when(decisions.read("checkout", null, null)).thenThrow(
                new ResponseStatusException(HttpStatus.CONFLICT, "Dependency decision changed"));
        mockMvc.perform(get("/api/entities/services/dependency-decisions").param("serviceName", "checkout"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.msg").value("Dependency decision changed"));
    }

    @Test
    void readsTheExactObservedSourceDeployment() throws Exception {
        when(decisions.read("checkout", "shop", "prod")).thenReturn(List.of(
                new ServiceDependencyDecisionService.Decision(
                        9L, "retarget", "orders", 20L, "payments", "trace-call:orders-a", 3L)));

        mockMvc.perform(get("/api/entities/services/dependency-decisions")
                        .param("serviceName", "checkout")
                        .param("serviceNamespace", "shop")
                        .param("environment", "prod"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data[0].id").value(9))
                .andExpect(jsonPath("$.data[0].mode").value("retarget"))
                .andExpect(jsonPath("$.data[0].peerName").value("orders"))
                .andExpect(jsonPath("$.data[0].edgeId").value("trace-call:orders-a"))
                .andExpect(jsonPath("$.data[0].revision").value(3));

        verify(decisions).read("checkout", "shop", "prod");
    }

    @Test
    void writesReviewedDecisionWithoutWorkspaceOverride() throws Exception {
        var request = new ServiceDependencyDecisionService.Change(
                1_710_000_000_000L, 1_710_003_600_000L, "checkout", "shop", "prod",
                "inferred", 10L, null, "ignore", 2L);
        when(decisions.change(request)).thenReturn(new ServiceDependencyDecisionService.Decision(
                9L, "ignore", "orders", null, null, 3L));

        mockMvc.perform(put("/api/entities/services/dependency-decisions")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "start": 1710000000000,
                                  "end": 1710003600000,
                                  "serviceName": "checkout",
                                  "serviceNamespace": "shop",
                                  "environment": "prod",
                                  "edgeId": "inferred",
                                  "sourceEntityId": 10,
                                  "mode": "ignore",
                                  "revision": 2
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.mode").value("ignore"));

        verify(decisions).change(request);
    }

    @Test
    void restoresDecisionAtInitialZeroRevision() throws Exception {
        var request = new ServiceDependencyDecisionService.Change(
                null, null, "checkout", "shop", "prod",
                null, 10L, 20L, "restore", 0L, 9L);
        when(decisions.change(request)).thenReturn(new ServiceDependencyDecisionService.Decision(
                9L, "restore", "payments", 20L, "payments", 0L));

        mockMvc.perform(put("/api/entities/services/dependency-decisions")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "id": 9,
                                  "serviceName": "checkout",
                                  "serviceNamespace": "shop",
                                  "environment": "prod",
                                  "sourceEntityId": 10,
                                  "targetEntityId": 20,
                                  "mode": "restore",
                                  "revision": 0
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.mode").value("restore"));

        verify(decisions).change(request);
    }
}
