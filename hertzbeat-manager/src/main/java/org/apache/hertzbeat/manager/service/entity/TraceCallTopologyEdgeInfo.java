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

import org.apache.hertzbeat.warehouse.repository.ServiceCallMeasurements;

/**
 * Trace-derived service-call edge used by topology read models.
 */
public record TraceCallTopologyEdgeInfo(String id,
                                        Long sourceEntityId,
                                        Long targetEntityId,
                                        String traceId,
                                        String sampleSpanId,
                                        String spanName,
                                        String firstSeen,
                                        String lastSeen,
                                        String status,
                                        Integer score,
                                        RedMetrics redMetrics,
                                        ObservedService sourceService,
                                        ObservedService targetService,
                                        Long sampleTime,
                                        String relationSource,
                                        String targetRef) {

    public TraceCallTopologyEdgeInfo(String id, Long sourceEntityId, Long targetEntityId, String traceId,
                                     String sampleSpanId, String spanName, String firstSeen, String lastSeen,
                                     String status, Integer score, RedMetrics redMetrics,
                                     ObservedService sourceService, ObservedService targetService, Long sampleTime) {
        this(id, sourceEntityId, targetEntityId, traceId, sampleSpanId, spanName, firstSeen, lastSeen,
                status, score, redMetrics, sourceService, targetService, sampleTime, null, null);
    }

    public TraceCallTopologyEdgeInfo(String id, Long sourceEntityId, Long targetEntityId, String traceId,
                                     String sampleSpanId, String spanName, String firstSeen, String lastSeen, String status,
                                     Integer score, RedMetrics redMetrics, ObservedService sourceService, ObservedService targetService) {
        this(id, sourceEntityId, targetEntityId, traceId, sampleSpanId, spanName, firstSeen, lastSeen,
                status, score, redMetrics, sourceService, targetService, null, null, null);
    }

    public TraceCallTopologyEdgeInfo(String id, Long sourceEntityId, Long targetEntityId, String traceId,
                                     String sampleSpanId, String spanName, String firstSeen, String lastSeen,
                                     String status, Integer score, RedMetrics redMetrics) {
        this(id, sourceEntityId, targetEntityId, traceId, sampleSpanId, spanName, firstSeen, lastSeen,
                status, score, redMetrics, null, null, null, null, null);
    }

    String sourceNodeId(boolean deployments) {
        return sourceEntityId == null || deployments && sourceService != null ? sourceService.nodeId() : sourceEntityId.toString();
    }

    String targetNodeId(boolean deployments) {
        return targetEntityId == null || deployments && targetService != null ? targetService.nodeId() : targetEntityId.toString();
    }

    /**
     * RED metrics aggregated for this trace-derived service-call edge.
     */
    public record RedMetrics(Double requestRatePerSecond,
                             Long requestCount,
                             Double errorRate,
                             Long errorCount,
                             Double latencyP95Ms,
                             Double latencyAvgMs,
                             ServiceCallMeasurements measurements) {

        public RedMetrics(Double requestRatePerSecond, Long requestCount, Double errorRate, Long errorCount,
                          Double latencyP95Ms, Double latencyAvgMs) {
            this(requestRatePerSecond, requestCount, errorRate, errorCount, latencyP95Ms, latencyAvgMs, null);
        }
    }
}
