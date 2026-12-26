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

package org.apache.hertzbeat.ai.gateway.metrics;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

class MetricAskControllerTest {
    private final MetricAskCatalog catalog = mock(MetricAskCatalog.class);
    private final MetricAskModel model = mock(MetricAskModel.class);
    private final ObservabilityQueryAdmissionService admission = mock(ObservabilityQueryAdmissionService.class);

    @AfterEach
    void clearWorkspace() {
        AuthTokenRequestContext.clear();
    }

    @Test
    void disabledOrUnauthenticatedRequestsSkipModel() {
        var api = new MetricAskController(catalog, model, admission, false);
        assertEquals(403, api.propose("external", Map.of()).getStatusCode().value());
        AuthTokenRequestContext.bindWorkspaceId("blue");
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("blue");
        assertEquals("disabled", api.propose("external", Map.of()).getBody().getData().state());
        verifyNoInteractions(catalog, model, admission);
    }

    @Test
    void unrepresentableScopeIsRejectedBeforeReadingInventory() {
        AuthTokenRequestContext.bindWorkspaceId("blue");
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("blue");
        var api = new MetricAskController(catalog, model, admission, true);
        var input = Map.<String, Object>of("question", "maximum level", "scope", Map.of("start", 1, "end", 2, "workspace", "foreign"));
        assertEquals(400, api.propose("external", input).getStatusCode().value());
        verifyNoInteractions(catalog, model, admission);
    }

    @Test
    void questionAndScopeLabelsMustBeText() {
        AuthTokenRequestContext.bindWorkspaceId("blue");
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("blue");
        var api = new MetricAskController(catalog, model, admission, true);
        when(admission.<MetricAskCatalog.Evidence>execute(eq("metrics"), any())).thenReturn(MetricAskCatalog.Evidence.status("empty"));
        assertEquals(400, api.propose("external", Map.of("question", true, "scope", Map.of("start", 1, "end", 2))).getStatusCode().value());
        assertEquals(400, api.propose("external", Map.of("question", "level", "scope",
                Map.of("start", 1, "end", 2, "serviceName", 12))).getStatusCode().value());
        verifyNoInteractions(catalog, model, admission);
    }

    @Test
    void missingMetricInPopulatedScopeDiffersFromSeveralMatches() {
        var metrics = mock(CollectorScopedMetricsQueryService.class);
        var inventory = new OtlpMetricsInventoryDto(null, "external", 100, false, List.of(
                new OtlpMetricsInventoryDto.Item("water_level", "gauge"), new OtlpMetricsInventoryDto.Item("oil_level", "gauge")));
        when(metrics.inventory(any())).thenReturn(inventory);
        var scopedCatalog = new MetricAskCatalog(metrics);
        var scope = new MetricAskProposal.Scope(1, 2, null, null, null, null, null, null, null, null, null);
        var request = new MetricAskProposal.Request("temperature", null, null, scope);
        assertEquals("empty", scopedCatalog.read("blue", request, MetricAskQuestion.parse("temperature")).state());
        assertEquals("ambiguous", scopedCatalog.read("blue", request, MetricAskQuestion.parse("level")).state());
    }
}
