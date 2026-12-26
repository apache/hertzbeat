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

package org.apache.hertzbeat.manager.service.metrics;

import com.google.re2j.Pattern;
import java.util.stream.Stream;
import tools.jackson.databind.JsonNode;

/** A single native selector branch. Its name and workspace must hold on the same branch. */
record MetricPromqlSelector(String literal, JsonNode matchers) {
    static Stream<MetricPromqlSelector> read(JsonNode node) {
        String type = node.path("type").asString("");
        if ("vectorSelector".equals(type) || "matrixSelector".equals(type)) {
            String name = node.path("name").asString("");
            var branches = node.path("or_matchers");
            return branches.isEmpty() ? Stream.of(new MetricPromqlSelector(name, node.path("matchers")))
                    : branches.valueStream().map(branch -> new MetricPromqlSelector(name, branch));
        }
        return node.valueStream().filter(JsonNode::isContainer).flatMap(MetricPromqlSelector::read);
    }

    String ownedMetric(String workspace) {
        String metric = literal;
        boolean owned = false;
        for (var matcher : matchers) {
            String key = matcher.path("name").asString("");
            if (key.startsWith("__") && !("__name__".equals(key) || "__field__".equals(key))) {
                return null;
            }
            if ("=".equals(matcher.path("type").asString(""))) {
                String value = matcher.path("value").asString("");
                if ("__name__".equals(key) && metric.isEmpty()) {
                    metric = value;
                }
                owned |= "hertzbeat_workspace_id".equals(key) && workspace.equals(value);
            }
        }
        return owned && !metric.isEmpty() && matches(workspace, metric) ? metric : null;
    }

    boolean matches(String workspace, String metric) {
        if (!literal.isEmpty() && !literal.equals(metric)) {
            return false;
        }
        boolean named = !literal.isEmpty();
        for (var matcher : matchers) {
            String key = matcher.path("name").asString("");
            String operator = matcher.path("type").asString("");
            if (!"__name__".equals(key) && !"hertzbeat_workspace_id".equals(key)) {
                continue;
            }
            String expected = matcher.path("value").asString("");
            String actual = "__name__".equals(key) ? metric : workspace;
            boolean accepts = switch (operator) {
                case "=" -> actual.equals(expected);
                case "!=" -> !actual.equals(expected);
                case "=~" -> Pattern.matches(expected, actual);
                case "!~" -> !Pattern.matches(expected, actual);
                default -> false;
            };
            if (!accepts) {
                return false;
            }
            named |= "__name__".equals(key) && ("=".equals(operator) || "=~".equals(operator));
        }
        return named;
    }
}
