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

package org.apache.hertzbeat.observability.metrics.service;

import java.time.Duration;
import org.apache.hertzbeat.common.observability.query.MetricReferenceJoin;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricLabelsDto;
import org.apache.hertzbeat.observability.metrics.inventory.MetricCardinality;
import org.apache.hertzbeat.observability.metrics.exemplars.MetricExemplars;

/**
 * Applies Collector identity scope before delegating to the existing metrics console.
 */
public interface CollectorScopedMetricsQueryService {

    OtlpMetricsConsoleDto query(Request request);

    /** Uses the authenticated workspace for table ownership even when the telemetry source is Self. */
    default OtlpMetricsConsoleDto queryWithReference(Request request, MetricReferenceJoin join, String tableWorkspace) {
        throw new org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException();
    }

    /** Refuses a truncated group population before a weighted or type-modified threshold can fire or recover. */
    default OtlpMetricsConsoleDto queryCompleteGroups(Request request) {
        throw new UnsupportedOperationException("Complete metric group reads are unavailable");
    }

    default OtlpMetricsInventoryDto inventory(InventoryRequest request) {
        throw new UnsupportedOperationException("Metric inventory is unavailable");
    }

    default OtlpMetricsInventoryDto inventory(InventoryRequest request, String activity) {
        throw new UnsupportedOperationException("Metric query activity is unavailable");
    }

    MetricCardinality cardinality(LabelsRequest request);

    MetricExemplars exemplars(LabelsRequest request);

    default OtlpMetricLabelsDto labels(LabelsRequest request) {
        throw new UnsupportedOperationException("Metric label discovery is unavailable");
    }

    /** Exact scoped label discovery request. */
    record LabelsRequest(String workspaceId, Long entityId, String entityType, Long start, Long end,
                         String serviceName, String serviceNamespace, String environment, String collectorId,
                         String instance, String endpoint, String query, String filter, String label, String limit, String operationName) {
        /** Exemplar sample bounds are inclusive and can identify a single instant. */
        public boolean validEvidenceWindow(boolean allowInstant) {
            return start != null && end != null && start > 0 && end >= start
                    && (allowInstant || end > start) && end - start <= Duration.ofDays(1).toMillis();
        }
    }

    /**
     * Storage-neutral metrics console request including the optional Collector scope.
     */
    record Request(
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
            String operationName,
            String semanticMode
    ) {
        /** Existing callers use the named metric's native telemetry. */
        public Request(String workspaceId, Long entityId, String entityType, Long start, Long end, String serviceName,
                       String serviceNamespace, String environment, String collectorId, String instance, String endpoint,
                       String query, String filter, String groupBy, String aggregation, String temporalAggregation, String step,
                       String limit, String operationName) {
            this(workspaceId, entityId, entityType, start, end, serviceName, serviceNamespace, environment, collectorId,
                    instance, endpoint, query, filter, groupBy, aggregation, temporalAggregation, step, limit, operationName, null);
        }
    }

    /**
     * Storage-neutral metric inventory request using the same Collector scope as console queries.
     */
    record InventoryRequest(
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
            String after
    ) {
        public InventoryRequest(String workspaceId, Long entityId, String entityType, Long start, Long end,
                                String serviceName, String serviceNamespace, String environment, String collectorId,
                                String instance, String endpoint, String search, String limit, boolean runtimeOnly) {
            this(workspaceId, entityId, entityType, start, end, serviceName, serviceNamespace, environment,
                    collectorId, instance, endpoint, search, limit, runtimeOnly, null);
        }

        public InventoryRequest(String workspaceId, Long entityId, String entityType, Long start, Long end,
                                String serviceName, String serviceNamespace, String environment, String collectorId,
                                String instance, String endpoint, String search, String limit) {
            this(workspaceId, entityId, entityType, start, end, serviceName, serviceNamespace, environment,
                    collectorId, instance, endpoint, search, limit, false);
        }
    }
}
