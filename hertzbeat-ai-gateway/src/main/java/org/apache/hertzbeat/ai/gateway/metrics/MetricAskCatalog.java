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

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricLabelsDto;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.springframework.stereotype.Component;

/** Reads bounded, queryable names and labels through the same scope as the external metric editor. */
@Component
final class MetricAskCatalog {
    private static final int MAX_VALUE_LOOKUPS = 16;
    private final CollectorScopedMetricsQueryService metrics;

    MetricAskCatalog(CollectorScopedMetricsQueryService metrics) {
        this.metrics = metrics;
    }

    record Evidence(String state, String metric, Map<String, List<String>> labels) {
        static Evidence status(String status) {
            return new Evidence(status, null, Map.of());
        }
    }

    Evidence read(String workspace, MetricAskProposal.Request request, MetricAskQuestion question) {
        var scope = request.scope();
        String search = question.refersToCurrent() ? request.currentMetric() : null;
        if (search == null && question.measure().matches("[a-z][a-z0-9_]*_[a-z0-9_]+")) {
            search = question.measure();
        }
        var inventory = metrics.inventory(new CollectorScopedMetricsQueryService.InventoryRequest(workspace, scope.entityId(), scope.entityType(),
                scope.start(), scope.end(), scope.serviceName(), scope.serviceNamespace(), scope.environment(), scope.collectorId(),
                scope.instance(), scope.endpoint(), search, "100"));
        if (inventory.isTruncated()) {
            return Evidence.status("narrow_scope");
        }
        var candidates = inventory.getItems().stream().filter(item -> question.matchesMetric(item.getMetricName(),
                item.getMetadata() == null ? null : item.getMetadata().description(), request.currentMetric())).toList();
        var exact = candidates.stream().filter(item -> item.getMetricName().equals(question.measure())).findFirst();
        if (exact.isEmpty() && candidates.size() != 1) {
            return Evidence.status(candidates.isEmpty() ? "empty" : "ambiguous");
        }
        String metric = exact.orElseGet(candidates::getFirst).getMetricName();
        return labelEvidence(workspace, request, question, metric);
    }

    private Evidence labelEvidence(String workspace, MetricAskProposal.Request request, MetricAskQuestion question, String metric) {
        var keys = labels(workspace, request, metric, null);
        if (!"ready".equals(keys.state()) || keys.truncated()) {
            return Evidence.status(labelState(keys));
        }
        if (keys.items().isEmpty() && request.existingFilter() != null && !request.existingFilter().isBlank()) {
            return Evidence.status("empty");
        }
        var filterKeys = question.filterKeys(keys.items());
        if (filterKeys.size() > MAX_VALUE_LOOKUPS) {
            return Evidence.status("narrow_scope");
        }
        Map<String, List<String>> evidence = new LinkedHashMap<>();
        for (String key : keys.items()) {
            if (key.equals("__name__") || key.equals("hertzbeat_workspace_id")) {
                continue;
            }
            List<String> values = List.of();
            if (filterKeys.contains(key)) {
                var result = labels(workspace, request, metric, key);
                if (!"ready".equals(result.state()) || result.truncated()) {
                    return Evidence.status(labelState(result));
                }
                values = result.items().stream().filter(value -> question.filters().stream()
                        .anyMatch(phrase -> MetricAskQuestion.covers(phrase, key, value))).toList();
            }
            evidence.put(key, values);
        }
        return question.ambiguousLabels(evidence) ? Evidence.status("ambiguous") : new Evidence("ready", metric, evidence);
    }

    private static String labelState(OtlpMetricLabelsDto result) {
        return result.truncated() || "scope_too_large".equals(result.state()) ? "narrow_scope" : "inventory_unavailable";
    }

    private OtlpMetricLabelsDto labels(String workspace, MetricAskProposal.Request request, String metric, String key) {
        var s = request.scope();
        return metrics.labels(new CollectorScopedMetricsQueryService.LabelsRequest(workspace, s.entityId(), s.entityType(), s.start(),
                s.end(), s.serviceName(), s.serviceNamespace(), s.environment(), s.collectorId(), s.instance(), s.endpoint(), metric,
                request.existingFilter(), key, "100", s.operationName()));
    }
}
