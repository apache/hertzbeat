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
import org.apache.hertzbeat.manager.controller.ServiceInfrastructureInsightsController;
import org.apache.hertzbeat.manager.support.GlobalExceptionHandler;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceInfrastructureInsights;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.NoSuchBeanDefinitionException;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class ServiceInfrastructureInsightsTest {
    private static final String URL = "/api/entities/services/observations/context/infrastructure-insights";
    private final EntityWorkspaceAccessService access = mock();
    private final ObjectProvider<GreptimeServiceInfrastructureInsights> source = mock();
    private final ObservedServiceCatalog catalog = new ObservedServiceCatalog(access, null, null, null, null, null, null, null, null);
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new ServiceInfrastructureInsightsController(
            new ServiceInfrastructureInsightService(catalog, source))).setControllerAdvice(new GlobalExceptionHandler()).build();

    @Test
    void validatesScopeBeforeQueryingAndUsesOnlyTheAuthenticatedWorkspace() throws Exception {
        mvc.perform(get(URL).param("workspace", "other").param("start", "10").param("end", "20").param("serviceName", "orders"))
                .andExpect(status().isBadRequest());
        when(access.currentRequestWorkspaceId()).thenReturn("trusted");
        mvc.perform(get(URL).param("start", "20").param("end", "20").param("serviceName", "orders")).andExpect(status().isBadRequest());
        verifyNoInteractions(source);
        var repository = mock(GreptimeServiceInfrastructureInsights.class);
        when(source.getObject()).thenReturn(repository);
        var scope = new Scope("trusted", 10, 20, null, "prod", "orders", "blue");
        when(repository.read(scope)).thenReturn(new GreptimeServiceInfrastructureInsights.Result(10, 20,
                GreptimeServiceInfrastructureInsights.Status.NO_DATA, 0, 0, 0, List.of()));
        mvc.perform(get(URL).param("workspace", "other").param("start", "10").param("end", "20").param("serviceName", "orders")
                        .param("serviceNamespace", "blue").param("environment", "prod"))
                .andExpect(status().isOk()).andExpect(jsonPath("data.status").value("NO_DATA"))
                .andExpect(jsonPath("data.observations").value(0)).andExpect(jsonPath("data.findings").isEmpty());
    }

    @Test
    void missingAndFailedProvidersAreUnavailable() throws Exception {
        when(access.currentRequestWorkspaceId()).thenReturn("trusted");
        var request = get(URL).param("start", "10").param("end", "20").param("serviceName", "orders");
        var repository = mock(GreptimeServiceInfrastructureInsights.class);
        when(source.getObject()).thenThrow(new NoSuchBeanDefinitionException(GreptimeServiceInfrastructureInsights.class)).thenReturn(repository);
        mvc.perform(request).andExpect(status().isServiceUnavailable());
        when(repository.read(new Scope("trusted", 10, 20, null, null, "orders", null))).thenThrow(new IllegalStateException("provider failure"));
        mvc.perform(request).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("msg").value("Service infrastructure insights unavailable"));
    }
}
