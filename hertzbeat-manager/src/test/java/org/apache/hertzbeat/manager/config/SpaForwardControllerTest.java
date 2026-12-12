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

package org.apache.hertzbeat.manager.config;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.forwardedUrl;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class SpaForwardControllerTest {

    private final MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new SpaForwardController()).build();

    @Test
    void forwardsCanonicalAndLegacyBrowserRoutesToPackagedIndex() throws Exception {
        for (String path : new String[] {
                "/ai",
                "/ai?source=log&start=1000&end=2000",
                "/ai/schedules",
                "/models",
                "/dashboard",
                "/entities/42/edit",
                "/inspections",
                "/inspections/new",
                "/inspections/42",
                "/inspections/42/runs/11111111-1111-4111-8111-111111111111",
                "/inspections/11111111-1111-4111-8111-111111111111/edit?run=fixture-run",
                "/inspections/recordings/11111111-1111-4111-8111-111111111111",
                "/observability/integration",
                "/settings/credentials?returnTo=/inspections/new",
                "/settings/browser-sessions",
                "/settings/browser-domain-policies",
                "/settings/collectors",
                "/passport/login",
                "/ingestion/otlp/http"
        }) {
            mockMvc.perform(get(path).accept(MediaType.TEXT_HTML))
                    .andExpect(status().isOk())
                    .andExpect(forwardedUrl("/index.html"));
        }
    }

    @Test
    void onlyForwardsInspectionDocumentRequests() throws Exception {
        mockMvc.perform(get("/inspections").accept(MediaType.APPLICATION_JSON))
                .andExpect(status().isNotAcceptable());
        mockMvc.perform(post("/inspections/new").accept(MediaType.TEXT_HTML))
                .andExpect(status().isMethodNotAllowed());
    }

    @Test
    void doesNotMaskMissingApiAssetsOrUnknownRoutes() throws Exception {
        for (String path : new String[] {
                "/api/definitely-not-a-route",
                "/api/inspection-workflows/definitely-not-a-route",
                "/api/managed-credentials/definitely-not-a-route",
                "/assets/definitely-missing.js",
                "/inspections-missing",
                "/definitely-not-a-route"
        }) {
            mockMvc.perform(get(path).accept(MediaType.TEXT_HTML))
                    .andExpect(status().isNotFound());
        }
    }
}
