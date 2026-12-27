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

package org.apache.hertzbeat.warehouse.repository;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;

/** A metric and optional exact label matches within one service identity. */
public record ServiceMetricSelector(String metric, Map<String, String> labels) {

    private static final Pattern METRIC_NAME = Pattern.compile("[A-Za-z_:][A-Za-z0-9_:]*");
    private static final Pattern LABEL_NAME = Pattern.compile("[A-Za-z_][A-Za-z0-9_]*");

    public boolean valid() {
        if (metric == null || metric.length() > 256 || !METRIC_NAME.matcher(metric).matches()) {
            return false;
        }
        return labels == null || labels.size() <= 16 && labels.entrySet().stream().allMatch(label -> {
            String key = label.getKey();
            String value = label.getValue();
            return key != null && key.length() <= 128 && LABEL_NAME.matcher(key).matches() && !scopeLabel(key)
                    && value != null && value.length() <= 256 && value.chars().noneMatch(Character::isISOControl);
        });
    }

    String promql(Scope scope) {
        if (!valid() || scope.workspace() == null || scope.workspace().isBlank() || scope.exactName() == null) {
            throw new IllegalArgumentException("Invalid service metric scope");
        }
        Map<String, String> matchers = new LinkedHashMap<>();
        matchers.put("__name__", metric);
        matchers.put("hertzbeat_workspace_id", scope.workspace());
        matchers.put("service_name", scope.exactName());
        matchers.put("service_namespace", Objects.toString(scope.exactNamespace(), ""));
        matchers.put("deployment_environment_name", Objects.toString(scope.environment(), ""));
        if (labels != null) {
            matchers.putAll(labels);
        }
        return matchers.entrySet().stream().map(label -> label.getKey() + "=" + JsonUtil.toJson(label.getValue()))
                .collect(Collectors.joining(",", "{", "}"));
    }

    private static boolean scopeLabel(String key) {
        return switch (key) {
            case "__name__", "hertzbeat_workspace_id", "service_name", "service_namespace", "deployment_environment_name" -> true;
            default -> false;
        };
    }
}
