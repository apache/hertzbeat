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

package org.apache.hertzbeat.manager.service.impl;

import static org.apache.hertzbeat.manager.service.impl.ExploreEvidenceDocument.JSON;
import static org.apache.hertzbeat.manager.service.impl.WorkspaceIncidentService.require;

import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import org.apache.hertzbeat.observability.metrics.rollup.MetricWeightedGauge;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import tools.jackson.databind.JsonNode;

/** Binds native source reads to the saved graph's scope, authored rows, controls and fixed window. */
final class IncidentGraphSources {
    private static final List<String> SCOPE = List.of("source", "entityId", "serviceName", "serviceNamespace", "environment",
            "collectorId", "instance", "endpoint", "operationName");
    private static final Set<String> CONTROLS = Set.of("query", "filter", "groupBy", "aggregation", "step", "temporalAggregation", "start", "end");
    private final JsonNode graph;
    private final boolean composed;
    private final List<JsonNode> rows;
    private final Set<IncidentMetricOperands.Input> expected;
    private final Set<IncidentMetricOperands.Input> covered = new HashSet<>();

    IncidentGraphSources(JsonNode graph) {
        this.graph = graph;
        composed = graph.has("metricPlan");
        if (composed) {
            JsonNode plan = JSON.readTree(graph.get("metricPlan").asString());
            rows = plan.get("queries").valueStream().toList();
            expected = IncidentMetricOperands.required(plan, graph.get("start").asLong(), graph.get("end").asLong());
        } else {
            rows = List.of(graph);
            expected = Set.of(new IncidentMetricOperands.Input("", 0, false));
        }
    }

    /** Returns whether the matched read supplies an authored chart row at its own configured time shift. */
    boolean accept(JsonNode params) {
        require(params.isObject() && params.propertyNames().stream().allMatch(key ->
                (SCOPE.contains(key) || CONTROLS.contains(key)) && params.get(key).isString() && !params.get(key).asString().isBlank() && params.get(key).asString().length() <= 4096));
        require(SCOPE.stream().allMatch(key -> Objects.equals(scopeValue(graph, key), scopeValue(params, key))));
        long shift = graph.get("start").asLong() - millis(params, "start");
        require(shift >= 0 && shift % 1000 == 0 && graph.get("end").asLong() - millis(params, "end") == shift);
        String supplied = text(params, "temporalAggregation");
        boolean observation = supplied != null && supplied.startsWith("rollup_samples:");
        boolean matched = false;
        boolean authored = false;
        for (var row : rows) {
            if (!matchesRow(row, params) || !matchesControl(row, observation, supplied)) {
                continue;
            }
            String ref = row.path("refId").asString("");
            boolean receipt = receiptSamples(row);
            for (var input : expected) {
                if (input.ref().equals(ref) && input.seconds() == shift / 1000 && observation == (input.observations() || receipt)) {
                    matched |= covered.add(input);
                    authored |= !input.observations() && input.seconds() == row.path("timeShiftSeconds").asLong(0);
                }
            }
        }
        require(matched);
        return authored;
    }

    void requireComplete() {
        require(covered.equals(expected));
    }

    // Explore reads the observations inside a first-data window to avoid carrying in an older value.
    // The same native read may also be needed by a formula, but only a chart row can supply evidence.
    private boolean receiptSamples(JsonNode row) {
        if (!graph.has("intakeProfileId") || !graph.has("serviceName") || !graph.has("serviceNamespace") || !graph.has("environment")) {
            return false;
        }
        String filter = graph.has("collectorId") ? null : "hertzbeat_collector_id=~\"^$\"";
        return Objects.equals(filter, text(row, "metricFilter"))
                && text(row, "step") == null && !row.has("seriesRank") && !row.has("seriesOutliers")
                && !"combined".equals(text(row, "semantic_mode")) && !ExploreEvidenceDocument.automaticWeight(row)
                && "sum".equalsIgnoreCase(Objects.requireNonNullElse(text(row, "aggregation"), "sum"))
                && "raw".equals(Objects.requireNonNullElse(temporalControl(row), "raw"));
    }

    private static boolean matchesControl(JsonNode row, boolean observation, String supplied) {
        String control = temporalControl(row);
        if (observation) {
            return sameControl("rollup_samples:" + Objects.requireNonNullElse(control, "raw"), supplied);
        }
        if (ExploreEvidenceDocument.automaticWeight(row)) {
            var weighted = MetricWeightedGauge.read(supplied);
            return weighted != null && weighted.automatic()
                    && sameControl(Objects.requireNonNullElse(control, "raw"), weighted.temporal());
        }
        return sameControl(control, supplied);
    }

    private static boolean sameControl(String expected, String supplied) {
        if (Objects.equals(expected, supplied)) {
            return true;
        }
        for (String prefix : List.of("rollup_v2:", "rollup_samples:rollup_v2:")) {
            if (expected != null && supplied != null && expected.startsWith(prefix) && supplied.startsWith(prefix)) {
                try {
                    return JSON.readTree(expected.substring(prefix.length())).equals(JSON.readTree(supplied.substring(prefix.length())));
                } catch (tools.jackson.core.JacksonException invalid) {
                    return false;
                }
            }
        }
        return false;
    }

    private boolean matchesRow(JsonNode row, JsonNode params) {
        String aggregate = normalizedControl(text(row, "aggregation"));
        return !row.has("referenceJoin") && Objects.equals(text(row, composed ? "metric" : "query"), text(params, "query"))
                && Objects.equals(text(row, "metricFilter"), text(params, "filter"))
                && Objects.equals(text(row, "groupBy"), text(params, "groupBy"))
                && Objects.equals(aggregate == null ? null : aggregate.toLowerCase(Locale.ROOT), text(params, "aggregation"))
                && Objects.equals(normalizedControl(outputStep(row)), text(params, "step"));
    }

    private static String normalizedControl(String value) {
        String normalized = PersesDashboardDocumentValidator.trimMetricText(Objects.requireNonNullElse(value, ""));
        return normalized.isEmpty() ? null : normalized;
    }

    private static String outputStep(JsonNode row) {
        var plan = row.path("rollupPlan");
        if (plan.isObject()) {
            switch (plan.path("mode").asString()) {
                case "calendar" -> {
                    return null;
                }
                case "moving" -> {
                    return text(row, "step");
                }
                default -> {
                    var layers = plan.path("layers");
                    for (int index = layers.size() - 1; index >= 0; index--) {
                        if ("time".equals(text(layers.get(index), "kind"))) {
                            return text(layers.get(index), "intervalSeconds");
                        }
                    }
                    return text(plan, "intervalSeconds");
                }
            }
        }
        var outer = row.path(row.has("nestedRollup") ? "nestedRollup" : "rollup");
        return outer.isObject() ? text(outer, "intervalSeconds") : text(row, "step");
    }

    private static String temporalControl(JsonNode row) {
        if (row.has("rollupPlan")) {
            return "rollup_v2:" + row.get("rollupPlan");
        }
        if (!row.has("rollup")) {
            return text(row, "temporalAggregation");
        }
        String inner = rollup(row.get("rollup"));
        return row.has("nestedRollup") ? "nested_" + rollup(row.get("nestedRollup")) + "_after_" + inner : "rollup_" + inner;
    }

    private static String rollup(JsonNode layer) {
        return text(layer, "aggregation") + "_" + text(layer, "intervalSeconds");
    }

    private static String scopeValue(JsonNode node, String field) {
        String value = text(node, field);
        return "source".equals(field) && "external".equals(value) ? null : value;
    }

    private static String text(JsonNode node, String field) {
        String value = node.path(field).asString(null);
        return value == null || value.isEmpty() ? null : value;
    }

    private static long millis(JsonNode params, String name) {
        String value = text(params, name);
        require(value != null && value.matches("[0-9]{1,16}"));
        return Long.parseLong(value);
    }

    static CollectorScopedMetricsQueryService.Request request(String workspace, JsonNode params) {
        String entity = text(params, "entityId");
        require(entity == null || entity.matches("[0-9]{1,18}"));
        return new CollectorScopedMetricsQueryService.Request(workspace, entity == null ? null : Long.valueOf(entity), null,
                millis(params, "start"), millis(params, "end"), text(params, "serviceName"), text(params, "serviceNamespace"),
                text(params, "environment"), text(params, "collectorId"), text(params, "instance"), text(params, "endpoint"),
                text(params, "query"), text(params, "filter"), text(params, "groupBy"), text(params, "aggregation"),
                text(params, "temporalAggregation"), text(params, "step"), null, text(params, "operationName"));
    }
}
