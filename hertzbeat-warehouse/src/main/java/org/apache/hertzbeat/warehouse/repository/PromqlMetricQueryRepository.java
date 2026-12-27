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

import java.util.List;
import java.util.Objects;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQuery;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.db.GreptimePromqlQueryExecutor;
import org.apache.hertzbeat.warehouse.db.QueryExecutor;
import org.springframework.stereotype.Repository;

/**
 * Repository for promql-backed metric queries.
 */
@Repository
@RequiredArgsConstructor
public class PromqlMetricQueryRepository implements MetricQueryRepository {

    private final List<QueryExecutor> queryExecutors;

    @Override
    public boolean hasPromqlExecutor() {
        return resolvePromqlExecutor(null) != null;
    }

    @Override
    public PromqlRangeQueryResult queryPromqlRange(
            String refId, String query, long start, long end, String step, Integer maxSeries) {
        return range(refId, query, start, end, step, maxSeries, false, null);
    }

    @Override
    public PromqlRangeQueryResult queryGreptimePromqlRange(String refId, String query, long start, long end, String step, int maxSeries) {
        return range(refId, query, start, end, step, maxSeries, true, WarehouseConstants.GREPTIME_PROMQL);
    }

    @Override
    public PromqlRangeQueryResult queryRankPopulation(String query, long start, long end, String step) {
        return range("otlp-metrics-rank", query, start, end, step, null, true, null);
    }

    @Override
    public PromqlRangeQueryResult queryRankPopulation(String query, long start, long end, String step, int maxSeries) {
        return range("otlp-metrics-rank", query, start, end, step, maxSeries, true, null);
    }

    @Override
    public PromqlRangeQueryResult queryDerivedRange(String expression, long start, long end, String step, int limit) {
        return range("otlp-metrics-console", expression, start, end, step, limit, true, null);
    }

    private PromqlRangeQueryResult range(String refId, String query, long start, long end, String step, Integer maxSeries, boolean complete,
                                         String requiredDatasource) {
        QueryExecutor queryExecutor = resolvePromqlExecutor(requiredDatasource);
        if (queryExecutor == null || complete && !(queryExecutor instanceof GreptimePromqlQueryExecutor)) {
            return new PromqlRangeQueryResult(null, null, PROMQL_EXECUTOR_UNAVAILABLE);
        }
        DatasourceQuery datasourceQuery = DatasourceQuery.builder()
                .refId(refId)
                .datasource(queryExecutor.getDatasource())
                .expr(query)
                .exprType(WarehouseConstants.PROMQL)
                .timeType(WarehouseConstants.RANGE)
                .start(start)
                .end(end)
                .step(step)
                .limit(maxSeries)
                .build();
        try {
            DatasourceQueryData results = complete ? ((GreptimePromqlQueryExecutor) queryExecutor).queryCompleteMatrix(datasourceQuery)
                    : queryExecutor.query(datasourceQuery);
            if (results == null) {
                return new PromqlRangeQueryResult(queryExecutor.getDatasource(), null, PROMQL_QUERY_FAILED);
            }
            if (Integer.valueOf(400).equals(results.getStatus()) && PROMQL_QUERY_INVALID.equals(results.getMsg())) {
                return new PromqlRangeQueryResult(queryExecutor.getDatasource(), null, PROMQL_QUERY_INVALID);
            }
            Integer status = results.getStatus();
            if (status == null || status < 200 || status >= 300) {
                return new PromqlRangeQueryResult(queryExecutor.getDatasource(), null, PROMQL_QUERY_FAILED);
            }
            return new PromqlRangeQueryResult(queryExecutor.getDatasource(), results, null);
        } catch (Exception ex) {
            return new PromqlRangeQueryResult(
                    queryExecutor.getDatasource(),
                    null,
                    PROMQL_QUERY_FAILED);
        }
    }

    private QueryExecutor resolvePromqlExecutor(String requiredDatasource) {
        if (queryExecutors == null || queryExecutors.isEmpty()) {
            return null;
        }
        return queryExecutors.stream()
                .filter(Objects::nonNull)
                .filter(executor -> executor.support(WarehouseConstants.PROMQL))
                .filter(executor -> requiredDatasource == null || requiredDatasource.equals(executor.getDatasource()))
                .findFirst()
                .orElse(null);
    }
}
