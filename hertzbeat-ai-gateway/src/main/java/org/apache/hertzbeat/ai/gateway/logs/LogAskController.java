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

package org.apache.hertzbeat.ai.gateway.logs;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.dto.log.LogFacets;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.observability.logs.controller.LogFacetQueryParameters;
import org.apache.hertzbeat.observability.logs.query.LogSearchParser;
import org.apache.hertzbeat.observability.logs.service.LogQueryService;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Previews a historical log search against the operator's current, authenticated data scope. */
@RestController
public class LogAskController {
    private static final Set<String> FILTERS = Set.of("start", "end", "entityId", "entityType", "collectorId", "instance", "endpoint",
            "serviceName", "serviceNamespace", "environment", "search", "searchSyntax", "traceId", "spanId", "severityNumber",
            "severityText", "severityCategory", "resourceFilter", "attributeFilter", "hideInternal", "hideNoise", "logGroupSelection", "logNumericRange");
    private static final LogFacets.Field SEVERITY = LogFacets.Field.parse("builtin:severityCategory");
    private final LogAskModel model;
    private final LogQueryService logs;
    private final ObservabilityQueryAdmissionService admission;
    private final boolean enabled;

    LogAskController(LogAskModel model, LogQueryService logs, ObservabilityQueryAdmissionService admission,
                     @Value("${hertzbeat.logs.natural-language.enabled:true}") boolean enabled) {
        this.model = model;
        this.logs = logs;
        this.admission = admission;
        this.enabled = enabled;
    }

    /** Search and population are supplied only when a validated proposal matches stored records. */
    public record Proposal(String state, String search, Long matchedCount, ProposedWindow window) {
        static Proposal status(String state) {
            return new Proposal(state, null, null, null);
        }
    }

    /** An Explore time preset anchored at the end of the submitted window, in epoch milliseconds. */
    public record ProposedWindow(String preset, long start, long end) { }

    /** Generate a proposal without changing or submitting the editor draft. */
    @PostMapping(value = "/api/logs/query-proposal", consumes = "application/json")
    public ResponseEntity<Message<Proposal>> propose(@RequestParam String source, @RequestBody String body) {
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (workspace == null || !workspace.equals(AuthTokenRequestContext.currentWorkspaceId())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
        if (!enabled || !"external".equals(source)) {
            return ok(Proposal.status(enabled ? "unsupported" : "disabled"));
        }
        try {
            if (body == null || body.length() > 65_536) {
                return ResponseEntity.badRequest().build();
            }
            JsonNode input = LogAskModel.JSON.readTree(body);
            Map<String, String> scope = readScope(input);
            var original = LogFacetQueryParameters.facetQuery(workspace, scope);
            if (original.search() != null && !original.search().isBlank() && !LogSearchParser.SYNTAX.equals(original.searchSyntax())) {
                return ok(Proposal.status("literal"));
            }
            return ok(review(original, scope, LogAskPeriod.parse(input.get("question").textValue())));
        } catch (JsonProcessingException | IllegalArgumentException invalid) {
            return ResponseEntity.badRequest().build();
        }
    }

    private static Map<String, String> readScope(JsonNode input) {
        if (input == null || !input.isObject() || input.size() != 2 || !input.path("question").isTextual() || input.get("question").textValue().isBlank()
                || input.get("question").textValue().length() > 512 || !input.path("scope").isObject()) {
            throw new IllegalArgumentException("Invalid log question");
        }
        Map<String, String> scope = new HashMap<>();
        for (var entry : input.get("scope").properties()) {
            var value = entry.getValue();
            if (!FILTERS.contains(entry.getKey()) || !value.isTextual() || value.textValue().length() > 8192) {
                throw new IllegalArgumentException("Invalid log question scope");
            }
            scope.put(entry.getKey(), value.textValue());
        }
        return scope;
    }

    private Proposal review(LogQueryService.FacetQuery original, Map<String, String> scope, LogAskPeriod period) {
        String expression;
        try {
            expression = model.translate(period.subject());
        } catch (RuntimeException unavailable) {
            return Proposal.status("model_unavailable");
        }
        if (expression == null) {
            return Proposal.status("unsupported");
        }
        if (period.millis() > original.end() - original.start()) {
            return Proposal.status("wider_window");
        }
        ProposedWindow window = null;
        if (period.preset() != null) {
            window = new ProposedWindow(period.preset(), original.end() - period.millis(), original.end());
            scope.put("start", Long.toString(window.start()));
        }
        String draft = scope.getOrDefault("search", "");
        String search = draft.isBlank() ? expression : "(" + draft + ") AND " + expression;
        scope.put("search", search);
        scope.put("searchSyntax", LogSearchParser.SYNTAX);
        return countMatches(original.workspaceId(), scope, search, window);
    }

    private Proposal countMatches(String workspace, Map<String, String> scope, String search, ProposedWindow window) {
        try {
            var query = LogFacetQueryParameters.facetQuery(workspace, scope);
            // One full-window population read proves the complete conjunction, including prior filters.
            var evidence = admission.execute("logs", () -> logs.facetValues(query, SEVERITY, 1));
            if (!"ready".equals(evidence.state()) || evidence.matchedCount() == null) {
                return Proposal.status("storage_unavailable");
            }
            if (evidence.matchedCount() <= 0) {
                return Proposal.status("empty");
            }
            return new Proposal(window == null ? "ready" : "ready_with_time", search, evidence.matchedCount(), window);
        } catch (IllegalArgumentException invalid) {
            return Proposal.status("unsupported");
        } catch (RuntimeException unavailable) {
            return Proposal.status("storage_unavailable");
        }
    }

    private static ResponseEntity<Message<Proposal>> ok(Proposal value) {
        return ResponseEntity.ok(Message.success(value));
    }
}
