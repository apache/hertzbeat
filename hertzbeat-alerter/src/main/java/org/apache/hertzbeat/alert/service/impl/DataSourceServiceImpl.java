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

package org.apache.hertzbeat.alert.service.impl;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import lombok.Getter;
import lombok.Setter;
import lombok.extern.slf4j.Slf4j;
import org.antlr.v4.runtime.BaseErrorListener;
import org.antlr.v4.runtime.CharStreams;
import org.antlr.v4.runtime.CommonTokenStream;
import org.antlr.v4.runtime.RecognitionException;
import org.antlr.v4.runtime.Recognizer;
import org.antlr.v4.runtime.Token;
import org.antlr.v4.runtime.tree.ParseTree;
import org.apache.hertzbeat.alert.expr.AlertExpressionEvalVisitor;
import org.apache.hertzbeat.alert.expr.AlertExpressionLexer;
import org.apache.hertzbeat.alert.expr.AlertExpressionParser;
import org.apache.hertzbeat.alert.service.DataSourceService;
import org.apache.hertzbeat.alert.service.MetricWindowReader;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.common.support.valid.SqlSecurityException;
import org.apache.hertzbeat.common.support.valid.SqlSecurityValidator;
import org.apache.hertzbeat.common.util.ResourceBundleUtil;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.db.QueryExecutor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.ResourceBundle;
import java.util.Set;
import java.util.concurrent.TimeUnit;

/**
 * datasource service
 */
@Service
@Slf4j
public class DataSourceServiceImpl implements DataSourceService {

    /**
     * Default allowed tables for SQL queries.
     */
    private static final List<String> LOG_ALLOWED_TABLES = List.of(WarehouseConstants.LOG_TABLE_NAME);

    private static final List<String> TRACE_ALLOWED_TABLES = List.of("hertzbeat_apm_red_v2_1m", WarehouseConstants.TRACE_TABLE_NAME);

    private static final String PREVIEW_QUERY_EXECUTION_FAILED = "Preview query execution failed";

    /**
     * The policy for an alert expression is read only within the configured database. Metric
     * tables are created per metric on demand, so an exact table whitelist would reject every
     * legitimate metric query.
     */
    private static final SqlSecurityValidator EXPRESSION_SQL_VALIDATOR = SqlSecurityValidator.selectOnly();

    protected ResourceBundle bundle = ResourceBundleUtil.getBundle("alerter");

    @Setter
    private List<QueryExecutor> executors;

    @Autowired(required = false)
    private MetricWindowReader windowReader;

    @Autowired(required = false)
    private RollingPromqlThreshold rollingThreshold;

    private final SqlSecurityValidator logSqlSecurityValidator;

    private final SqlSecurityValidator traceSqlSecurityValidator;

    @Getter
    private final Cache<String, ParseTree> expressionCache = Caffeine.newBuilder()
            .maximumSize(256)
            .expireAfterAccess(1, TimeUnit.HOURS)
            .recordStats()
            .build();

    public DataSourceServiceImpl(@Autowired(required = false) List<QueryExecutor> executors) {
        this.executors = executors != null ? executors : Collections.emptyList();
        this.logSqlSecurityValidator = new SqlSecurityValidator(LOG_ALLOWED_TABLES);
        this.traceSqlSecurityValidator = new SqlSecurityValidator(TRACE_ALLOWED_TABLES);
    }

    @Override
    public void validateMetricExpression(String datasource, String expr, String provider) {
        if (MetricWindowReader.DATASOURCE.equals(datasource)) {
            windowReader(expr, provider).validate(expr, provider);
            return;
        }
        parsedExpression(expr, approvedThreshold(datasource, provider, expr));
        if (provider != null) {
            metricExecutor(datasource, provider);
        }
    }

    @Override
    public List<Map<String, Object>> calculate(String datasource, String expr) {
        return calculate(datasource, expr, null);
    }

    @Override
    public List<Map<String, Object>> calculate(String datasource, String expr, String provider) {
        return calculate(datasource, expr, provider, false);
    }

    @Override
    public List<Map<String, Object>> calculatePreview(String datasource, String expr) {
        return calculatePreview(datasource, expr, null);
    }

    @Override
    public List<Map<String, Object>> calculatePreview(String datasource, String expr, String provider) {
        return calculate(datasource, expr, provider, true);
    }

    private MetricWindowReader windowReader(String expr, String provider) {
        if (expr == null || expr.isBlank() || expr.length() > MAX_QUERY_LENGTH || windowReader == null
                || !MetricWindowReader.supports(provider)) {
            throw new AlertExpressionException("Native metric window or its provider is unavailable.");
        }
        return windowReader;
    }

    private QueryExecutor metricExecutor(String datasource, String provider) {
        if (provider != null) {
            if (!WarehouseConstants.PROMQL.equalsIgnoreCase(datasource)) {
                throw new AlertExpressionException("An explicit metric provider requires a PromQL datasource.");
            }
            return executors.stream().filter(e -> provider.equals(e.getDatasource()) && e.support(datasource))
                    .findFirst().orElseThrow(() -> new AlertExpressionException("Selected PromQL provider is unavailable."));
        }
        if (executors.isEmpty()) {
            throw new IllegalArgumentException(bundle.getString("alerter.datasource.executor.not.found"));
        }
        return executors.stream().filter(e -> e.support(datasource)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Unsupported datasource: " + datasource));
    }

    private List<Map<String, Object>> calculate(String datasource, String expr, String provider, boolean strict) {
        if (MetricWindowReader.DATASOURCE.equals(datasource)) {
            var route = TelemetrySourceContext.capture();
            String owner = route == null ? AuthTokenRequestContext.currentAuthenticatedWorkspaceId() : route.workspaceId();
            var reader = windowReader(expr, provider);
            return strict ? reader.read(owner, expr, provider) : reader.readScheduled(owner, expr, provider);
        }
        String thresholdQuery = approvedThreshold(datasource, provider, expr);
        ParseTree tree = parsedExpression(expr, thresholdQuery);
        QueryExecutor executor = guardSql(new AlertQueryBudgetExecutor(metricExecutor(datasource, provider), thresholdQuery), EXPRESSION_SQL_VALIDATOR);
        try {
            AlertExpressionEvalVisitor visitor;
            if (strict) {
                visitor = new AlertExpressionEvalVisitor(executor::executePreview);
            } else if (provider != null) {
                visitor = new AlertExpressionEvalVisitor(executor::executeStrict);
            } else {
                visitor = new AlertExpressionEvalVisitor(executor::execute);
            }
            return visitor.visit(tree);
        } catch (AlertExpressionException ae) {
            if (strict) {
                log.warn("Alert preview calculation rejected for datasource {}", datasource);
                throw new AlertExpressionException(PREVIEW_QUERY_EXECUTION_FAILED);
            }
            log.error("Calculate query parse error, datasource: {}, expr: {}, msg: {}", datasource, expr, ae.getMessage(), ae);
            throw ae;
        } catch (Exception e) {
            if (strict) {
                log.warn("Alert preview calculation execution failed for datasource {}", datasource);
                throw new AlertExpressionException(PREVIEW_QUERY_EXECUTION_FAILED);
            }
            log.error("Error executing query on datasource {}: {}", datasource, e.getMessage());
            throw new RuntimeException("Query execution failed", e);
        }
    }

    @Override
    public List<Map<String, Object>> query(String datasource, String expr) {
        return query(datasource, expr, null);
    }

    @Override
    public List<Map<String, Object>> query(String datasource, String expr, String alertType) {
        return query(datasource, expr, alertType, false);
    }

    @Override
    public List<Map<String, Object>> queryPreview(String datasource, String expr, String alertType) {
        return query(datasource, expr, alertType, true);
    }

    private List<Map<String, Object>> query(String datasource, String expr, String alertType, boolean strict) {
        if (!StringUtils.hasText(expr)) {
            throw new IllegalArgumentException("Empty expression");
        }
        AlertQueryBudgetExecutor.validateInput(expr);
        if (executors == null || executors.isEmpty()) {
            throw new IllegalArgumentException(bundle.getString("alerter.datasource.executor.not.found"));
        }
        QueryExecutor executor = executors.stream().filter(e -> e.support(datasource)).findFirst().orElse(null);

        if (executor == null) {
            throw new IllegalArgumentException("Unsupported datasource: " + datasource);
        }
        expr = normalizeWhitespace(expr);

        // SQL security validation for SQL-based datasources
        if (isSqlDatasource(datasource)) {
            validateSqlSecurity(expr, alertType);
        }

        try {
            QueryExecutor budgetExecutor = new AlertQueryBudgetExecutor(executor);
            QueryExecutor guardedExecutor = strict && executor.support(WarehouseConstants.SQL)
                    ? new SqlValidatingQueryExecutor(budgetExecutor, sqlSecurityValidator(alertType), this::limitPreviewSql)
                    : guardSql(budgetExecutor, sqlSecurityValidator(alertType));
            return strict ? guardedExecutor.executePreview(expr) : guardedExecutor.execute(expr);
        } catch (AlertExpressionException ae) {
            // A statement the policy rejected, whose message names the part it broke.
            throw ae;
        } catch (Exception e) {
            if (strict) {
                log.warn("Alert preview query execution failed for datasource {}", datasource);
                throw new AlertExpressionException(PREVIEW_QUERY_EXECUTION_FAILED);
            }
            log.error("Error executing query on datasource {}: {}", datasource, e.getMessage());
            throw new AlertExpressionException(e.getMessage());
        }
    }

    private String limitPreviewSql(String sql) {
        String boundedSql = sql.stripTrailing();
        if (boundedSql.endsWith(";")) {
            boundedSql = boundedSql.substring(0, boundedSql.length() - 1).stripTrailing();
        }
        return "SELECT * FROM (" + boundedSql + ") AS hertzbeat_preview LIMIT "
                + CommonConstants.ALERT_PREVIEW_RESULT_LIMIT;
    }

    /**
     * Wraps an executor that speaks sql so that nothing runs on it unvalidated.
     *
     * <p>The decision is made from the executor rather than from the datasource string the
     * caller passed, because the executor is what actually holds the database credentials.
     * A datasource that does not speak sql is handed back untouched: a promql endpoint takes
     * a query string, not a statement, and running it through a sql parser would only reject
     * valid promql.
     * @param executor Executor chosen for this datasource
     * @param validator Policy to enforce, read only for expressions and whitelisting for raw log queries
     * @return The executor, guarded when it speaks sql
     */
    private boolean isSqlDatasource(String datasource) {
        return datasource != null && datasource.equalsIgnoreCase(WarehouseConstants.SQL);
    }

    /**
     * Validate SQL statement for security
     */
    private void validateSqlSecurity(String sql, String alertType) {
        try {
            sqlSecurityValidator(alertType).validate(sql);
        } catch (SqlSecurityException e) {
            log.warn("SQL security validation failed: {}", e.getMessage());
            throw new AlertExpressionException("SQL security validation failed: " + e.getMessage());
        }
    }

    private QueryExecutor guardSql(QueryExecutor executor, SqlSecurityValidator validator) {
        if (!executor.support(WarehouseConstants.SQL)) {
            return executor;
        }
        return new SqlValidatingQueryExecutor(executor, validator);
    }

    private SqlSecurityValidator sqlSecurityValidator(String alertType) {
        if (CommonConstants.TRACE_ALERT_THRESHOLD_TYPE_PERIODIC.equals(alertType)) {
            return traceSqlSecurityValidator;
        }
        return logSqlSecurityValidator;
    }

    private String approvedThreshold(String datasource, String provider, String expr) {
        return rollingThreshold == null ? null : rollingThreshold.approvedQuery(datasource, provider, expr);
    }

    private ParseTree parsedExpression(String expr, String approvedThresholdQuery) {
        if (!StringUtils.hasText(expr)) {
            throw new IllegalArgumentException("Empty expression");
        }
        if (approvedThresholdQuery == null) {
            AlertQueryBudgetExecutor.validateInput(expr);
        }
        return expressionCache.get(normalizeWhitespace(expr), this::parse);
    }

    private ParseTree parse(String expr) {
        BaseErrorListener rejectInvalid = new BaseErrorListener() {
            @Override
            public void syntaxError(Recognizer<?, ?> recognizer, Object symbol, int line, int position,
                                    String message, RecognitionException cause) {
                throw new AlertExpressionException(bundle.getString("alerter.calculate.parse.error"));
            }
        };
        AlertExpressionLexer lexer = new AlertExpressionLexer(CharStreams.fromString(expr));
        lexer.removeErrorListeners();
        lexer.addErrorListener(rejectInvalid);
        CommonTokenStream tokens = new CommonTokenStream(lexer);
        AlertExpressionParser parser = new AlertExpressionParser(tokens);
        parser.removeErrorListeners();
        parser.addErrorListener(rejectInvalid);
        ParseTree tree = parser.expression();
        for (Token token : tokens.getTokens()) {
            int type = token.getType();
            if ((type == AlertExpressionLexer.NUMBER || type == AlertExpressionLexer.FLOAT || type == AlertExpressionLexer.SCIENTIFIC_NUMBER)
                    && !Double.isFinite(Double.parseDouble(token.getText()))) {
                throw new AlertExpressionException("Alert numeric literals must be finite.");
            }
        }
        return tree;
    }

    private static String normalizeWhitespace(String expr) {
        StringBuilder normalized = new StringBuilder(expr.length());
        int length = expr.length();
        int i = 0;
        while (i < length) {
            char current = expr.charAt(i);
            if (isExpressionWhitespace(current)) {
                normalized.append(' ');
                i++;
                while (i < length && isExpressionWhitespace(expr.charAt(i))) {
                    i++;
                }
                continue;
            }
            if (current == '\'' || current == '"') {
                i = appendQuotedLiteral(expr, i, normalized);
                continue;
            }
            if (current == '/' && i + 1 < length) {
                char next = expr.charAt(i + 1);
                if (next == '/') {
                    i = appendLineComment(expr, i, normalized);
                    continue;
                }
                if (next == '*') {
                    i = appendBlockComment(expr, i, normalized);
                    continue;
                }
            }
            if (current == '-' && i + 1 < length && expr.charAt(i + 1) == '-') {
                i = appendLineComment(expr, i, normalized);
                continue;
            }
            normalized.append(current);
            i++;
        }
        return normalized.toString();
    }

    private static int appendQuotedLiteral(String expr, int start, StringBuilder normalized) {
        char quote = expr.charAt(start);
        int length = expr.length();
        int i = start + 1;
        normalized.append(quote);
        while (i < length) {
            char current = expr.charAt(i);
            normalized.append(current);
            i++;
            if (current == '\\' && i < length) {
                normalized.append(expr.charAt(i));
                i++;
                continue;
            }
            if (current == quote) {
                if (i < length && expr.charAt(i) == quote) {
                    normalized.append(expr.charAt(i));
                    i++;
                    continue;
                }
                break;
            }
        }
        return i;
    }

    private static int appendLineComment(String expr, int start, StringBuilder normalized) {
        int length = expr.length();
        int i = start;
        while (i < length) {
            char current = expr.charAt(i);
            normalized.append(current);
            i++;
            if (current == '\n') {
                break;
            }
        }
        return i;
    }

    private static int appendBlockComment(String expr, int start, StringBuilder normalized) {
        int length = expr.length();
        int i = start;
        while (i < length) {
            char current = expr.charAt(i);
            normalized.append(current);
            i++;
            if (current == '*' && i < length && expr.charAt(i) == '/') {
                normalized.append('/');
                i++;
                break;
            }
        }
        return i;
    }

    private static boolean isExpressionWhitespace(char c) {
        return c == ' ' || c == '\t' || c == '\n' || c == '\u000B' || c == '\f' || c == '\r';
    }

    @Override
    public Map<String, Object> getAvailableExecutors() {
        boolean hasSqlExecutor = false;
        Set<String> availableExecutors = new HashSet<>();
        Set<String> promqlExecutors = new HashSet<>();
        Set<String> windowProviders = new HashSet<>();

        if (executors != null) {
            for (QueryExecutor executor : executors) {
                String datasource = executor.getDatasource();
                availableExecutors.add(datasource);

                // Check if executor supports promql
                if (executor.support(WarehouseConstants.PROMQL)) {
                    promqlExecutors.add(datasource);
                    if (windowReader != null && WarehouseConstants.GREPTIME_PROMQL.equals(datasource)) {
                        windowProviders.add(datasource);
                    }
                }
                // Check if executor supports sql
                if (executor.support(WarehouseConstants.SQL)) {
                    hasSqlExecutor = true;
                    if (windowReader != null && MetricWindowReader.ROLLUP_PROVIDER.equalsIgnoreCase(datasource)) {
                        windowProviders.add(MetricWindowReader.ROLLUP_PROVIDER);
                    }
                }
            }
        }

        Map<String, Object> result = new java.util.HashMap<>(8);
        result.put("hasPromqlExecutor", !promqlExecutors.isEmpty());
        result.put("promqlExecutors", promqlExecutors);
        result.put("metricWindowProviders", windowProviders);
        result.put("hasSqlExecutor", hasSqlExecutor);
        result.put("availableExecutors", availableExecutors);

        return result;
    }
}
