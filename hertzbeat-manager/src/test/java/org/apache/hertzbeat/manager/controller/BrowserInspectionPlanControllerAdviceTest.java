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

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.apache.hertzbeat.manager.inspection.BrowserInspectionPlanExecutionService;
import org.apache.hertzbeat.manager.inspection.BrowserInspectionPlanRun;
import org.apache.hertzbeat.manager.support.GlobalExceptionHandler;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;

class BrowserInspectionPlanControllerAdviceTest {
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        var execution = new BrowserInspectionPlanExecutionService(null, null) {
            @Override
            public BrowserInspectionPlanRun execute(long planId, int version) {
                if (planId == 4) {
                    throw new ResponseStatusException(HttpStatus.GONE, "LEGACY_INSPECTION_READ_ONLY");
                }
                throw new ResponseStatusException(HttpStatus.CONFLICT, "PLAN_VERSION_CONFLICT");
            }

            @Override
            public BrowserInspectionPlanRun requireRun(long planId, String runId) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "PLAN_RUN_NOT_FOUND");
            }
        };
        mvc = MockMvcBuilders.standaloneSetup(new BrowserInspectionPlanRunController(execution))
                .setControllerAdvice(new GlobalExceptionHandler(), new BrowserInspectionPlanControllerAdvice())
                .build();
    }

    @Test
    void preservesConflictAgainstGlobalCatchAll() throws Exception {
        mvc.perform(post("/api/browser-inspections/plans/3/runs")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"expectedPlanVersion\":0}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.msg").value("PLAN_VERSION_CONFLICT"));
    }

    @Test
    void preservesExplicitLegacyReadOnlyResponse() throws Exception {
        mvc.perform(post("/api/browser-inspections/plans/4/runs")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"expectedPlanVersion\":1}"))
                .andExpect(status().isGone())
                .andExpect(jsonPath("$.msg").value("LEGACY_INSPECTION_READ_ONLY"));
    }

    @Test
    void preservesNotFound() throws Exception {
        mvc.perform(get("/api/browser-inspections/plans/3/runs/missing"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.msg").value("PLAN_RUN_NOT_FOUND"));
    }

    @Test
    void malformedBodyDoesNotEchoSubmittedContent() throws Exception {
        mvc.perform(post("/api/browser-inspections/plans/3/runs")
                        .contentType(MediaType.APPLICATION_JSON).content("private-input-not-json"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.msg").value("INVALID_INSPECTION_REQUEST"));
    }
}
