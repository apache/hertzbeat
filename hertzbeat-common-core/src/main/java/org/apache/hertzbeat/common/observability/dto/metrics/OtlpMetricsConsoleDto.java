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

package org.apache.hertzbeat.common.observability.dto.metrics;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.common.observability.query.MetricReferenceJoin;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;

/**
 * Aggregated OTLP metrics console response.
 */
@Data
@AllArgsConstructor
@NoArgsConstructor
public class OtlpMetricsConsoleDto {

    /** Frame metadata for a scalar gauge rollup whose missing unit was filled without changing its values. */
    public static final String GAUGE_ROLLUP_UNIT = "gaugeRollupUnit";

    /** Frame metadata for a previously untyped rollup of scalar percentile readings. */
    public static final String PERCENTILE_ROLLUP_UNIT = "percentileRollupUnit";

    private Context context;

    private String query;

    private String datasource;

    private String queryMode;

    private DatasourceQueryData results;

    private Stats stats;

    private String emptyStateReason;

    private String errorMessage;

    /**
     * Resolved OTLP metrics console context.
     */
    @Data
    @NoArgsConstructor
    public static class Context {

        @JsonIgnore
        private String workspaceId;

        @JsonInclude(JsonInclude.Include.NON_NULL)
        private String semanticMode;

        @JsonInclude(JsonInclude.Include.NON_NULL)
        private String semanticMetric;

        @JsonInclude(JsonInclude.Include.NON_NULL)
        private List<String> equivalentMetrics;

        @JsonInclude(JsonInclude.Include.NON_NULL)
        private MetricReferenceJoin referenceJoin;

        @JsonInclude(JsonInclude.Include.NON_NULL)
        private UUID referenceRevision;

        private Long entityId;

        private String entityType;

        private String entityName;

        private String serviceName;

        private String serviceNamespace;

        private String environment;

        private String collectorId;

        private String instance;

        private String endpoint;

        private String operationName;

        private Long start;

        private Long end;

        public Context(Long entityId, String entityType, String entityName, String serviceName,
                       String serviceNamespace, String environment, String collectorId, String instance,
                       String endpoint, String operationName, Long start, Long end) {
            this.entityId = entityId;
            this.entityType = entityType;
            this.entityName = entityName;
            this.serviceName = serviceName;
            this.serviceNamespace = serviceNamespace;
            this.environment = environment;
            this.collectorId = collectorId;
            this.instance = instance;
            this.endpoint = endpoint;
            this.operationName = operationName;
            this.start = start;
            this.end = end;
        }

        public Context(Long entityId, String entityType, String entityName, String serviceName,
                       String serviceNamespace, String environment, String collectorId,
                       String operationName, Long start, Long end) {
            this(entityId, entityType, entityName, serviceName, serviceNamespace, environment, collectorId,
                    null, null, operationName, start, end);
        }

        public Context(Long entityId, String entityType, String entityName, String serviceName,
                       String serviceNamespace, String environment, String operationName, Long start, Long end) {
            this(entityId, entityType, entityName, serviceName, serviceNamespace, environment, null,
                    null, null, operationName, start, end);
        }
    }

    /**
     * OTLP metrics console statistics.
     */
    @Data
    @AllArgsConstructor
    @NoArgsConstructor
    public static class Stats {

        private int totalSeries;

        private int nonEmptySeries;

        private Long latestObservedAt;
    }
}
