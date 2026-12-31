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

package org.apache.hertzbeat.observability.ingestion.service;

import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService.InventoryRequest;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService.Request;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService.LabelsRequest;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricLabelsDto;
import org.apache.hertzbeat.observability.metrics.inventory.MetricCardinality;
import org.apache.hertzbeat.observability.metrics.exemplars.MetricExemplars;
import jakarta.servlet.http.HttpServletRequest;
import org.apache.hertzbeat.common.observability.dto.binding.OtlpEntityBindingSummaryDto;
import org.apache.hertzbeat.common.observability.dto.ingestion.OtlpIngestionGuideDto;
import org.apache.hertzbeat.common.observability.dto.ingestion.OtlpIngestionOverviewDto;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpRelatedMetricsDto;

/**
 * OTLP ingestion workspace aggregation service.
 */
public interface OtlpIngestionWorkspaceService {

    /** Read documented equivalent metrics within the same validated query scope. */
    default OtlpMetricsConsoleDto getCombinedMetricsConsole(Request request) {
        throw new UnsupportedOperationException("Combined metric reads are unavailable");
    }

    MetricCardinality getMetricCardinality(LabelsRequest request);

    MetricExemplars getMetricExemplars(LabelsRequest request);

    default OtlpMetricLabelsDto getMetricLabels(
            LabelsRequest request) {
        throw new UnsupportedOperationException("Metric label discovery is unavailable");
    }

    OtlpIngestionOverviewDto getOverview(String workspaceId);

    OtlpIngestionGuideDto getGuide(HttpServletRequest request);

    OtlpEntityBindingSummaryDto getBindingSummary(String workspaceId);

    OtlpMetricsConsoleDto getMetricsConsole(String workspaceId, Long entityId, String entityType, Long start, Long end,
                                            String serviceName,
                                            String serviceNamespace, String environment, String query,
                                            String filter, String groupBy, String aggregation,
                                            String temporalAggregation, String step, String limit,
                                            String operationName);

    default OtlpMetricsConsoleDto getMetricsConsole(
            String workspaceId,
            Long entityId,
            String entityType,
            Long start,
            Long end,
            String serviceName,
            String serviceNamespace,
            String environment,
            String collectorId,
            String instance,
            String endpoint,
            String query,
            String filter,
            String groupBy,
            String aggregation,
            String temporalAggregation,
            String step,
            String limit,
            String operationName) {
        return getMetricsConsole(workspaceId, entityId, entityType, start, end, serviceName, serviceNamespace,
                environment, query, filter, groupBy, aggregation, temporalAggregation, step, limit, operationName);
    }

    /** Keeps the bounded console window and pins the ordinary branch to the saved Greptime provider. */
    default OtlpMetricsConsoleDto getMetricsConsoleWithGreptimeFallback(Request request) {
        throw new org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException();
    }

    /** Execute the public metrics console contract with a datasource-enforced series limit. */
    OtlpMetricsConsoleDto getBoundedMetricsConsole(
            String workspaceId,
            Long entityId,
            String entityType,
            Long start,
            Long end,
            String serviceName,
            String serviceNamespace,
            String environment,
            String collectorId,
            String instance,
            String endpoint,
            String query,
            String filter,
            String groupBy,
            String aggregation,
            String temporalAggregation,
            String step,
            String limit,
            String operationName);

    default OtlpMetricsInventoryDto getMetricsInventory(String workspaceId, Long entityId, String entityType,
                                                       Long start, Long end, String serviceName, String serviceNamespace,
                                                       String environment, String collectorId, String instance,
                                                       String endpoint, String search, String limit) {
        return getMetricsInventory(workspaceId, entityId, entityType, start, end, serviceName, serviceNamespace,
                environment, collectorId, instance, endpoint, search, limit, false);
    }

    default OtlpMetricsInventoryDto getMetricsInventory(String workspaceId, Long entityId, String entityType,
                                                       Long start, Long end, String serviceName, String serviceNamespace,
                                                       String environment, String collectorId, String instance,
                                                       String endpoint, String search, String limit, boolean runtimeOnly) {
        return getMetricsInventory(workspaceId, entityId, entityType, start, end, serviceName, serviceNamespace,
                environment, collectorId, instance, endpoint, search, limit, runtimeOnly, null);
    }

    default OtlpMetricsInventoryDto getMetricsInventory(
            String workspaceId,
            Long entityId,
            String entityType,
            Long start,
            Long end,
            String serviceName,
            String serviceNamespace,
            String environment,
            String collectorId,
            String instance,
            String endpoint,
            String search,
            String limit,
            boolean runtimeOnly,
            String after) {
        return getMetricsInventory(new InventoryRequest(workspaceId, entityId, entityType, start, end, serviceName, serviceNamespace,
                environment, collectorId, instance, endpoint, search, limit, runtimeOnly, after), null);
    }

    OtlpMetricsInventoryDto getMetricsInventory(InventoryRequest request, Long unqueriedSince);

    OtlpRelatedMetricsDto getRelatedMetrics(String workspaceId, Long entityId, String entityType, Long start, Long end,
                                            String serviceName,
                                            String serviceNamespace, String environment, String filter,
                                            String operationName, String limit);
}
