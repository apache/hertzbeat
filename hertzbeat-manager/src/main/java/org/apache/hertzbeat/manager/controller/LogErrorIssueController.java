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

import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.manager.service.logs.LogErrorIssueService;
import org.apache.hertzbeat.observability.logs.controller.LogFacetQueryParameters;
import org.apache.hertzbeat.observability.logs.service.LogQueryService;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Workspace-authenticated, read-through indexed error issues for historical Logs. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/logs/error-issues")
public class LogErrorIssueController {
    private static final Set<String> INPUT = Set.of("source", "start", "end", "entityId", "entityType", "collectorId",
            "instance", "endpoint", "traceId", "spanId", "severityNumber", "severityText", "severityCategory", "search",
            "searchSyntax", "serviceName", "serviceNamespace", "environment", "resourceFilter", "attributeFilter",
            "hideInternal", "hideNoise", "logGroupSelection", "logNumericRange", "release", "filter", "order", "page", "visibility");
    private final LogErrorIssueService service;
    private final ObservabilityQueryAdmissionService admission;

    @GetMapping
    public Message<LogErrorIssueService.Issues> list(@RequestParam Map<String, String> values) {
        var query = query(values);
        LogErrorIssueService.Order order;
        try { order = LogErrorIssueService.Order.valueOf(values.getOrDefault("order", "users").toUpperCase(Locale.ROOT)); }
        catch (IllegalArgumentException invalid) { throw new ObservabilityQueryRequestException(); }
        int page = page(values);
        String source = source();
        String visibility = values.getOrDefault("visibility", "included");
        if (!Set.of("included", "excluded").contains(visibility)) throw new ObservabilityQueryRequestException();
        return Message.success(admission.execute("logs", () ->
                service.list(query, source, values.get("release"), values.get("filter"), order, page, "excluded".equals(visibility))));
    }

    @GetMapping("/{id}")
    public Message<LogErrorIssueService.Detail> detail(@PathVariable UUID id, @RequestParam Map<String, String> values) {
        var query = query(values);
        int page = page(values);
        String source = source();
        return Message.success(admission.execute("logs", () -> service.detail(query, source, values.get("release"), id, page)));
    }

    private static String source() {
        return TelemetrySourceContext.isSelf() ? "self" : "external";
    }

    private static LogQueryService.FacetQuery query(Map<String, String> values) {
        String workspace = AuthTokenRequestContext.currentWorkspaceId();
        if (workspace == null || workspace.isBlank() || !INPUT.containsAll(values.keySet())
                || values.getOrDefault("release", "").length() > 256 || values.getOrDefault("filter", "").length() > 256) {
            throw new ObservabilityQueryRequestException();
        }
        var query = LogFacetQueryParameters.facetQuery(AuthTokenScopes.normalizeWorkspaceId(workspace), values);
        try { Math.multiplyExact(query.end(), 1_000_000L); }
        catch (ArithmeticException invalid) { throw new ObservabilityQueryRequestException(); }
        return query;
    }

    private static int page(Map<String, String> values) {
        try {
            int page = Integer.parseInt(values.getOrDefault("page", "0"));
            if (page >= 0) return page;
        } catch (NumberFormatException invalid) { throw new ObservabilityQueryRequestException(); }
        throw new ObservabilityQueryRequestException();
    }
}
