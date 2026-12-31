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
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.apache.hertzbeat.manager.controller.ServiceFrontendImpactController;
import org.apache.hertzbeat.manager.support.GlobalExceptionHandler;
import org.apache.hertzbeat.warehouse.repository.GreptimeFrontendImpact;
import org.apache.hertzbeat.warehouse.repository.GreptimeFrontendImpact.Filters;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class ServiceFrontendImpactTest {
    private static final String URL = "/api/entities/services/observations/context/frontend-impact";
    private final EntityWorkspaceAccessService access = mock();
    private final ObjectProvider<GreptimeFrontendImpact> source = mock();
    private final ObservedServiceCatalog catalog = new ObservedServiceCatalog(access, null, null, null, null, null, null, null, null);
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new ServiceFrontendImpactController(new ServiceFrontendImpactService(catalog, source)))
            .setControllerAdvice(new GlobalExceptionHandler()).build();

    @Test
    void exposesStandaloneWorkspaceScopedRead() throws Exception {
        when(access.currentRequestWorkspaceId()).thenReturn("trusted");
        var scope = new Scope("trusted", 10, 20, null, "prod", "orders", "billing");
        var filters = new Filters("Customer's journey", "Place order", "/orders/:id");
        var repository = mock(GreptimeFrontendImpact.class);
        when(source.getObject()).thenReturn(repository);
        var empty = new GreptimeFrontendImpact(mock()).read(scope);
        when(repository.read(scope, filters)).thenReturn(empty);
        mvc.perform(get(URL).param("workspace", "another-tenant").param("start", "10").param("end", "20").param("serviceName", "orders")
                        .param("serviceNamespace", "billing").param("environment", "prod").param("journey", filters.journey())
                        .param("operation", filters.operation()).param("view", filters.view()))
                .andExpect(status().isOk()).andExpect(jsonPath("data.status").value("NO_BACKEND_DATA"))
                .andExpect(jsonPath("data.previous.end").value(10)).andExpect(jsonPath("data.facets.views").isEmpty());
        verify(repository).read(scope, filters);
    }

    @Test
    void rejectsInvalidScopeOrFrontendFiltersBeforeAccessingTheWarehouse() throws Exception {
        var request = get(URL).param("start", "10").param("end", "20").param("serviceName", "orders");
        mvc.perform(request).andExpect(status().isBadRequest());
        when(access.currentRequestWorkspaceId()).thenReturn("trusted");
        mvc.perform(request.param("view", "https://private.example/u")).andExpect(status().isBadRequest());
        mvc.perform(get(URL).param("start", "20").param("end", "20").param("serviceName", "orders")).andExpect(status().isBadRequest());
        verifyNoInteractions(source);
    }

    @Test
    void unavailableStoreReturnsServiceUnavailable() throws Exception {
        when(access.currentRequestWorkspaceId()).thenReturn("trusted");
        when(source.getObject()).thenThrow(new IllegalStateException("private storage diagnostic"));
        mvc.perform(get(URL).param("start", "10").param("end", "20").param("serviceName", "orders"))
                .andExpect(status().isServiceUnavailable()).andExpect(jsonPath("msg").value("Service frontend impact unavailable"));
    }
}
