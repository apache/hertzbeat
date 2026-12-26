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

import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import org.apache.hertzbeat.alert.service.MetricWindowReader;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.observability.metrics.rollup.MetricRollupPlan;
import org.apache.hertzbeat.observability.metrics.rollup.MetricWeightedGauge;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;

/** Validates the two native results an automatically weighted gauge can produce as its window moves. */
final class WeightedMetricThreshold {
    private WeightedMetricThreshold() {
    }

    static boolean providers(boolean switchesProtocols, String selected, String alternate) {
        if (!switchesProtocols) {
            return MetricWindowReader.ROLLUP_PROVIDER.equals(selected) && alternate == null;
        }
        return MetricWindowReader.ROLLUP_PROVIDER.equals(selected) && WarehouseConstants.GREPTIME_PROMQL.equals(alternate)
                || WarehouseConstants.GREPTIME_PROMQL.equals(selected) && MetricWindowReader.ROLLUP_PROVIDER.equals(alternate);
    }

    static void requireSource(MetricWeightedGauge.Request weighting, CollectorScopedMetricsQueryService.Request request,
                              OtlpMetricsConsoleDto result) {
        if ("weighted".equals(result.getQueryMode()) && MetricWindowReader.ROLLUP_PROVIDER.equals(result.getDatasource())
                && request.temporalAggregation().equals(result.getQuery())) {
            return;
        }
        if (!weighting.automatic()) {
            throw unavailable();
        }
        if (weighting.temporal().startsWith(MetricRollupPlan.PREFIX)) {
            if ("rollup".equals(result.getQueryMode()) && MetricWindowReader.ROLLUP_PROVIDER.equals(result.getDatasource())) {
                ScopedMetricWindowReader.requireSqlSummary(request, result.getQuery(), weighting.temporal());
                return;
            }
        } else if ("promql".equals(result.getQueryMode()) && WarehouseConstants.GREPTIME_PROMQL.equals(result.getDatasource())
                && result.getQuery() != null && !result.getQuery().isBlank()) {
            return;
        }
        throw unavailable();
    }

    static Map<String, String> group(CollectorScopedMetricsQueryService.Request request, Map<String, String> labels) {
        var normalized = new HashMap<>(labels);
        String metric = request.query().replaceAll("_+", "_");
        String reported = normalized.remove("__name__");
        if (reported != null && !reported.equals(metric)) {
            throw unavailable();
        }
        // Ordinary PromQL adds the metric name automatically. Only an explicitly requested name belongs to the user group.
        if (request.groupBy() != null && Arrays.stream(request.groupBy().split(",")).map(String::trim).anyMatch("__name__"::equals)) {
            normalized.put("__name__", metric);
        }
        return normalized;
    }

    private static AlertExpressionException unavailable() {
        return new AlertExpressionException("Incomplete weighted metric window.");
    }
}
