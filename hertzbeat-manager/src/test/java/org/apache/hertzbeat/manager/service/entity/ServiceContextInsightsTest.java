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

package org.apache.hertzbeat.manager.service.entity;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import org.apache.hertzbeat.manager.controller.ServiceMapContextController;
import org.apache.hertzbeat.manager.support.GlobalExceptionHandler;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceContext;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceInsights;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class ServiceContextInsightsTest {
    private static final String URL = "/api/entities/services/observations/context/insights";
    private final EntityWorkspaceAccessService access = mock();
    private final ObjectProvider<GreptimeServiceContext> source = mock();
    private final ObservedServiceCatalog catalog = new ObservedServiceCatalog(access, null, null, null, null, null, null, null, null);
    private final ServiceMapContextService service = new ServiceMapContextService(catalog, source, null, null, null, null, null, null, null);
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new ServiceMapContextController(service))
            .setControllerAdvice(new GlobalExceptionHandler()).build();

    @Test
    void missingOrFailedStorageReturnsServiceUnavailable() throws Exception {
        when(access.currentRequestWorkspaceId()).thenReturn("workspace-a");
        mvc.perform(get(URL).param("start", "1000").param("end", "2000").param("serviceName", "shop"))
                .andExpect(status().isServiceUnavailable());
        GreptimeServiceContext repository = mock();
        when(source.getIfAvailable()).thenReturn(repository);
        when(repository.insights(new Scope("workspace-a", 1000, 2000, null, null, "shop", null)))
                .thenThrow(new IllegalStateException("internal store failure"));
        mvc.perform(get(URL).param("start", "1000").param("end", "2000").param("serviceName", "shop"))
                .andExpect(status().isServiceUnavailable()).andExpect(jsonPath("msg").value("Service insights unavailable"));
    }

    @Test
    void authenticatesScopeAndRejectsInvalidWindowsBeforeReading() throws Exception {
        mvc.perform(get(URL).param("start", "1000").param("end", "2000").param("serviceName", "shop")
                        .param("workspace", "workspace-a"))
                .andExpect(status().isBadRequest());
        when(access.currentRequestWorkspaceId()).thenReturn("workspace-a");
        mvc.perform(get(URL).param("start", "2000").param("end", "2000").param("serviceName", "shop"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(source);
    }

    @Test
    void usesTheCatalogScopeAndReturnsTheServiceContextEnvelope() throws Exception {
        when(access.currentRequestWorkspaceId()).thenReturn("workspace-a");
        GreptimeServiceContext repository = mock();
        when(source.getIfAvailable()).thenReturn(repository);
        var scope = new Scope("workspace-a", 1000, 2000, null, "production", "shop", "retail");
        when(repository.insights(scope)).thenReturn(new GreptimeServiceInsights.Result(1000, 2000, 24, 1, 0, List.of()));
        mvc.perform(get(URL).param("start", "1000").param("end", "2000").param("serviceName", "shop")
                        .param("serviceNamespace", "retail").param("environment", "production").param("workspace", "workspace-b"))
                .andExpect(status().isOk()).andExpect(jsonPath("data.start").value(1000)).andExpect(jsonPath("data.end").value(2000))
                .andExpect(jsonPath("data.requests").value(24)).andExpect(jsonPath("data.comparableGroups").value(1))
                .andExpect(jsonPath("data.totalFindings").value(0)).andExpect(jsonPath("data.findings").isEmpty());
    }
}
