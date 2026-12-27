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

import java.math.BigDecimal;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import tools.jackson.databind.JsonNode;

/** OpenCost amounts and the number of container allocations that contributed. */
public record ServiceCostAllocation(String currency, BigDecimal total, Map<String, BigDecimal> breakdown, int containerCount) {
    private static final Map<String, List<String>> FIELDS = Map.of(
            "cpu", List.of("cpuCost", "cpuCostAdjustment"),
            "memory", List.of("ramCost", "ramCostAdjustment"),
            "gpu", List.of("gpuCost", "gpuCostAdjustment"),
            "storage", List.of("pvCost", "pvCostAdjustment"),
            "network", List.of("networkCost", "networkCostAdjustment"),
            "loadBalancer", List.of("loadBalancerCost", "loadBalancerCostAdjustment"),
            "other", List.of("externalCost", "sharedCost"));

    static ServiceCostAllocation empty(String currency) {
        return new ServiceCostAllocation(currency, null, Map.of(), 0);
    }

    static ServiceCostAllocation read(JsonNode response, Scope scope, String cluster, String currency, long from, long to) {
        if (response == null || !response.isObject() || response.path("code").asInt(0) != 200) {
            throw invalid();
        }
        var data = response.path("data");
        if (!data.isArray() || data.size() > 1) {
            throw invalid();
        }
        if (data.isEmpty()) {
            return empty(currency);
        }
        var allocations = data.get(0);
        if (!allocations.isObject()) {
            throw invalid();
        }
        if (allocations.isEmpty()) {
            return empty(currency);
        }
        var breakdown = new LinkedHashMap<String, BigDecimal>();
        var total = BigDecimal.ZERO;
        for (JsonNode row : allocations) {
            verify(row, scope, cluster, from, to);
            total = total.add(amount(row.path("totalCost")));
            FIELDS.forEach((type, fields) -> breakdown.merge(type, component(row, fields), BigDecimal::add));
        }
        return new ServiceCostAllocation(currency, total, Map.copyOf(breakdown), allocations.size());
    }

    private static void verify(JsonNode row, Scope scope, String cluster, long from, long to) {
        var properties = row.path("properties");
        var labels = properties.path("labels");
        var window = row.path("window");
        var start = Instant.parse(window.path("start").asString());
        var end = Instant.parse(window.path("end").asString());
        if (!cluster.equals(properties.path("cluster").asString(""))
                || !scope.exactNamespace().equals(properties.path("namespace").asString(""))
                || !scope.exactName().equals(labels.path(OpenCostService.SERVICE_LABEL).asString(""))
                || !scope.environment().equals(labels.path(OpenCostService.ENVIRONMENT_LABEL).asString(""))
                || properties.path("container").asString("").isBlank()
                || !start.equals(Instant.ofEpochSecond(from)) || !end.equals(Instant.ofEpochSecond(to))) {
            throw invalid();
        }
    }

    private static BigDecimal component(JsonNode row, List<String> fields) {
        return fields.stream().map(row::path).filter(value -> !value.isMissingNode())
                .map(ServiceCostAllocation::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private static BigDecimal amount(JsonNode number) {
        if (!number.isNumber() || !Double.isFinite(number.asDouble())) {
            throw invalid();
        }
        return BigDecimal.valueOf(number.asDouble());
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Invalid OpenCost response");
    }
}
