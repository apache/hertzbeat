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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.ObservabilityWorkspaceQueryGateway;
import org.apache.hertzbeat.observability.traces.controller.TraceOperationQueryController;
import org.apache.hertzbeat.observability.traces.service.impl.EntityTraceQueryServiceImpl;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import tools.jackson.databind.json.JsonMapper;

/** Opt-in TypeScript/JVM wire probe. Authentication and rows are unit fixtures, never a running installation. */
public final class TraceOperationWireProbe {
    private TraceOperationWireProbe() { }

    public static void main(String[] args) throws Exception {
        var json = JsonMapper.builder().build();
        var inputs = json.readTree(System.in.readAllBytes());
        var outputs = new ArrayList<Map<String, Object>>();
        AuthTokenRequestContext.bindWorkspaceId("team-a");
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("team-a");
        try {
            for (var input : inputs) {
                boolean unavailable = input.path("unavailable").asBoolean();
                var repository = mock(TraceQueryRepository.class, invocation -> {
                    if (invocation.getMethod().getName().startsWith("queryRecentTraceRows")
                            || invocation.getMethod().getName().equals("queryTraceRows")) {
                        return unavailable ? null : List.of(row());
                    }
                    throw new AssertionError("Unexpected repository call: " + invocation.getMethod());
                });
                var service = new EntityTraceQueryServiceImpl(repository, mock(ObservabilityWorkspaceQueryGateway.class));
                var admission = new ObservabilityQueryAdmissionService(1, 1, 1, 1, 1, Duration.ofMillis(20));
                var mvc = MockMvcBuilders.standaloneSetup(new TraceOperationQueryController(service, admission)).build();
                var response = mvc.perform(post("/api/traces/query-v2").contentType("application/json")
                        .content(input.path("wire").asString().getBytes(StandardCharsets.UTF_8)))
                        .andReturn().getResponse();
                outputs.add(Map.of("status", response.getStatus(), "body", response.getContentAsString()));
            }
        } finally {
            AuthTokenRequestContext.clear();
        }
        System.out.println("HB_TRACE_WIRE_RESULT:" + json.writeValueAsString(outputs));
    }

    private static Map<String, Object> row() {
        var row = new HashMap<String, Object>();
        row.put("trace_id", "11111111111111111111111111111111");
        row.put("span_id", "2222222222222222");
        row.put("span_name", "A");
        row.put("service_name", "checkout");
        row.put("span_status_code", "OK");
        row.put("duration_nano", 100L);
        row.put("timestamp", new Timestamp(1500));
        row.put("resource_attributes.hertzbeat.workspace_id", "team-a");
        row.put("span_attributes.span.name", "B");
        return row;
    }
}
