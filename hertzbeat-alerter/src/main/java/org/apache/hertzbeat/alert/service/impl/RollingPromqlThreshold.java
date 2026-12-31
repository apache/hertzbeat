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

package org.apache.hertzbeat.alert.service.impl;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import java.util.ArrayDeque;
import java.util.Set;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.alert.service.DataSourceService;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.db.GreptimeMetricQueryParser;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/** Admits a bounded, extended evaluation of a named scalar graph in its owning workspace. */
@Component
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
@RequiredArgsConstructor
class RollingPromqlThreshold {
    private static final long DAY_SECONDS = 86400;
    private static final long MAX_SECONDS = 730 * 3600;
    // With both endpoints a subquery of 1199 intervals has at most 1200 instants per series.
    private static final long MAX_INTERVALS = 1199;
    // Sixteen tag alternatives may each match either operation label in the console.
    private static final int MAX_SELECTORS = 32;
    private static final Set<String> REDUCERS = Set.of("min_over_time", "max_over_time", "sum_over_time", "avg_over_time");
    private static final Set<String> AGGREGATIONS = Set.of("sum", "avg", "min", "max", "count");
    private static final Pattern THRESHOLD = Pattern.compile(
            "promql\\('((?:min|max|sum|avg)_over_time\\([^']+\\[([1-9][0-9]{0,6})s:([1-9][0-9]{0,4})s]\\))'\\)"
                    + "\\s*(?:>=|<=|==|!=|>|<)\\s*-?[0-9]+(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?");

    private final GreptimeMetricQueryParser parser;
    private final Cache<String, JsonNode> syntax = Caffeine.newBuilder().maximumSize(128).build();

    String approvedQuery(String datasource, String provider, String expression) {
        if (!WarehouseConstants.PROMQL.equals(datasource) || !WarehouseConstants.GREPTIME_PROMQL.equals(provider)
                || TelemetrySourceContext.isSelf() || expression == null || expression.length() > DataSourceService.MAX_QUERY_LENGTH) {
            return null;
        }
        var match = THRESHOLD.matcher(expression);
        if (!match.matches()) {
            return null;
        }
        long seconds = Long.parseLong(match.group(2));
        long step = Long.parseLong(match.group(3));
        if (seconds < 60) {
            throw new AlertExpressionException("The rolling threshold window must be at least one minute.");
        }
        if (seconds <= DAY_SECONDS) {
            return null;
        }
        if (seconds > MAX_SECONDS || step > DAY_SECONDS || seconds > step * MAX_INTERVALS) {
            throw new AlertExpressionException("The rolling threshold exceeds 730 hours or 1200 points at the selected step.");
        }
        var route = TelemetrySourceContext.capture();
        String workspace = route == null ? AuthTokenRequestContext.currentAuthenticatedWorkspaceId() : route.workspaceId();
        String query = match.group(1);
        if (workspace == null || workspace.isBlank() || !eligible(syntax.get(query, parser::parse), workspace, seconds, step)) {
            throw new AlertExpressionException("The extended threshold requires a scoped scalar metric on its graph cadence.");
        }
        return query;
    }

    private static boolean eligible(JsonNode root, String workspace, long seconds, long step) {
        JsonNode window = root.path("args").path(0);
        return "call".equals(type(root)) && REDUCERS.contains(root.path("func").path("name").asString(""))
                && root.path("args").size() == 1 && "subquery".equals(type(window)) && currentTime(window)
                && window.path("range").asLong(-1) == seconds * 1000 && window.path("step").asLong(-1) == step * 1000
                && scalar(window.path("expr"), workspace);
    }

    private static boolean scalar(JsonNode node, String workspace) {
        // The graph excludes non-finite values with two comparisons. Only their left operand contains the metric.
        while ("parenExpr".equals(type(node)) || "binaryExpr".equals(type(node))) {
            if ("parenExpr".equals(type(node))) {
                node = node.path("expr");
            } else {
                var op = node.path("op").asString("");
                var literal = node.path("rhs");
                if (!"numberLiteral".equals(type(literal)) || node.path("bool").asBoolean(true)
                        || !(">".equals(op) && "-Inf".equals(literal.path("val").asString(""))
                        || "<".equals(op) && "Inf".equals(literal.path("val").asString("")))) {
                    return false;
                }
                node = node.path("lhs");
            }
        }
        return "aggregation".equals(type(node)) && AGGREGATIONS.contains(node.path("op").asString(""))
                && !node.path("without").asBoolean(true) && node.path("grouping").isArray()
                && sameMetricSelectors(node.path("expr"), workspace);
    }

    private static boolean sameMetricSelectors(JsonNode expression, String workspace) {
        var pending = new ArrayDeque<JsonNode>();
        pending.push(expression);
        String metric = null;
        int leaves = 1;
        while (!pending.isEmpty()) {
            JsonNode node = pending.pop();
            while ("parenExpr".equals(type(node))) {
                node = node.path("expr");
            }
            if (ordinaryUnion(node)) {
                if (++leaves > MAX_SELECTORS) {
                    return false;
                }
                pending.push(node.path("rhs"));
                pending.push(node.path("lhs"));
            } else {
                String name = ownedMetric(node, workspace);
                if (name == null || metric != null && !name.equals(metric)) {
                    return false;
                }
                metric = name;
            }
        }
        return metric != null;
    }

    private static boolean ordinaryUnion(JsonNode node) {
        var matching = node.path("matching");
        return "binaryExpr".equals(type(node)) && "or".equals(node.path("op").asString("")) && !node.path("bool").asBoolean(true)
                && "many-to-many".equals(matching.path("card").asString("")) && !matching.path("on").asBoolean(true)
                && matching.path("labels").isEmpty() && matching.path("include").isEmpty()
                && !matching.path("fillValues").hasNonNull("lhs") && !matching.path("fillValues").hasNonNull("rhs");
    }

    private static String ownedMetric(JsonNode selector, String workspace) {
        if (!"vectorSelector".equals(type(selector)) || !currentTime(selector) || !selector.path("or_matchers").isEmpty()) {
            return null;
        }
        String metric = null;
        boolean owned = false;
        for (JsonNode matcher : selector.path("matchers")) {
            String key = matcher.path("name").asString("");
            String value = matcher.path("value").asString("");
            boolean exact = "=".equals(matcher.path("type").asString(""));
            if ("__name__".equals(key) && exact && !value.isBlank() && (metric == null || metric.equals(value))) {
                metric = value;
            } else if (key.startsWith("__")) {
                return null;
            } else if ("hertzbeat_workspace_id".equals(key)) {
                if (!exact || !workspace.equals(value)) {
                    return null;
                }
                owned = true;
            }
        }
        return owned ? metric : null;
    }

    private static boolean currentTime(JsonNode node) {
        return node.path("offset").asLong(-1) == 0 && node.path("timestamp").isNull() && node.path("startOrEnd").isNull();
    }

    private static String type(JsonNode node) {
        return node.path("type").asString("");
    }
}
