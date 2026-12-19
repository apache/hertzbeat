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

package org.apache.hertzbeat.warehouse.db;


import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQuery;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.util.TimePeriodUtil;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import org.apache.hertzbeat.warehouse.store.history.tsdb.vm.PromQlQueryContent;
import org.springframework.http.HttpEntity;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponentsBuilder;


/**
 * query executor for victor metrics
 */
@Component("greptimePromqlQueryExecutor")
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
@Slf4j
public class GreptimePromqlQueryExecutor extends PromqlQueryExecutor {

    private static final String QUERY_PATH = "/v1/prometheus";

    private final GreptimeProperties greptimeProperties;
    private final GreptimeQueryGuard queryGuard;
    private final GreptimeOrdinaryPercentile percentiles;

    public GreptimePromqlQueryExecutor(GreptimeProperties greptimeProperties,
                                       @Qualifier(WarehouseConstants.GREPTIME_QUERY_REST_TEMPLATE)
                                       RestTemplate restTemplate,
                                       GreptimeQueryGuard queryGuard) {
        super(restTemplate, new HttpPromqlProperties(greptimeProperties.httpEndpoint() + QUERY_PATH,
                greptimeProperties.username(), greptimeProperties.password()));
        this.greptimeProperties = greptimeProperties;
        this.queryGuard = queryGuard;
        this.percentiles = new GreptimeOrdinaryPercentile(greptimeProperties.httpEndpoint(), restTemplate);
    }

    @Override
    public List<Map<String, Object>> execute(String queryString) {
        return queryGuard.execute(() -> super.execute(queryString));
    }

    @Override
    public List<Map<String, Object>> executeStrict(String queryString) {
        return queryGuard.execute(() -> super.executeStrict(queryString));
    }

    @Override
    public List<Map<String, Object>> executePreview(String queryString) {
        return queryGuard.execute(() -> super.executePreview(queryString));
    }

    @Override
    public List<Map<String, Object>> executeAt(String queryString, long endMillis) {
        return queryGuard.execute(() -> super.executeAt(queryString, endMillis));
    }

    @Override
    public DatasourceQueryData query(DatasourceQuery datasourceQuery) {
        return queryGuard.execute(() -> super.query(datasourceQuery));
    }

    /** Requires an unannotated, complete scalar range response inside the same native read deadline. */
    public DatasourceQueryData queryCompleteMatrix(DatasourceQuery query) {
        return queryGuard.execute(() -> super.query(query, true));
    }

    @Override
    public String getDatasource() {
        return WarehouseConstants.GREPTIME_PROMQL;
    }

    @Override
    protected ResponseEntity<PromQlQueryContent> readPromql(UriComponentsBuilder request, String expression, HttpEntity<Void> entity) {
        var query = GreptimePercentileFormula.parse(expression);
        if (query != null) {
            return ResponseEntity.ok(percentiles.read(query, request.build().getQueryParams(), entity.getHeaders()));
        }
        return super.readPromql(request, expression, entity);
    }

    @Override
    protected String rangeSeconds(long timestamp) {
        return BigDecimal.valueOf(TimePeriodUtil.normalizeToMilliseconds(timestamp), 3).stripTrailingZeros().toPlainString();
    }

    @Override
    protected UriComponentsBuilder queryUri(String path) {
        UriComponentsBuilder builder = super.queryUri(path);
        String database = TelemetrySourceContext.database(greptimeProperties.database());
        if (StringUtils.isNotBlank(database)) {
            builder.queryParam("db", database);
        }
        return builder;
    }

}
