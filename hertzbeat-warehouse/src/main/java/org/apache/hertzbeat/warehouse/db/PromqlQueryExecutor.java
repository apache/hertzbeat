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

package org.apache.hertzbeat.warehouse.db;

import lombok.extern.slf4j.Slf4j;
import org.apache.commons.codec.binary.Base64;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.constants.NetworkConstants;
import org.apache.hertzbeat.common.constants.SignConstants;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQuery;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.util.Base64Util;
import org.apache.hertzbeat.common.util.TimePeriodUtil;
import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.INSTANT;
import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.PROMQL;
import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.RANGE;

import org.apache.hertzbeat.warehouse.store.history.tsdb.vm.PromQlQueryContent;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpEntity;
import org.springframework.http.MediaType;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponentsBuilder;

import java.math.BigDecimal;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;

/**
 * abstract class for promql query executor
 */
@Slf4j
public abstract class PromqlQueryExecutor implements QueryExecutor {

    private static final String supportQueryLanguage = PROMQL;
    private static final String QUERY_RANGE_PATH = "/api/v1/query_range";
    private static final String QUERY_PATH = "/api/v1/query";
    protected static final String HTTP_QUERY_PARAM = "query";
    protected static final String HTTP_LIMIT_PARAM = "limit";
    protected static final String HTTP_TIME_PARAM = "time";
    protected static final String HTTP_START_PARAM = "start";
    protected static final String HTTP_END_PARAM = "end";
    protected static final String HTTP_STEP_PARAM = "step";
    private static final String INNER_KEY_TIME = "__ts__";
    private static final String INNER_KEY_VALUE = "__value__";

    private final RestTemplate restTemplate;

    private final HttpPromqlProperties httpPromqlProperties;

    PromqlQueryExecutor(RestTemplate restTemplate, HttpPromqlProperties httpPromqlProperties) {
        this.restTemplate = restTemplate;
        this.httpPromqlProperties = httpPromqlProperties;
    }

    protected UriComponentsBuilder queryUri(String path) {
        return UriComponentsBuilder.fromUriString(httpPromqlProperties.url() + path);
    }

    /**
     * record class for promql http connection
     */
    protected record HttpPromqlProperties(
            String url,
            String username,
            String password
    ) {
    }

    @Override
    public List<Map<String, Object>> execute(String queryString) {
        try {
            return execute(queryString, false, null, false);
        } catch (Exception e) {
            log.error(e.toString(), e);
            return new LinkedList<>();
        }
    }

    @Override
    public List<Map<String, Object>> executeStrict(String queryString) {
        return execute(queryString, false, null, true);
    }

    @Override
    public List<Map<String, Object>> executePreview(String queryString) {
        return execute(queryString, true, null, true);
    }

    protected List<Map<String, Object>> executeAt(String queryString, long endMillis) {
        return execute(queryString, false, endMillis, true);
    }

    private List<Map<String, Object>> execute(String queryString, boolean limitResult, Long endMillis, boolean requireSuccess) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setAccept(List.of(MediaType.APPLICATION_JSON));
        if (StringUtils.hasText(httpPromqlProperties.username())
                && StringUtils.hasText(httpPromqlProperties.password())) {
            String authStr = httpPromqlProperties.username() + ":" + httpPromqlProperties.password();
            String encodedAuth = Base64Util.encode(authStr);
            headers.add(HttpHeaders.AUTHORIZATION, NetworkConstants.BASIC + SignConstants.BLANK + encodedAuth);
        }
        HttpEntity<Void> httpEntity = new HttpEntity<>(headers);

        UriComponentsBuilder uriComponentsBuilder = queryUri(QUERY_PATH);
        uriComponentsBuilder.queryParam(HTTP_QUERY_PARAM, "{promql}");
        if (endMillis != null) {
            uriComponentsBuilder.queryParam(HTTP_TIME_PARAM, BigDecimal.valueOf(endMillis, 3).toPlainString());
        }
        if (limitResult) {
            uriComponentsBuilder.queryParam(HTTP_LIMIT_PARAM, CommonConstants.ALERT_PREVIEW_RESULT_LIMIT);
        }
        var responseEntity = readPromql(uriComponentsBuilder, queryString, httpEntity);
        if (!responseEntity.getStatusCode().is2xxSuccessful()) {
            throw new IllegalStateException("PromQL query failed with status " + responseEntity.getStatusCode().value());
        }
        PromQlQueryContent body = responseEntity.getBody();
        if (body == null || body.getData() == null || body.getData().getResult() == null
                || requireSuccess && !"success".equals(body.getStatus())) {
            throw new IllegalStateException("PromQL query returned an invalid response");
        }
        List<Map<String, Object>> results = new LinkedList<>();
        for (PromQlQueryContent.ContentData.Content content : body.getData().getResult()) {
            Map<String, String> labels = content.getMetric();
            Map<String, Object> queryResult = new HashMap<>(8);
            if (labels != null) {
                queryResult.putAll(labels);
            }
            if (content.getValue() != null && content.getValue().length == 2) {
                queryResult.put("__timestamp__", content.getValue()[0]);
                queryResult.put("__value__", content.getValue()[1]);
            } else if (content.getValues() != null && !content.getValues().isEmpty()) {
                List<Object> values = new LinkedList<>();
                for (Object[] valueArr : content.getValues()) {
                    values.add(valueArr[1]);
                }
                queryResult.put("__value__", values);
            }
            results.add(queryResult);
        }
        if (GreptimeMetricReads.observing() && acknowledgedRead(body)) {
            GreptimeMetricReads.accepted(this, queryString);
        }
        return results;
    }

    private static boolean acknowledgedRead(PromQlQueryContent body) {
        if (!"success".equals(body.getStatus()) || body.getWarnings() != null && !body.getWarnings().isEmpty()
                || body.getInfos() != null && !body.getInfos().isEmpty()) {
            return false;
        }
        var data = body.getData();
        return switch (data.getResultType()) {
            case "vector" -> data.getResult().stream().allMatch(item -> item.getMetric() != null && validPair(item.getValue()));
            case "matrix" -> data.getResult().stream().allMatch(item -> item.getMetric() != null && item.getValues() != null
                    && item.getValues().stream().allMatch(PromqlQueryExecutor::validPair));
            case null, default -> false;
        };
    }

    private static boolean validPair(Object[] sample) {
        return sample != null && sample.length == 2 && sample[0] != null && sample[1] != null;
    }

    @Override
    public DatasourceQueryData query(DatasourceQuery datasourceQuery) {
        return query(datasourceQuery, false);
    }

    protected DatasourceQueryData query(DatasourceQuery datasourceQuery, boolean completeMatrix) {
        DatasourceQueryData.DatasourceQueryDataBuilder queryDataBuilder = DatasourceQueryData.builder()
                .refId(datasourceQuery.getRefId()).status(200);
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            headers.setAccept(List.of(MediaType.APPLICATION_JSON));
            if (StringUtils.hasText(httpPromqlProperties.username())
                    && StringUtils.hasText(httpPromqlProperties.password())) {
                String authStr = httpPromqlProperties.username() + ":" + httpPromqlProperties.password();
                String encodedAuth = new String(Base64.encodeBase64(authStr.getBytes(StandardCharsets.UTF_8)), StandardCharsets.UTF_8);
                headers.add(HttpHeaders.AUTHORIZATION, NetworkConstants.BASIC + " " + encodedAuth);
            }
            HttpEntity<Void> httpEntity = new HttpEntity<>(headers);
            UriComponentsBuilder uriComponentsBuilder;
            if (datasourceQuery.getTimeType().equals(RANGE)) {
                uriComponentsBuilder = queryUri(QUERY_RANGE_PATH)
                        .queryParam(HTTP_QUERY_PARAM, "{promql}")
                        .queryParam(HTTP_START_PARAM, rangeSeconds(datasourceQuery.getStart()))
                        .queryParam(HTTP_END_PARAM, rangeSeconds(datasourceQuery.getEnd()))
                        .queryParam(HTTP_STEP_PARAM, datasourceQuery.getStep());
            } else if (datasourceQuery.getTimeType().equals(INSTANT)) {
                uriComponentsBuilder = queryUri(QUERY_PATH)
                        .queryParam(HTTP_QUERY_PARAM, "{promql}");
            } else {
                throw new IllegalArgumentException(String.format("no such time type for query id %s.", datasourceQuery.getRefId()));
            }
            if (datasourceQuery.getLimit() != null && datasourceQuery.getLimit() > 0) {
                uriComponentsBuilder.queryParam(HTTP_LIMIT_PARAM, datasourceQuery.getLimit());
            }
            var responseEntity = readPromql(uriComponentsBuilder, datasourceQuery.getExpr(), httpEntity);
            if (completeMatrix
                    && (responseEntity.getBody() == null || !responseEntity.getBody().completeScalarMatrix())) {
                throw new IllegalStateException("Incomplete scalar population");
            }
            if (responseEntity.getStatusCode().is2xxSuccessful()) {
                log.debug("PromQL metric query succeeded for refId {}", datasourceQuery.getRefId());
                if (responseEntity.getBody() != null && responseEntity.getBody().getData() != null
                        && responseEntity.getBody().getData().getResult() != null) {
                    List<PromQlQueryContent.ContentData.Content> contents = responseEntity.getBody().getData().getResult();
                    List<DatasourceQueryData.SchemaData> schemaDataList = new LinkedList<>();
                    for (PromQlQueryContent.ContentData.Content content : contents) {
                        boolean range = RANGE.equals(datasourceQuery.getTimeType());
                        List<Object[]> scalar = range ? content.getValues() : singleSample(content.getValue());
                        List<Object[]> histogram = range ? content.getHistograms() : singleSample(content.getHistogram());
                        if (scalar != null) schemaDataList.add(frame(content.getMetric(), "number", scalar));
                        if (histogram != null) schemaDataList.add(frame(content.getMetric(), "histogram", histogram));
                    }
                    queryDataBuilder.frames(schemaDataList);
                }
            } else {
                log.error("query metrics data from victoria-metrics failed. {}", responseEntity);
                queryDataBuilder.msg("query metrics data from victoria-metrics failed. ");
                queryDataBuilder.status(responseEntity.getStatusCode().value());
            }
        } catch (Exception e) {
            if (isInvalidQueryResponse(e)) {
                return queryDataBuilder.status(400).msg(
                        org.apache.hertzbeat.warehouse.constants.WarehouseConstants.PROMQL_QUERY_INVALID).build();
            }
            log.error("query metrics data from victoria-metrics error. {}.", e.getMessage(), e);
            queryDataBuilder.msg("query metrics data from victoria-metrics error: " + e.getMessage());
            queryDataBuilder.status(400);
        }
        return queryDataBuilder.build();
    }

    protected ResponseEntity<PromQlQueryContent> readPromql(UriComponentsBuilder request, String expression, HttpEntity<Void> entity) {
        URI uri = request.encode().buildAndExpand(expression).toUri();
        return restTemplate.exchange(uri, HttpMethod.GET, entity, PromQlQueryContent.class);
    }

    protected String rangeSeconds(long timestamp) {
        return Long.toString(TimePeriodUtil.normalizeToSeconds(timestamp));
    }

    private static List<Object[]> singleSample(Object[] sample) {
        return sample == null ? null : List.<Object[]>of(sample);
    }

    private static DatasourceQueryData.SchemaData frame(Map<String, String> labels, String type, List<Object[]> samples) {
        var fields = List.of(DatasourceQueryData.MetricField.builder().name(INNER_KEY_TIME).type("time").build(),
                DatasourceQueryData.MetricField.builder().name(INNER_KEY_VALUE).type(type).build());
        List<Object[]> rows = samples.stream().map(sample -> {
            if (sample == null || sample.length != 2) throw new IllegalArgumentException("Malformed Prometheus sample");
            return new Object[]{TimePeriodUtil.normalizeToMilliseconds(sample[0]), sample[1]};
        }).toList();
        return DatasourceQueryData.SchemaData.builder().schema(DatasourceQueryData.MetricSchema.builder()
                .fields(fields).labels(labels).build()).data(rows).build();
    }

    private boolean isInvalidQueryResponse(Exception error) {
        if (!(error instanceof org.springframework.web.client.RestClientResponseException response)
                || (response.getStatusCode().value() != 400 && response.getStatusCode().value() != 422)) {
            return false;
        }
        var body = org.apache.hertzbeat.common.util.JsonUtil.fromJsonQuietly(response.getResponseBodyAsString());
        return body != null && "error".equals(body.path("status").asText())
                && List.of("InvalidArguments", "bad_data").contains(body.path("errorType").asText());
    }

    @Override
    public boolean support(String queryLanguage) {
        return StringUtils.hasText(queryLanguage) && queryLanguage.equalsIgnoreCase(supportQueryLanguage);
    }

}
