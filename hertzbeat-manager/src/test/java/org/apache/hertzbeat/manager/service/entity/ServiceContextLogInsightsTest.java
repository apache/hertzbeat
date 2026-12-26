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
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceLogInsights;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class ServiceContextLogInsightsTest {
    private static final String URL = "/api/entities/services/observations/context/log-insights";
    private final EntityWorkspaceAccessService access = mock();
    private final ObjectProvider<GreptimeServiceContext> source = mock();
    private final ObservedServiceCatalog catalog = new ObservedServiceCatalog(access, null, null, null, null, null, null, null, null);
    private final ServiceMapContextService service = new ServiceMapContextService(catalog, source, null, null, null, null, null, null, null);
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new ServiceMapContextController(service))
            .setControllerAdvice(new GlobalExceptionHandler()).build();

    @Test
    void reportsAnUnavailableLogSourceWithoutAnEmptySuccess() throws Exception {
        when(access.currentRequestWorkspaceId()).thenReturn("trusted");
        mvc.perform(get(URL).param("start", "1000").param("end", "2000").param("serviceName", "checkout"))
                .andExpect(status().isServiceUnavailable()).andExpect(jsonPath("msg").value("Service log insights unavailable"));
    }

    @Test
    void validatesTrustedWorkspaceAndWindowBeforeConsultingStorage() throws Exception {
        mvc.perform(get(URL).param("workspace", "foreign").param("start", "1000").param("end", "2000").param("serviceName", "checkout"))
                .andExpect(status().isBadRequest());
        when(access.currentRequestWorkspaceId()).thenReturn("trusted");
        mvc.perform(get(URL).param("start", "2000").param("end", "2000").param("serviceName", "checkout"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(source);
    }

    @Test
    void returnsAnExactRecordAndBothPopulationsOnlyForTheAuthenticatedIdentity() throws Exception {
        when(access.currentRequestWorkspaceId()).thenReturn("trusted");
        GreptimeServiceContext store = mock();
        when(source.getIfAvailable()).thenReturn(store);
        var scope = new Scope("trusted", 1000, 2000, null, "prod", "checkout", "retail");
        var finding = new GreptimeServiceLogInsights.Finding("ERROR_RATE", "service.version", "v2",
                new GreptimeServiceLogInsights.Population(32, 20), new GreptimeServiceLogInsights.Population(32, 0), "actual-error", 1500);
        when(store.logInsights(scope)).thenReturn(new GreptimeServiceLogInsights.Result(1000, 2000, GreptimeServiceLogInsights.Status.READY,
                65, 64, 20L, 2, 1, List.of(finding))).thenThrow(new IllegalStateException("private warehouse error"));
        var request = get(URL).param("workspace", "other").param("serviceName", "checkout").param("start", "1000").param("end", "2000")
                .param("serviceNamespace", "retail").param("environment", "prod");
        mvc.perform(request).andExpect(status().isOk()).andExpect(jsonPath("data.status").value("READY"))
                .andExpect(jsonPath("data.logs").value(65)).andExpect(jsonPath("data.classifiedLogs").value(64))
                .andExpect(jsonPath("data.errors").value(20)).andExpect(jsonPath("data.findings[0].cohort.errors").value(20))
                .andExpect(jsonPath("data.findings[0].comparison.logs").value(32)).andExpect(jsonPath("data.findings[0].comparison.errors").value(0))
                .andExpect(jsonPath("data.findings[0].logRecordUid").value("actual-error")).andExpect(jsonPath("data.findings[0].seenAt").value(1500));
        mvc.perform(request).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("msg").value("Service log insights unavailable"));
    }
}
