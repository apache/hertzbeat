/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

package org.apache.hertzbeat.warehouse.repository;

import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;

/**
 * Repository for metric query execution.
 */
public interface MetricQueryRepository {

    String PROMQL_EXECUTOR_UNAVAILABLE = "promql_executor_unavailable";
    String PROMQL_QUERY_FAILED = "promql_query_failed";
    String PROMQL_QUERY_INVALID = org.apache.hertzbeat.warehouse.constants.WarehouseConstants.PROMQL_QUERY_INVALID;

    /**
     * Whether a promql-capable metric query executor exists.
     *
     * @return true if promql query is available
     */
    boolean hasPromqlExecutor();

    /**
     * Execute a promql range query.
     *
     * @param refId query ref id
     * @param query promql expression
     * @param start range start millis
     * @param end range end millis
     * @param step range step
     * @return datasource and query result
     */
    default PromqlRangeQueryResult queryPromqlRange(
            String refId, String query, long start, long end, String step) {
        return queryPromqlRange(refId, query, start, end, step, null);
    }

    /**
     * Execute a promql range query with a datasource-enforced series limit.
     *
     * @param refId query ref id
     * @param query promql expression
     * @param start range start millis
     * @param end range end millis
     * @param step range step
     * @param maxSeries maximum datasource series count, or {@code null} for the repository default
     * @return datasource and query result
     */
    PromqlRangeQueryResult queryPromqlRange(
            String refId, String query, long start, long end, String step, Integer maxSeries);

    /** Executes a bounded range on the Greptime PromQL provider bound by a saved automatic weighting plan. */
    default PromqlRangeQueryResult queryGreptimePromqlRange(String refId, String query, long start, long end, String step, int maxSeries) {
        return new PromqlRangeQueryResult(null, null, PROMQL_EXECUTOR_UNAVAILABLE);
    }

    /** Reads a bounded scalar range only when the active provider can certify a complete matrix. */
    default PromqlRangeQueryResult queryRankPopulation(String query, long start, long end, String step) {
        return new PromqlRangeQueryResult(null, null, PROMQL_EXECUTOR_UNAVAILABLE);
    }

    /** Reads the full range of a projected native percentile with one extra series to detect truncation. */
    default PromqlRangeQueryResult queryRankPopulation(String query, long start, long end, String step, int maxSeries) {
        return new PromqlRangeQueryResult(null, null, PROMQL_EXECUTOR_UNAVAILABLE);
    }

    /** Complete scalar range for one bounded, workspace-scoped derived expression. */
    default PromqlRangeQueryResult queryDerivedRange(String expression, long start, long end, String step, int limit) {
        return new PromqlRangeQueryResult(null, null, PROMQL_EXECUTOR_UNAVAILABLE);
    }

    /**
     * Promql query result wrapper.
     *
     * @param datasource datasource name
     * @param results datasource query result
     * @param errorMessage query error message
     */
    record PromqlRangeQueryResult(
            String datasource,
            DatasourceQueryData results,
            String errorMessage
    ) {
        public PromqlRangeQueryResult {
            if (errorMessage != null
                    && !PROMQL_EXECUTOR_UNAVAILABLE.equals(errorMessage)
                    && !PROMQL_QUERY_FAILED.equals(errorMessage)
                    && !PROMQL_QUERY_INVALID.equals(errorMessage)) {
                errorMessage = PROMQL_QUERY_FAILED;
            }
        }
    }
}
