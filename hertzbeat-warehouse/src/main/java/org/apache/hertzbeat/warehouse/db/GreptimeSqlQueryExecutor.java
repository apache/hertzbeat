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

import org.apache.hertzbeat.common.entity.dto.query.DatasourceQuery;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.common.constants.NetworkConstants;
import org.apache.hertzbeat.common.constants.SignConstants;
import org.apache.hertzbeat.common.util.Base64Util;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeSqlQueryContent;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeNativeLogs;
import org.springframework.web.client.HttpClientErrorException;
import tools.jackson.databind.json.JsonMapper;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpEntity;
import org.springframework.http.MediaType;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriUtils;

/**
 * query executor for GreptimeDB SQL
 */
@Slf4j
@Component("greptimeSqlQueryExecutor")
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
public class GreptimeSqlQueryExecutor implements QueryExecutor {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String QUERY_PATH = "/v1/sql";
    private static final String DATASOURCE = "Greptime-sql";

    private final RestTemplate restTemplate;
    private final GreptimeProperties greptimeProperties;
    private final GreptimeQueryGuard queryGuard;


    public GreptimeSqlQueryExecutor(GreptimeProperties greptimeProperties,
                                    @Qualifier(WarehouseConstants.GREPTIME_QUERY_REST_TEMPLATE)
                                    RestTemplate restTemplate,
                                    GreptimeQueryGuard queryGuard) {
        this.restTemplate = restTemplate;
        this.greptimeProperties = Objects.requireNonNull(greptimeProperties);
        this.queryGuard = queryGuard;
    }

    @Override
    public DatasourceQueryData query(DatasourceQuery datasourceQuery) {
        return null;
    }

    @Override
    public boolean support(String queryLanguage) {
        return StringUtils.hasText(queryLanguage) && queryLanguage.equalsIgnoreCase(WarehouseConstants.SQL);
    }

    @Override
    public List<Map<String, Object>> execute(String queryString) {
        return executeGuarded(queryString, false);
    }

    /**
     * Executes a read query and rejects malformed or unsuccessful Greptime responses.
     *
     * <p>This strict path is intended for callers that must distinguish a valid empty result from a
     * storage/query failure. The existing {@link #execute(String)} behavior remains unchanged for
     * compatibility with current warehouse consumers.</p>
     *
     * @param queryString SQL read query
     * @return mapped result rows, possibly empty for a valid query with no rows
     */
    public List<Map<String, Object>> executeStrict(String queryString) {
        return executeGuarded(queryString, true);
    }

    /** Discovers table names only when the response schema is verifiable, including an empty database. */
    public List<Map<String, Object>> discoverTables() {
        return queryGuard.execute(() -> executeDirect("SHOW TABLES", true, true));
    }

    /** Prepares only the bounded managed-log projection; never exposes unguarded SQL to callers. */
    public org.apache.hertzbeat.common.observability.dto.log.PreparedLogGroupSelection prepareLogGroupSelection(
            org.apache.hertzbeat.common.observability.dto.log.LogGroupSelection selection) {
        Objects.requireNonNull(selection);
        return queryGuard.executeWithDeadline(deadline -> new GreptimeLogSelectionPreparation(
                sql -> executeDirect(sql, true), deadline).prepare(selection));
    }

    private List<Map<String, Object>> executeGuarded(String queryString, boolean strict) {
        if (isReadQuery(queryString)) {
            return queryGuard.execute(() -> executeDirect(queryString, strict));
        }
        return executeDirect(queryString, strict);
    }

    private List<Map<String, Object>> executeDirect(String queryString, boolean strict) {
        return executeDirect(queryString, strict, false);
    }

    private List<Map<String, Object>> executeDirect(String queryString, boolean strict, boolean tableDiscovery) {
        List<Map<String, Object>> results = new LinkedList<>();

        ResponseEntity<GreptimeSqlQueryContent> responseEntity = exchangeSql(queryString, GreptimeSqlQueryContent.class);

        if (responseEntity == null) {
            if (strict) {
                throw new IllegalStateException("GreptimeDB SQL query returned no HTTP response");
            }
            log.error("query metrics data from greptime failed. null response");
            return results;
        }

        if (responseEntity.getStatusCode().is2xxSuccessful()) {
            GreptimeSqlQueryContent responseBody = responseEntity.getBody();
            validateStrictResponse(responseBody, strict);
            // GreptimeDB SQL HTTP API may not return 'code' field in successful response
            // Check if output exists and is not empty
            if (responseBody != null && responseBody.getOutput() != null && !responseBody.getOutput().isEmpty()) {

                for (GreptimeSqlQueryContent.Output output : responseBody.getOutput()) {
                    validateStrictOutput(output, strict);
                    if (output != null && output.getRecords() != null && output.getRecords().getRows() != null) {
                        GreptimeSqlQueryContent.Output.Records.Schema schema = output.getRecords().getSchema();
                        List<List<Object>> rows = output.getRecords().getRows();
                        if (tableDiscovery) {
                            validateTableDiscoverySchema(schema);
                        }
                        validateStrictSchema(schema, rows, strict);

                        for (List<Object> row : rows) {
                            if (strict && row == null) {
                                throw new IllegalStateException("GreptimeDB SQL query returned a null row");
                            }
                            if (row == null) {
                                continue;
                            }
                            Map<String, Object> rowMap = new HashMap<>();
                            List<GreptimeSqlQueryContent.Output.Records.Schema.ColumnSchema> columnSchemas =
                                    schema == null ? null : schema.getColumnSchemas();
                            for (int i = 0; i < row.size(); i++) {
                                rowMap.put(columnName(columnSchemas, i), row.get(i));
                            }
                            results.add(rowMap);
                        }
                    }
                }
            }
            if (GreptimeMetricReads.observing() && isReadQuery(queryString) && (strict || acknowledgedRead(responseBody))) {
                GreptimeMetricReads.accepted(this, queryString);
            }
        } else {
            if (strict) {
                throw new IllegalStateException("GreptimeDB SQL query returned an unsuccessful HTTP status");
            }
            log.error("query metrics data from greptime failed. {}", responseEntity);
        }
        return results;
    }

    private boolean acknowledgedRead(GreptimeSqlQueryContent body) {
        try {
            validateStrictResponse(body, true);
            for (var output : body.getOutput()) {
                validateStrictOutput(output, true);
                var records = output.getRecords();
                validateStrictSchema(records.getSchema(), records.getRows(), true);
                if (records.getRows().stream().anyMatch(Objects::isNull)) {
                    return false;
                }
            }
            return true;
        } catch (IllegalStateException malformed) {
            return false;
        }
    }

    /** Validates a single mutation acknowledgement, including successful zero-row deletions. */
    public long executeMutationStrict(String sql) {
        ResponseEntity<GreptimeSqlMutationResponse> response = exchangeSql(sql, GreptimeSqlMutationResponse.class);
        if (response == null || !response.getStatusCode().is2xxSuccessful() || response.getBody() == null) {
            throw new IllegalStateException("GreptimeDB SQL mutation returned no successful HTTP acknowledgement");
        }
        return response.getBody().affectedRows();
    }

    private <T> ResponseEntity<T> exchangeSql(String queryString, Class<T> responseType) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_FORM_URLENCODED);
        headers.setAccept(List.of(MediaType.APPLICATION_JSON));
        String username = trimmed(greptimeProperties.username());
        String password = trimmed(greptimeProperties.password());
        if (StringUtils.hasText(username) && StringUtils.hasText(password)) {
            String authStr = username + ":" + password;
            String encodedAuth = Base64Util.encode(authStr);
            headers.add(HttpHeaders.AUTHORIZATION, NetworkConstants.BASIC + SignConstants.BLANK + encodedAuth);
        }

        String requestBody = "sql=" + URLEncoder.encode(queryString, StandardCharsets.UTF_8);
        HttpEntity<String> httpEntity = new HttpEntity<>(requestBody, headers);

        String url = sqlEndpoint(greptimeProperties.httpEndpoint());
        String database = trimmed(TelemetrySourceContext.database(greptimeProperties.database()));
        if (StringUtils.hasText(database)) {
            url += "?db=" + UriUtils.encodeQueryParam(database, StandardCharsets.UTF_8);
        }

        try {
            return restTemplate.exchange(url,
                    HttpMethod.POST, httpEntity, responseType);
        } catch (HttpClientErrorException failure) {
            boolean nativeLogRead = queryString.contains(GreptimeNativeLogs.SOURCE) || queryString.startsWith(
                    "SELECT MAX(timestamp) AS last_received_at FROM " + WarehouseConstants.LOG_TABLE_NAME + " WHERE ");
            if (nativeLogRead && isReadQuery(queryString) && failure.getStatusCode().value() == 400) {
                var error = JSON.readTree(failure.getResponseBodyAsString());
                if (error != null && error.path("code").asInt(0) == 4001
                        && error.path("error").asString("").endsWith("." + WarehouseConstants.LOG_TABLE_NAME)) {
                    String emptySql = GreptimeNativeLogs.beforeFirstRecord(queryString);
                    return restTemplate.exchange(url, HttpMethod.POST, new HttpEntity<>(
                            "sql=" + URLEncoder.encode(emptySql, StandardCharsets.UTF_8), headers), responseType);
                }
            }
            throw failure;
        } catch (Exception e) {
            log.error("Exception occurred while querying GreptimeDB SQL: {}", e.getMessage(), e);
            throw new RuntimeException("Failed to execute GreptimeDB SQL query", e);
        }

    }

    private void validateTableDiscoverySchema(GreptimeSqlQueryContent.Output.Records.Schema schema) {
        if (schema == null || schema.getColumnSchemas() == null || schema.getColumnSchemas().size() != 1) {
            throw new IllegalStateException("GreptimeDB table discovery returned an unverifiable schema");
        }
        GreptimeSqlQueryContent.Output.Records.Schema.ColumnSchema column = schema.getColumnSchemas().getFirst();
        if (column == null || !StringUtils.hasText(column.getName()) || !"String".equals(column.getDataType())) {
            throw new IllegalStateException("GreptimeDB table discovery requires a named String column");
        }
    }

    private void validateStrictResponse(GreptimeSqlQueryContent responseBody, boolean strict) {
        if (!strict) {
            return;
        }
        if (responseBody == null) {
            throw new IllegalStateException("GreptimeDB SQL query returned no response body");
        }
        if (responseBody.getCode() != null && responseBody.getCode() != 0) {
            throw new IllegalStateException("GreptimeDB SQL query returned an error code");
        }
        if (responseBody.getOutput() == null || responseBody.getOutput().isEmpty()) {
            throw new IllegalStateException("GreptimeDB SQL query returned no output");
        }
    }

    private void validateStrictOutput(GreptimeSqlQueryContent.Output output, boolean strict) {
        if (!strict) {
            return;
        }
        if (output == null || output.getRecords() == null || output.getRecords().getRows() == null) {
            throw new IllegalStateException("GreptimeDB SQL query returned malformed output");
        }
    }

    private void validateStrictSchema(
            GreptimeSqlQueryContent.Output.Records.Schema schema,
            List<List<Object>> rows,
            boolean strict) {
        if (!strict || rows.isEmpty()) {
            return;
        }
        if (schema == null || schema.getColumnSchemas() == null) {
            throw new IllegalStateException("GreptimeDB SQL query returned no schema for nonempty rows");
        }
        List<GreptimeSqlQueryContent.Output.Records.Schema.ColumnSchema> columns = schema.getColumnSchemas();
        Set<String> names = new HashSet<>();
        int maximumRowSize = 0;
        for (List<Object> row : rows) {
            if (row != null) {
                maximumRowSize = Math.max(maximumRowSize, row.size());
            }
        }
        if (columns.size() < maximumRowSize) {
            throw new IllegalStateException("GreptimeDB SQL query schema does not cover every row value");
        }
        for (int index = 0; index < maximumRowSize; index++) {
            GreptimeSqlQueryContent.Output.Records.Schema.ColumnSchema column = columns.get(index);
            if (column == null || !StringUtils.hasText(column.getName())) {
                throw new IllegalStateException("GreptimeDB SQL query returned an unnamed column");
            }
            if (!names.add(column.getName().trim().toLowerCase(Locale.ROOT))) {
                throw new IllegalStateException("GreptimeDB SQL query returned duplicate column names");
            }
        }
    }

    private boolean isReadQuery(String queryString) {
        if (!StringUtils.hasText(queryString)) {
            return false;
        }
        String normalized = queryString.stripLeading().toUpperCase(Locale.ROOT);
        int commandEnd = 0;
        while (commandEnd < normalized.length() && Character.isLetter(normalized.charAt(commandEnd))) {
            commandEnd++;
        }
        String command = normalized.substring(0, commandEnd);
        return switch (command) {
            case "SELECT", "WITH", "SHOW", "DESCRIBE", "DESC", "EXPLAIN" -> true;
            default -> false;
        };
    }

    @Override
    public String getDatasource() {
        return DATASOURCE;
    }

    private static String sqlEndpoint(String httpEndpoint) {
        String endpoint = stripTrailingSlashes(trimmed(httpEndpoint));
        return endpoint + QUERY_PATH;
    }

    private static String trimmed(String value) {
        return StringUtils.trimWhitespace(value);
    }

    private static String stripTrailingSlashes(String value) {
        if (!StringUtils.hasText(value)) {
            return "";
        }
        int end = value.length();
        while (end > 0 && value.charAt(end - 1) == '/') {
            end--;
        }
        return value.substring(0, end);
    }

    private static String columnName(
            List<GreptimeSqlQueryContent.Output.Records.Schema.ColumnSchema> columnSchemas, int index) {
        if (columnSchemas == null || index >= columnSchemas.size()) {
            return "col_" + index;
        }
        GreptimeSqlQueryContent.Output.Records.Schema.ColumnSchema columnSchema = columnSchemas.get(index);
        if (columnSchema == null || !StringUtils.hasText(columnSchema.getName())) {
            return "col_" + index;
        }
        return columnSchema.getName();
    }
}
