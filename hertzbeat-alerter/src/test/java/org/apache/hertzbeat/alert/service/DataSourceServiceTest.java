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

package org.apache.hertzbeat.alert.service;

import com.github.benmanes.caffeine.cache.Cache;
import org.antlr.v4.runtime.tree.ParseTree;
import org.apache.hertzbeat.alert.service.impl.DataSourceServiceImpl;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.warehouse.db.QueryExecutor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.apache.hertzbeat.common.constants.CommonConstants.LOG_ALERT_THRESHOLD_TYPE_PERIODIC;
import static org.apache.hertzbeat.common.constants.CommonConstants.TRACE_ALERT_THRESHOLD_TYPE_PERIODIC;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * test case for {@link DataSourceService}
 */
class DataSourceServiceTest {

    private DataSourceServiceImpl dataSourceService;

    @BeforeEach
    void setUp() {
        dataSourceService = new DataSourceServiceImpl(null);
    }

    @Test
    void advertisesOnlyTheNamedProvidersThatAcceptPromql() {
        QueryExecutor timeseries = Mockito.mock(QueryExecutor.class);
        when(timeseries.getDatasource()).thenReturn("timeseries");
        when(timeseries.support("promql")).thenReturn(true);
        QueryExecutor database = Mockito.mock(QueryExecutor.class);
        when(database.getDatasource()).thenReturn("database");
        when(database.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(database, timeseries));

        Map<String, Object> status = dataSourceService.getAvailableExecutors();
        assertEquals(Set.of("timeseries"), status.get("promqlExecutors"));
        assertEquals(Set.of("database", "timeseries"), status.get("availableExecutors"));
        assertEquals(true, status.get("hasSqlExecutor"));
        assertEquals(true, status.get("hasPromqlExecutor"));
    }

    @Test
    void calculate1() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total > 150");
        assertEquals(2, result.size());
        assertNull(result.get(0).get("__value__"));
        assertEquals(200.0, result.get(1).get("__value__"));
    }

    @Test
    void calculatePreviewPreservesExecutorFailure() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("promql")).thenReturn(true);
        when(mockExecutor.execute(anyString())).thenReturn(List.of());
        when(mockExecutor.executePreview(anyString())).thenThrow(new IllegalStateException("preview backend unavailable"));
        dataSourceService.setExecutors(List.of(mockExecutor));

        AlertExpressionException exception = assertThrows(AlertExpressionException.class,
                () -> dataSourceService.calculatePreview("promql", "node_cpu_seconds_total > 80"));
        assertEquals("Preview query execution failed", exception.getMessage());
    }

    @Test
    void queryPreviewReturnsSafeFailureWithoutExecutorDetails() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        when(mockExecutor.execute(anyString())).thenReturn(List.of());
        when(mockExecutor.executePreview(anyString()))
                .thenThrow(new IllegalStateException("private backend host and query details"));
        dataSourceService.setExecutors(List.of(mockExecutor));

        AlertExpressionException exception = assertThrows(AlertExpressionException.class,
                () -> dataSourceService.queryPreview(
                        "sql", "SELECT * FROM hertzbeat_otlp_logs", LOG_ALERT_THRESHOLD_TYPE_PERIODIC));

        assertEquals("Preview query execution failed", exception.getMessage());
    }

    @Test
    void queryPreviewWrapsValidatedSqlWithAnOuterLimit() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        when(mockExecutor.executePreview(anyString())).thenReturn(List.of());
        dataSourceService.setExecutors(List.of(mockExecutor));

        dataSourceService.queryPreview(
                "sql", "SELECT * FROM hertzbeat_otlp_logs LIMIT 10; ", LOG_ALERT_THRESHOLD_TYPE_PERIODIC);

        verify(mockExecutor).executePreview(
                "SELECT * FROM (SELECT * FROM hertzbeat_otlp_logs LIMIT 10) AS hertzbeat_preview LIMIT 100");
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void queryPreviewRejectsUnsafeSqlBeforeStrictExecution() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.queryPreview(
                        "sql", "DROP TABLE hertzbeat_otlp_logs", LOG_ALERT_THRESHOLD_TYPE_PERIODIC));

        verify(mockExecutor, never()).executePreview(anyString());
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void queryPreviewRejectsUserSubqueriesBeforeServerWrapping() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.queryPreview("sql",
                        "SELECT * FROM (SELECT * FROM hertzbeat_otlp_logs) AS input", LOG_ALERT_THRESHOLD_TYPE_PERIODIC));
        verify(mockExecutor, never()).executePreview(anyString());
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void queryPreviewEnforcesRowBudgetWithoutFallingBackToRegularExecution() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("promql")).thenReturn(true);
        when(mockExecutor.executePreview(anyString())).thenReturn(
                java.util.Collections.nCopies(1001, Map.of("__value__", 1)));
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.queryPreview("promql", "metric_name", null));
        verify(mockExecutor).executePreview("metric_name");
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void queryLeavesRegularSqlUnwrapped() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        when(mockExecutor.execute(anyString())).thenReturn(List.of());
        dataSourceService.setExecutors(List.of(mockExecutor));

        dataSourceService.query(
                "sql", "SELECT * FROM hertzbeat_otlp_logs LIMIT 10;", LOG_ALERT_THRESHOLD_TYPE_PERIODIC);

        verify(mockExecutor).execute("SELECT * FROM hertzbeat_otlp_logs LIMIT 10;");
        verify(mockExecutor, never()).executePreview(anyString());
    }

    @Test
    void calculatePreservesWhitespaceInsideSqlStringLiterals() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        when(mockExecutor.execute(anyString())).thenReturn(List.of());
        dataSourceService.setExecutors(List.of(mockExecutor));

        dataSourceService.calculate("sql", "SELECT  'a  b'  AS v");
        dataSourceService.calculate("sql", "SELECT 'a\tb' AS v");

        verify(mockExecutor).execute("SELECT 'a  b' AS v");
        verify(mockExecutor).execute("SELECT 'a\tb' AS v");
    }

    @Test
    void queryPreviewPreservesWhitespaceInsideSqlStringLiterals() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        when(mockExecutor.executePreview(anyString())).thenReturn(List.of());
        dataSourceService.setExecutors(List.of(mockExecutor));

        dataSourceService.queryPreview(
                "sql", "SELECT   'a  b' AS v", LOG_ALERT_THRESHOLD_TYPE_PERIODIC);

        verify(mockExecutor).executePreview(
                "SELECT * FROM (SELECT 'a  b' AS v) AS hertzbeat_preview LIMIT 100");
    }

    @Test
    void calculate2() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total <= 100");
        assertEquals(2, result.size());
        assertEquals(100.0, result.get(0).get("__value__"));
        assertNull(result.get(1).get("__value__"));
    }

    @Test
    void calculate3() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total >= 200");
        assertEquals(2, result.size());
        assertNull(result.get(0).get("__value__"));
        assertEquals(200.0, result.get(1).get("__value__"));
    }

    @Test
    void calculate4() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total > 250");
        assertEquals(2, result.size());
        assertNull(result.get(0).get("__value__"));
        assertNull(result.get(1).get("__value__"));
    }

    @Test
    void calculate5() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total < 100");
        assertEquals(2, result.size());
        assertNull(result.get(0).get("__value__"));
        assertNull(result.get(1).get("__value__"));
    }

    @Test
    void calculate6() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total > 200");
        assertEquals(2, result.size());
        assertNull(result.get(0).get("__value__"));
        assertNull(result.get(1).get("__value__"));
    }

    @Test
    void calculate7() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "(node_cpu_seconds_total <= 100)");
        assertEquals(2, result.size());
        assertEquals(100.0, result.get(0).get("__value__"));
        assertNull(result.get(1).get("__value__"));
    }

    @Test
    void calculate8() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total{mode=\"user\"}[4m] <= 100");
        assertEquals(2, result.size());
        assertEquals(100.0, result.get(0).get("__value__"));
        assertNull(result.get(1).get("__value__"));
    }

    @Test
    void calculate9() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total{mode=\"user\"} == 100");
        assertEquals(2, result.size());
        assertEquals(100.0, result.get(0).get("__value__"));
        assertNull(result.get(1).get("__value__"));
    }

    @Test
    void calculate10() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total{mode=\"user\"} != 100");
        assertEquals(2, result.size());
        assertNull(result.get(0).get("__value__"));
        assertEquals(200.0, result.get(1).get("__value__"));
    }

    @Test
    void calculate11() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total{mode=\"user\"} > 50 and node_cpu_seconds_total{mode=\"idle\"} < 120");
        assertEquals(1, result.size());
        assertEquals(100.0, result.get(0).get("__value__"));
    }

    @Test
    void calculate12() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "(node_cpu_seconds_total{mode=\"user\"} > 50) and (node_cpu_seconds_total{mode=\"idle\"} < 120)");
        assertEquals(1, result.size());
        assertEquals(100.0, result.get(0).get("__value__"));
    }

    @Test
    void calculate13() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total{mode=\"user\"} > 150 and node_cpu_seconds_total{mode=\"idle\"} < 220");
        assertEquals(1, result.size());
        assertEquals(200.0, result.get(0).get("__value__"));
    }

    @Test
    void calculate14() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "(node_cpu_seconds_total{mode=\"user\"} > 150) and (node_cpu_seconds_total{mode=\"idle\"} < 220)");
        assertEquals(1, result.size());
        assertEquals(200.0, result.get(0).get("__value__"));
    }

    @Test
    void calculate15() {
        List<Map<String, Object>> prometheusData1 = List.of(
                new HashMap<>(Map.of("__value__", 1))
        );
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute("count(node_cpu_seconds_total{mode=\"user\"} > 250)")).thenReturn(prometheusData1);
        Mockito.when(mockExecutor.execute("count(node_cpu_seconds_total{mode=\"idle\"} < 220 )")).thenReturn(new ArrayList<>());
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "count(node_cpu_seconds_total{mode=\"user\"} > 250) > 0 and count(node_cpu_seconds_total{mode=\"idle\"} < 220 ) > 0");
        assertEquals(0, result.size());
    }

    @Test
    void calculate16() {
        List<Map<String, Object>> prometheusData1 = List.of(
                new HashMap<>(Map.of("__value__", 1))
        );
        List<Map<String, Object>> prometheusData2 = List.of(
                new HashMap<>(Map.of("__value__", 1))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute("count(node_cpu_seconds_total{mode=\"user\"} > 250)")).thenReturn(prometheusData1);
        Mockito.when(mockExecutor.execute("count(node_cpu_seconds_total{mode=\"idle\"} < 220 )")).thenReturn(prometheusData2);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "count(node_cpu_seconds_total{mode=\"user\"} > 250) > 0 and count(node_cpu_seconds_total{mode=\"idle\"} < 220 ) > 0");
        assertEquals(1, result.size());
        assertNotNull(result.get(0).get("__value__"));
    }

    @Test
    void calculate17() {
        List<Map<String, Object>> prometheusData1 = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );
        List<Map<String, Object>> prometheusData2 = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute("node_cpu_seconds_total{mode=\"user\"}")).thenReturn(prometheusData1);
        Mockito.when(mockExecutor.execute("node_cpu_seconds_total{mode=\"idle\"}")).thenReturn(prometheusData2);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total{mode=\"user\"} > 150 or node_cpu_seconds_total{mode=\"idle\"} < 20");
        assertEquals(1, result.size());
        assertEquals(200.0, result.get(0).get("__value__"));
    }

    @Test
    void calculate18() {
        List<Map<String, Object>> prometheusData1 = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );
        List<Map<String, Object>> prometheusData2 = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute("node_cpu_seconds_total{mode=\"user\"}")).thenReturn(prometheusData1);
        Mockito.when(mockExecutor.execute("node_cpu_seconds_total{mode=\"idle\"}")).thenReturn(prometheusData2);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total{mode=\"user\"} > 250 or node_cpu_seconds_total{mode=\"idle\"} < 120");
        assertEquals(1, result.size());
        assertEquals(100.0, result.get(0).get("__value__"));
    }

    @Test
    void calculate19() {
        List<Map<String, Object>> prometheusData1 = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );
        List<Map<String, Object>> prometheusData2 = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute("node_cpu_seconds_total{mode=\"user\"}")).thenReturn(prometheusData1);
        Mockito.when(mockExecutor.execute("node_cpu_seconds_total{mode=\"idle\"}")).thenReturn(prometheusData2);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total{mode=\"user\"} > 250 or node_cpu_seconds_total{mode=\"idle\"} < 20");
        assertEquals(0, result.size());
    }

    @Test
    void calculate20() {
        List<Map<String, Object>> prometheusData1 = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );
        List<Map<String, Object>> prometheusData2 = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "key", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "book", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute("node_cpu_seconds_total{mode=\"user\"}")).thenReturn(prometheusData1);
        Mockito.when(mockExecutor.execute("node_cpu_seconds_total{mode=\"idle\"}")).thenReturn(prometheusData2);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total{mode=\"user\"} > 50 or node_cpu_seconds_total{mode=\"idle\"} < 320");
        assertEquals(4, result.size());
    }

    @Test
    void calculate21() {
        List<Map<String, Object>> prometheusData1 = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );
        List<Map<String, Object>> prometheusData2 = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "key", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "book", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute("node_cpu_seconds_total{mode=\"user\"}")).thenReturn(prometheusData1);
        Mockito.when(mockExecutor.execute("node_cpu_seconds_total{mode=\"idle\"}")).thenReturn(prometheusData2);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total{mode=\"user\"} > 50 unless node_cpu_seconds_total{mode=\"idle\"} < 320");
        assertEquals(2, result.size());
        assertEquals(100.0, result.get(0).get("__value__"));
    }

    @Test
    void calculate22() {
        List<Map<String, Object>> prometheusData1 = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );
        List<Map<String, Object>> prometheusData2 = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "key", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "book", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute("node_cpu_seconds_total{mode=\"user\"}")).thenReturn(prometheusData1);
        Mockito.when(mockExecutor.execute("node_cpu_seconds_total{mode=\"idle\"}")).thenReturn(prometheusData2);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total{mode=\"user\"} > 50 unless node_cpu_seconds_total{mode=\"idle\"} < 20");
        assertEquals(2, result.size());
        assertEquals(100.0, result.get(0).get("__value__"));
    }

    @Test
    void calculate23() {
        List<Map<String, Object>> prometheusData1 = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "instance", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );
        List<Map<String, Object>> prometheusData2 = List.of(
                new HashMap<>(Map.of("__value__", 100.0, "timestamp", 1343554, "key", "node1")),
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "book", "node2"))
        );

        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute("node_cpu_seconds_total{mode=\"user\"}")).thenReturn(prometheusData1);
        Mockito.when(mockExecutor.execute("node_cpu_seconds_total{mode=\"idle\"}")).thenReturn(prometheusData2);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total{mode=\"user\"} > 250 unless node_cpu_seconds_total{mode=\"idle\"} < 20");
        assertEquals(0, result.size());
    }

    @Test
    void calculate24() {
        List<Map<String, Object>> prometheusData = List.of();
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total > 150");
        assertEquals(0, result.size());
    }

    @Test
    void calculate25() {
        List<Map<String, Object>> prometheusData = List.of();
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total{mode=\"user\"} > 250 unless node_cpu_seconds_total{mode=\"idle\"} < 20");
        assertEquals(0, result.size());
    }

    @Test
    void calculate26() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.calculate("promql", "node_cpu_seconds_total > 150");
        assertEquals(1, result.size());
        assertEquals(200.0, result.get(0).get("__value__"));
    }

    @Test
    void expressionCacheShouldHitForSameExpression() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));
        String expr = "node_cpu_seconds_total > 50";
        Cache<String, ParseTree> expressionCache = dataSourceService.getExpressionCache();
        expressionCache.invalidateAll();
        long beforeHits = expressionCache.stats().hitCount();
        dataSourceService.calculate("promql", expr); //first execution miss cache
        dataSourceService.calculate("promql", expr); //second execution hits cache
        long actualHits = expressionCache.stats().hitCount() - beforeHits;
        assertEquals(1, actualHits, "expression cache should hit but miss");
    }

    @Test
    void tokenCacheShouldHitForSameExpression() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));
        String expr = "node_cpu_seconds_total > 50";
        Cache<String, ParseTree> expressionCache = dataSourceService.getExpressionCache();
        expressionCache.invalidateAll();
        long beforeHits = expressionCache.stats().hitCount();
        dataSourceService.calculate("promql", expr);
        dataSourceService.calculate("promql", expr);
        long actualHits = expressionCache.stats().hitCount() - beforeHits;
        assertEquals(1, actualHits, "expression cache should hit but miss");
    }

    @Test
    void expressCacheShouldNotHitForDifferentExpressions() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));
        dataSourceService.calculate("promql", "node_cpu_seconds_total > 50");
        Cache<String, ParseTree> expressionCache = dataSourceService.getExpressionCache();
        expressionCache.invalidateAll();
        String expr1 = "node_cpu_seconds_total > 30";
        String expr2 = "node_cpu_seconds_total > 50";
        long beforeHits = expressionCache.stats().hitCount();
        dataSourceService.calculate("promql", expr1);
        dataSourceService.calculate("promql", expr2);
        long actualHits = expressionCache.stats().hitCount() - beforeHits;
        assertEquals(0, actualHits, "expression cache should miss but hit");
    }

    @Test
    void tokenCacheShouldNotHitForDifferentExpressions() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));
        dataSourceService.calculate("promql", "node_cpu_seconds_total > 50");
        Cache<String, ParseTree> expressionCache = dataSourceService.getExpressionCache();
        expressionCache.invalidateAll();
        String expr1 = "node_cpu_seconds_total > 30";
        String expr2 = "node_cpu_seconds_total > 50";
        long beforeHits = expressionCache.stats().hitCount();
        dataSourceService.calculate("promql", expr1);
        dataSourceService.calculate("promql", expr2);
        long actualHits = expressionCache.stats().hitCount() - beforeHits;
        assertEquals(0, actualHits, "expression cache should miss but hit");
    }

    @Test
    void testAlertExpressionException() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>() {
                    {
                        put("exception", "none");
                        put("instance", "host.docker.internal:8989");
                        put("__value__", 1307);
                        put("method", "GET");
                        put("__name__", "http_server_requests_seconds_count");
                        put("__timestamp__", "1.750320922467E9");
                        put("error", "none");
                        put("job", "spring-boot-app");
                        put("uri", "/actuator/prometheus");
                        put("outcome", "SUCCESS");
                        put("status", "200");
                    }
                });
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support(eq("promql"))).thenReturn(true);
        when(mockExecutor.execute(eq("http_server_requests_seconds_count"))).thenReturn(prometheusData);

        dataSourceService.setExecutors(List.of(mockExecutor));
        List<Map<String, Object>> result = dataSourceService.calculate("promql", "http_server_requests_seconds_count > 10");
        assertNotNull(result);
        assertEquals(1307, result.get(0).get("__value__"));

        assertThrows(AlertExpressionException.class, () -> dataSourceService.calculate("promql", "http_server_requests_seconds_count{!@~!!#$%^&}"));
    }

    @Test
    void query1() {
        List<Map<String, Object>> sqlData = List.of(
                new HashMap<>(Map.of("count", 10, "severity_text", "ERROR"))
        );
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        when(mockExecutor.execute(anyString())).thenReturn(sqlData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        String validSql = "SELECT count(*) FROM hertzbeat_otlp_logs WHERE severity_text = 'ERROR'";
        List<Map<String, Object>> result = dataSourceService.query("sql", validSql);

        assertNotNull(result);
        assertEquals(1, result.size());
        verify(mockExecutor).execute(anyString());
    }

    @Test
    void query2() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("sql", "INSERT INTO hertzbeat_otlp_logs (body) VALUES ('test')"));
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void query3() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("sql", "DELETE FROM hertzbeat_otlp_logs WHERE id = 1"));
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void query4() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("sql", "UPDATE hertzbeat_otlp_logs SET body = 'hacked' WHERE id = 1"));
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void query5() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("sql", "DROP TABLE hertzbeat_otlp_logs"));
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void query6() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("sql", "SELECT * FROM hertzbeat_otlp_logs UNION SELECT * FROM users"));
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void query7() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("sql", "SELECT * FROM hertzbeat_otlp_logs WHERE id IN (SELECT id FROM other_table)"));
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void query8() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("sql", "SELECT * FROM users"));
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void query9() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("sql", "WITH cte AS (SELECT * FROM hertzbeat_otlp_logs) SELECT * FROM cte"));
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void query10() {
        List<Map<String, Object>> sqlData = List.of(
                new HashMap<>(Map.of("errorCount", 5))
        );
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        when(mockExecutor.execute(anyString())).thenReturn(sqlData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        String complexSql = "SELECT count(*) AS errorCount FROM hertzbeat_otlp_logs "
                + "WHERE `timestamp` >= NOW() AND severity_text = 'ERROR' "
                + "GROUP BY severity_text HAVING count(*) > 2 ORDER BY errorCount LIMIT 10";

        List<Map<String, Object>> result = dataSourceService.query("sql", complexSql);
        assertNotNull(result);
        verify(mockExecutor).execute(anyString());
    }

    @Test
    void query11() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 100.0))
        );
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("promql")).thenReturn(true);
        when(mockExecutor.execute(anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.query("promql", "node_cpu_seconds_total > 50");

        assertNotNull(result);
        verify(mockExecutor).execute(anyString());
    }

    @Test
    void query12() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("sql", "SELEC * FORM hertzbeat_otlp_logs"));
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void queryTraceScopeAllowsApmRollupAndRawTraceTables() {
        List<Map<String, Object>> sqlData = List.of(new HashMap<>(Map.of("__value__", 5)));
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        when(mockExecutor.execute(anyString())).thenReturn(sqlData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> rollupResult = dataSourceService.query("sql",
                "SELECT service_name, SUM(calls_total) AS __value__ FROM hertzbeat_apm_red_v2_1m "
                        + "WHERE time_window >= NOW() - INTERVAL '5 minutes' GROUP BY service_name",
                TRACE_ALERT_THRESHOLD_TYPE_PERIODIC);
        List<Map<String, Object>> rawTraceResult = dataSourceService.query("sql",
                "SELECT service_name, COUNT(*) AS __value__ FROM hertzbeat_otlp_traces "
                        + "WHERE `timestamp` >= NOW() - INTERVAL '5 minutes' GROUP BY service_name",
                TRACE_ALERT_THRESHOLD_TYPE_PERIODIC);

        assertEquals(1, rollupResult.size());
        assertEquals(1, rawTraceResult.size());
        verify(mockExecutor, Mockito.times(2)).execute(anyString());
    }

    @Test
    void queryTraceScopeAllowsRawTraceResourceFilters() {
        List<Map<String, Object>> sqlData = List.of(new HashMap<>(Map.of("__value__", 1)));
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        when(mockExecutor.execute(anyString())).thenReturn(sqlData);
        dataSourceService.setExecutors(List.of(mockExecutor));

        List<Map<String, Object>> result = dataSourceService.query("sql",
                "SELECT service_name, span_name AS operation, span_kind, COUNT(*) AS __value__ FROM hertzbeat_otlp_traces "
                        + "WHERE service_name = 'checkout' "
                        + "AND \"resource_attributes.service.version\" = '1.2.3' "
                        + "AND span_status_code IN ('STATUS_CODE_ERROR', 'ERROR') "
                        + "GROUP BY service_name, span_name, span_kind HAVING __value__ > 0",
                TRACE_ALERT_THRESHOLD_TYPE_PERIODIC);

        assertEquals(1, result.size());
        verify(mockExecutor).execute(anyString());
    }

    @Test
    void queryLogScopeRejectsTraceTables() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("sql", "SELECT * FROM hertzbeat_apm_red_v2_1m",
                        LOG_ALERT_THRESHOLD_TYPE_PERIODIC));
        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("sql", "SELECT * FROM hertzbeat_otlp_traces",
                        LOG_ALERT_THRESHOLD_TYPE_PERIODIC));
    }

    /**
     * The expression grammar offers three ways to reach the executor, and the datasource the
     * caller names is what picks that executor. So a statement written with the
     * {@code promql("...")} spelling still lands on the sql executor, with the server side
     * database credentials behind it, whenever the caller names the sql datasource: whether a
     * statement may run cannot be decided from the spelling.
     */
    @Test
    void calculateRejectsWritesWhateverSpellingTheyArrivedIn() {
        final QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.calculate("sql", "sql(\"drop table cpu\") > 0"));
        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.calculate("sql", "promql(\"drop table cpu\") > 0"));
        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.calculate("sql", "sql(\"select 1; drop table cpu\") > 0"));
        verify(mockExecutor, never()).execute(anyString());
    }

    /**
     * Only a datasource that speaks sql is guarded. A promql endpoint takes a query string
     * rather than a statement, so running it through a sql parser would reject valid promql
     * without denying an attacker anything.
     */
    @Test
    void calculateLeavesPromqlDatasourcesAlone() {
        final QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("promql")).thenReturn(true);
        when(mockExecutor.execute(anyString())).thenReturn(List.of(new HashMap<>(Map.of("__value__", 100.0))));
        dataSourceService.setExecutors(List.of(mockExecutor));

        final List<Map<String, Object>> result = dataSourceService.calculate(
                "promql", "promql(\"rate(http_requests_total[5m])\") > 70");

        assertEquals(1, result.size());
        verify(mockExecutor).execute("rate(http_requests_total[5m])");
    }

    /**
     * A read still has to run, including the GreptimeDB range query syntax that the sql
     * parser cannot read.
     */
    @Test
    void calculateStillRunsReadsOnSqlDatasources() {
        final QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        when(mockExecutor.execute(anyString())).thenReturn(List.of(new HashMap<>(Map.of("__value__", 100.0))));
        dataSourceService.setExecutors(List.of(mockExecutor));

        final String rangeQuery = "select avg(value) RANGE '10s' from cpu ALIGN '5s'";
        final List<Map<String, Object>> result =
                dataSourceService.calculate("sql", "sql(\"" + rangeQuery + "\") > 70");

        assertEquals(1, result.size());
        verify(mockExecutor).execute(rangeQuery);
    }

    @Test
    void rejectsQueriesThatExceedTheInputBudget() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("promql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        String oversized = "m".repeat(8193);
        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("promql", oversized));
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void queryDefaultScopeStillRejectsTraceTables() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("sql", "SELECT * FROM hertzbeat_apm_red_v2_1m"));
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void queryTraceScopeRejectsUnsafeSql() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("sql", "DROP TABLE hertzbeat_apm_red_v2_1m",
                        TRACE_ALERT_THRESHOLD_TYPE_PERIODIC));
        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("sql", "SELECT * FROM users",
                        TRACE_ALERT_THRESHOLD_TYPE_PERIODIC));
        verify(mockExecutor, never()).execute(anyString());
    }

    @Test
    void rejectsPromqlAndSqlRangesBeyondOneDay() {
        QueryExecutor promqlExecutor = Mockito.mock(QueryExecutor.class);
        when(promqlExecutor.support("promql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(promqlExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("promql", "rate(http_requests_total[2d])"));
        verify(promqlExecutor, never()).execute(anyString());

        QueryExecutor sqlExecutor = Mockito.mock(QueryExecutor.class);
        when(sqlExecutor.support("sql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(sqlExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.calculate(
                        "sql", "sql(\"select avg(value) RANGE '2d' from cpu ALIGN '5m'\") > 1"));
        verify(sqlExecutor, never()).execute(anyString());
    }

    @Test
    void rejectsResultSetsBeyondTheAlertBudget() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        when(mockExecutor.support("promql")).thenReturn(true);
        List<Map<String, Object>> rows = new ArrayList<>();
        for (int index = 0; index < 1001; index++) {
            rows.add(Map.of("__value__", index));
        }
        when(mockExecutor.execute("metric_name")).thenReturn(rows);
        dataSourceService.setExecutors(List.of(mockExecutor));

        assertThrows(AlertExpressionException.class,
                () -> dataSourceService.query("promql", "metric_name"));
    }

    @Test
    void scheduledAndPreviewUseTheNamedProviderAndExactPromqlLiteral() {
        QueryExecutor first = Mockito.mock(QueryExecutor.class);
        when(first.getDatasource()).thenReturn("Victoria-metrics-promql");
        when(first.support("promql")).thenReturn(true);
        QueryExecutor greptime = Mockito.mock(QueryExecutor.class);
        when(greptime.getDatasource()).thenReturn("Greptime-promql");
        when(greptime.support("promql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(first, greptime));

        String query = "max_over_time(load{team=\"O\\x27Brien  Ops\",path=\"a\\\\b\\\"c\"}[5m])";
        String rule = "promql('" + query + "') > -1.25e+0";
        List<Map<String, Object>> rows = List.of(Map.of("team", "matched", "__value__", "-1"),
                Map.of("team", "below", "__value__", "-2"));
        when(greptime.executeStrict(query)).thenReturn(rows);
        when(greptime.executePreview(query)).thenReturn(rows);
        var matched = dataSourceService.calculate("promql", rule, "Greptime-promql");
        assertEquals(2, matched.size());
        assertEquals("-1", matched.getFirst().get("__value__"));
        assertNull(matched.getLast().get("__value__"));
        assertEquals(matched, dataSourceService.calculatePreview("promql", rule, "Greptime-promql"));
        assertThrows(AlertExpressionException.class, () -> dataSourceService.calculatePreview("promql", rule, "absent-promql"));
        assertThrows(AlertExpressionException.class, () -> dataSourceService.calculate("promql", rule, "absent-promql"));
        dataSourceService.calculate("promql", "up");
        verify(first).execute("up");
        verify(first, never()).execute(query);
        verify(first, never()).executePreview(query);
    }

    @Test
    void missingOrNonfiniteMeasurementCannotBecomeMeasuredRecovery() {
        QueryExecutor executor = Mockito.mock(QueryExecutor.class);
        when(executor.support("promql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(executor));
        when(executor.executePreview("load")).thenReturn(List.of(Map.of("team", "missing"),
                Map.of("team", "stale", "__value__", "NaN"), Map.of("team", "infinite", "__value__", "+Inf"),
                Map.of("team", "zero", "__value__", "0"), Map.of("team", "below", "__value__", "-2")));
        var rows = dataSourceService.calculatePreview("promql", "promql('load') >= +0");
        assertEquals(2, rows.size());
        assertEquals("0", rows.getFirst().get("__value__"));
        assertEquals("below", rows.getLast().get("team"));
        assertNull(rows.getLast().get("__value__"));
    }

    @Test
    void invalidExpressionsStayRejectedOnRepeatWithoutReadingTheProvider() {
        QueryExecutor executor = Mockito.mock(QueryExecutor.class);
        when(executor.support("promql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(executor));
        for (String expression : List.of("promql('load') > 3)", "promql('load') > --1", "promql('load') > 1e999")) {
            for (int attempt = 0; attempt < 2; attempt++) {
                assertThrows(AlertExpressionException.class, () -> dataSourceService.calculatePreview("promql", expression));
            }
        }
        verify(executor, never()).executePreview(anyString());
    }

    @Test
    void comparisonMatchesTheTeamAcrossBothProviderTimestampFields() {
        QueryExecutor executor = Mockito.mock(QueryExecutor.class);
        when(executor.support("promql")).thenReturn(true);
        when(executor.execute("orders")).thenReturn(List.of(Map.of("team", "a", "__ts__", 10, "__value__", 7)));
        when(executor.execute("cart")).thenReturn(List.of(Map.of("team", "a", "__timestamp__", 20, "__value__", 6)));
        dataSourceService.setExecutors(List.of(executor));
        assertEquals(7, dataSourceService.calculate("promql", "orders > cart").getFirst().get("__value__"));
    }

    @Test
    void invalidExpressionWithTrailingTokensIsRejectedOnRepeatedCalculate() {
        List<Map<String, Object>> prometheusData = List.of(
                new HashMap<>(Map.of("__value__", 200.0, "timestamp", 1343555, "instance", "node2"))
        );
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        Mockito.when(mockExecutor.execute(Mockito.anyString())).thenReturn(prometheusData);
        dataSourceService.setExecutors(List.of(mockExecutor));
        dataSourceService.getExpressionCache().invalidateAll();
        String expr = "node_cpu_seconds_total > 0 840674";

        assertThrows(AlertExpressionException.class, () -> dataSourceService.calculate("promql", expr));
        assertThrows(AlertExpressionException.class, () -> dataSourceService.calculate("promql", expr));
        assertThrows(AlertExpressionException.class, () -> dataSourceService.calculate("promql", expr));
        assertNull(dataSourceService.getExpressionCache().getIfPresent(expr));
    }

    @Test
    void invalidExpressionWithTrailingTokensIsRejectedOnRepeatedPreview() {
        QueryExecutor mockExecutor = Mockito.mock(QueryExecutor.class);
        Mockito.when(mockExecutor.support("promql")).thenReturn(true);
        dataSourceService.setExecutors(List.of(mockExecutor));
        dataSourceService.getExpressionCache().invalidateAll();
        String expr = "node_cpu_seconds_total > 0 840674";

        assertThrows(AlertExpressionException.class, () -> dataSourceService.calculatePreview("promql", expr));
        assertThrows(AlertExpressionException.class, () -> dataSourceService.calculatePreview("promql", expr));
    }
}
