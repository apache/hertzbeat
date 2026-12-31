/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.metrics.inventory.greptime;

import static org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryRepository.Status.FAILURE;
import static org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryRepository.Status.SUCCESS;
import static org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryRepository.Status.UNSUPPORTED;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Item;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Metadata;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.TypeInfo;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryRepository;
import org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryTypes;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.HttpClientErrorException;

@ExtendWith(MockitoExtension.class)
class GreptimeMetricInventoryRepositoryTest {

    @Mock
    private ObjectProvider<GreptimeSqlQueryExecutor> executorProvider;

    @Mock
    private GreptimeSqlQueryExecutor executor;

    private GreptimeMetricInventoryRepository repository;

    @BeforeEach
    void setUp() {
        repository = new GreptimeMetricInventoryRepository(executorProvider);
    }

    @Test
    void absentOptionalNamespaceNeverBroadensScopeAndCachesConfirmedSchema() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("information_schema.columns")) {
                return inventoryColumns(false);
            }
            if (sql.contains("p.service_namespace")) {
                throw missingColumn("service_namespace");
            }
            assertTrue(sql.contains("1 = 0"));
            assertTrue(sql.contains("p.hertzbeat_workspace_id = 'team-a'"));
            assertTrue(sql.contains("p.service_name = 'checkout'"));
            assertTrue(sql.contains("p.greptime_timestamp < to_timestamp_millis(2001)"));
            return List.of();
        });
        for (int i = 0; i < 2; i++) {
            var result = repository.findMetricNames(query("checkout", "commerce", "prod", null, null, null, 20));
            assertEquals(SUCCESS, result.status());
            assertTrue(result.names().isEmpty());
        }
        var sql = ArgumentCaptor.forClass(String.class);
        verify(executor, org.mockito.Mockito.times(4)).executeStrict(sql.capture());
        assertEquals(1L, sql.getAllValues().stream().filter(value -> value.contains("information_schema.columns")).count());
    }

    @Test
    void cachedSchemaRetainsExistingNamespaceAndAllowsRequestsWithoutTheMissingDimension() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("information_schema.columns")) {
                return inventoryColumns(true);
            }
            if (sql.contains("p.hertzbeat_collector_id")) {
                throw missingColumn("hertzbeat_collector_id");
            }
            assertTrue(sql.contains("p.service_namespace = 'commerce'"));
            return sql.contains("1 = 0") ? List.of() : List.of(Map.of("table_name", "duration_bucket"));
        });
        assertTrue(repository.findMetricNames(query("checkout", "commerce", "prod", "collector-a", null, null, 20))
                .names().isEmpty());
        var visible = repository.findMetricNames(query("checkout", "commerce", "prod", null, null, null, 20));
        assertEquals(SUCCESS, visible.status());
        assertEquals(List.of("duration_bucket"), visible.names());
    }

    @Test
    void schemaReadFailureAndInvalidRequiredSchemaCannotBecomeEmptySuccess() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("information_schema.columns")) {
                throw new IllegalStateException("metadata unavailable");
            }
            throw missingColumn("service_namespace");
        });
        assertEquals(FAILURE, repository.findMetricNames(query("checkout", "commerce", null, null, null, null, 20)).status());
        org.mockito.Mockito.doAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("information_schema.columns")) {
                return List.of(Map.of("column_name", "service_name"));
            }
            throw missingColumn("service_namespace");
        }).when(executor).executeStrict(anyString());
        var incompatible = repository.findMetricNames(query("checkout", "commerce", null, null, null, null, 20));
        assertEquals(FAILURE, incompatible.status());
        assertEquals("metric_inventory_schema_incompatible", incompatible.errorMessage());
    }

    @Test
    void optionalSchemaCapabilitiesAreIsolatedByTrustedTelemetryRoute() throws Exception {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            boolean self = org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext.isSelf();
            if (sql.contains("information_schema.columns")) {
                return inventoryColumns(self);
            }
            if (sql.contains(self ? "p.hertzbeat_collector_id" : "p.service_namespace")) {
                throw missingColumn(self ? "hertzbeat_collector_id" : "service_namespace");
            }
            return sql.contains("1 = 0") ? List.of() : List.of(Map.of("table_name", "duration_bucket"));
        });
        assertTrue(repository.findMetricNames(query("checkout", "commerce", "prod", null, null, null, 20)).names().isEmpty());
        var route = new org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext.Route(
                org.apache.hertzbeat.common.observability.gateway.TelemetrySource.SELF, "self_metrics", "team-a");
        var visible = org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext.call(route, () -> {
            repository.findMetricNames(query("checkout", "commerce", "prod", "collector-a", null, null, 20));
            return repository.findMetricNames(query("checkout", "commerce", "prod", null, null, null, 20));
        });
        assertEquals(List.of("duration_bucket"), visible.names());
    }

    private List<Map<String, Object>> inventoryColumns(boolean namespace) {
        var columns = new ArrayList<Map<String, Object>>();
        for (String column : List.of("hertzbeat_workspace_id", "greptime_timestamp", "__table_id",
                "service_name", "deployment_environment_name", "service_instance_id")) {
            columns.add(Map.of("column_name", column));
        }
        if (namespace) {
            columns.add(Map.of("column_name", "service_namespace"));
        }
        return columns;
    }

    private RuntimeException missingColumn(String column) {
        String body = "{\"code\":3000,\"error\":\"Failed to plan SQL: No field named p." + column + ".\"}";
        return new RuntimeException("storage wrapper", HttpClientErrorException.create(
                HttpStatus.BAD_REQUEST, "Bad Request", HttpHeaders.EMPTY,
                body.getBytes(java.nio.charset.StandardCharsets.UTF_8), java.nio.charset.StandardCharsets.UTF_8));
    }

    @Test
    void keepsNamesUsableWhenNativeMetadataIsUnavailable() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenThrow(new IllegalStateException("unsupported metadata"));
        assertTrue(repository.findMetadata(List.of("duration_bucket")).isEmpty());
    }

    @Test
    void reportedDeclarationBindsWorkspaceAndPhysicalMetric() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            assertTrue(sql.contains("t.table_name IN ('duration_bucket')"));
            assertTrue(sql.contains("SELECT 1 FROM \"duration_bucket\" WHERE hertzbeat_workspace_id = 'team''s' LIMIT 1"));
            return List.of(Map.of("table_name", "duration_bucket", "source", "opentelemetry", "metadata_quality", "declared",
                    "semantic_options", "{\"metric.type\":\"histogram\",\"metric.unit\":\"ms\"}"));
        });
        var declaration = repository.findReportedMetadata("team's", "duration_bucket").orElseThrow();
        assertEquals("histogram", declaration.declaredType());
        assertEquals("ms", declaration.declaredUnit());
    }

    @Test
    void reportedDeclarationRequiresOneMatchingSample() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of());
        assertTrue(repository.findReportedMetadata("team-a", "duration_bucket").isEmpty());
        verify(executor).executeStrict(org.mockito.ArgumentMatchers.contains("hertzbeat_workspace_id = 'team-a'"));
    }

    @Test
    void scopedDeclarationDistinguishesMissingMetricFromUnavailableStore() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        String body = "{\"code\":4001,\"error\":\"Failed to plan SQL: Table not found: greptime.public.duration_bucket\"}";
        when(executor.executeStrict(anyString())).thenThrow(HttpClientErrorException.create(
                HttpStatus.BAD_REQUEST, "Bad Request", HttpHeaders.EMPTY,
                body.getBytes(java.nio.charset.StandardCharsets.UTF_8), java.nio.charset.StandardCharsets.UTF_8))
                .thenThrow(new IllegalStateException("storage unavailable"));
        assertTrue(repository.findReportedMetadata("team-a", "duration_bucket").isEmpty());
        assertThrows(TelemetryStorageUnavailableException.class, () -> repository.findReportedMetadata("team-a", "duration_bucket"));
    }

    @Test
    void rejectsUntrustedMetadataIdentifiersWithoutStorageRead() {
        assertTrue(repository.findMetadata(List.of("metric'; SELECT secret")).isEmpty());
        assertTrue(repository.findReportedMetadata("", "duration_bucket").isEmpty());
        assertTrue(repository.findReportedMetadata("team-a", "bad name").isEmpty());
        assertTrue(repository.findReportedMetadata("team-a", "greptime_physical_table").isEmpty());
        verifyNoStorageRead();
    }

    private void verifyNoStorageRead() {
        verify(executor, never()).executeStrict(anyString());
    }

    @Test
    void returnsUnavailableForMissingWorkspaceAndTooWideSchemaWithoutValueScan() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        assertEquals("unavailable", repository.findLabels("metric", List.of(), 1000, 2000, null, 100).state());
        verifyNoStorageRead();
        when(executor.executeStrict(anyString())).thenReturn(java.util.stream.IntStream.range(0, 129)
                .mapToObj(index -> Map.<String, Object>of("column_name", "tag_" + index)).toList());
        assertEquals("scope_too_large", repository.findLabels("metric",
                List.of("hertzbeat_workspace_id=\"team-a\""), 1000, 2000, null, 100).state());
        verify(executor).executeStrict(anyString());
    }

    @Test
    void escapesValuesPreservesRegexAndBoundsDistinctSuggestions() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of(Map.of("column_name", "hertzbeat_workspace_id"),
                Map.of("column_name", "http_route"), Map.of("column_name", "service_name")),
                List.of(Map.of("value", "/a"), Map.of("value", "/b")));
        var result = repository.findLabels("metric", List.of("hertzbeat_workspace_id=\"team-a\"",
                "service_name=\"checkout's\"", "http_route=~\"/orders.*\""), 1000, 2000, "http_route", 1);
        assertTrue(result.truncated());
        assertEquals(List.of("/a"), result.items());
        var sql = ArgumentCaptor.forClass(String.class);
        verify(executor, org.mockito.Mockito.times(2)).executeStrict(sql.capture());
        assertTrue(sql.getAllValues().get(1).contains("checkout''s"));
        assertTrue(sql.getAllValues().get(1).contains("regexp_like(COALESCE(\"http_route\", ''), '^(?:/orders.*)$')"));
        assertTrue(sql.getAllValues().get(1).endsWith("LIMIT 2"));
    }

    @Test
    void discoversLabelsWithBoundedSchemaAndExactCanonicalScope() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(
                List.of(Map.of("column_name", "hertzbeat_workspace_id"),
                        Map.of("column_name", "http_route"), Map.of("column_name", "service_name")),
                List.of(Map.of("http_route", 1L, "service_name", 0L)));
        var result = repository.findLabels("duration_bucket", List.of(
                "hertzbeat_workspace_id=\"team-a\"", "service_name=\"checkout\""), 1000, 2000, null, 100);
        assertEquals("ready", result.state());
        assertEquals(List.of("http_route"), result.items());
        var sql = ArgumentCaptor.forClass(String.class);
        verify(executor, org.mockito.Mockito.times(2)).executeStrict(sql.capture());
        assertTrue(sql.getAllValues().get(0).endsWith("LIMIT 129"));
        assertTrue(sql.getAllValues().get(1).contains("hertzbeat_workspace_id"));
        assertTrue(sql.getAllValues().get(1).contains("to_timestamp_millis(1000)"));
    }

    @Test
    void everyAlternativeRequiresTheSameNonemptyWorkspaceBeforeReadingTags() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        var home = List.of("hertzbeat_workspace_id=\"team-a\"");
        var other = List.of("hertzbeat_workspace_id=\"team-b\"");
        for (var alternatives : List.of(List.of(home, other), List.of(home, List.of("pod=\"web\"")),
                List.of(List.of("hertzbeat_workspace_id=\"\"")))) {
            assertEquals("unavailable", repository.findLabelsMatchingAny("jobs", alternatives, 1000, 2000, "pod", 10).state());
        }
        verify(executor, never()).executeStrict(anyString());
    }

    @Test
    void missingTagMatchersUseTheEmptyLabelValueWithinTheWorkspace() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(
                List.of(Map.of("column_name", "hertzbeat_workspace_id"), Map.of("column_name", "pod")),
                List.of(Map.of("value", "worker")));
        var result = repository.findLabels("jobs", List.of("hertzbeat_workspace_id=\"team-a\"",
                "absent!=\"canary\""), 1000, 2000, "pod", 10);
        assertEquals(List.of("worker"), result.items());
        var sql = ArgumentCaptor.forClass(String.class);
        verify(executor, org.mockito.Mockito.times(2)).executeStrict(sql.capture());
        String query = sql.getAllValues().get(1);
        assertTrue(query.contains("hertzbeat_workspace_id"));
        assertTrue(query.contains("'' <> 'canary'"));
        assertFalse(query.contains("\"absent\""));
    }

    @Test
    void paginatesAfterTheLastNameWithinTheSameScope() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of());
        repository.findMetricNames(new MetricInventoryRepository.Query("tenant", "checkout", "shop", "lab",
                null, null, null, 10L, 20L, "orders", 101, false, "orders_total"));
        var sql = ArgumentCaptor.forClass(String.class);
        verify(executor).executeStrict(sql.capture());
        assertTrue(sql.getValue().contains("regexp_like(t.table_name, '^[A-Za-z_:][A-Za-z0-9_:]*$')"));
        assertTrue(sql.getValue().contains("t.table_name > 'orders_total'"));
        assertTrue(sql.getValue().contains("p.hertzbeat_workspace_id = 'tenant'"));
        assertTrue(sql.getValue().contains("lower('orders')"));
        assertTrue(sql.getValue().endsWith("ORDER BY t.table_name LIMIT 101"));
    }

    @Test
    void scopesLastSampleToTheInventoryRows() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of(
                Map.of("table_name", "counter_total", "last_sample_at", 2000),
                Map.of("table_name", "old_metric")));
        var result = repository.findMetricNames(query("checkout", "commerce", "prod", null, null, null, 20));
        assertEquals(List.of("counter_total", "old_metric"), result.names());
        assertEquals(Map.of("counter_total", 2000L), result.lastSampleTimes());
        var sql = ArgumentCaptor.forClass(String.class);
        verify(executor).executeStrict(sql.capture());
        assertTrue(sql.getValue().contains("MAX(p.greptime_timestamp)"));
        assertTrue(sql.getValue().contains("GROUP BY t.table_name"));
    }

    @Test
    void readsOnlyExplicitDescriptionsOfAuthorizedTables() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of(
                Map.of("table_name", "lag_ms", "table_comment", "Worker lag"),
                Map.of("table_name", "other_only", "table_comment", "Other table")));
        var metadata = repository.findMetadata(List.of("lag_ms"));
        assertEquals(List.of("lag_ms"), List.copyOf(metadata.keySet()));
        assertEquals("Worker lag", metadata.get("lag_ms").description());
        assertNull(metadata.get("lag_ms").declaredUnit());
    }

    @Test
    void enrichesOnlyVisibleNamesWithNativeMetadataInOneBatch() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(
                List.of(Map.of("table_name", "duration_bucket")),
                List.of(Map.of("table_name", "duration_bucket", "table_comment", "Created on insertion", "source", "opentelemetry",
                        "metadata_quality", "declared", "semantic_options",
                        "{\"metric.type\":\"histogram\",\"metric.unit\":\"s\"}")));
        var result = repository.findMetricNames(query("checkout", "commerce", "prod", null, null, null, 20));
        var metadata = repository.findMetadata(result.names()).get("duration_bucket");
        assertEquals("available", metadata.state());
        assertEquals("histogram", metadata.declaredType());
        assertEquals("s", metadata.declaredUnit());
        assertNull(metadata.sampleUnit());
        assertNull(metadata.description());
        var sql = ArgumentCaptor.forClass(String.class);
        verify(executor, org.mockito.Mockito.times(2)).executeStrict(sql.capture());
        assertTrue(sql.getAllValues().get(1).contains("'duration_bucket'"));
    }

    @Test
    void discoversArbitraryMetricNamesWithTheCompleteEscapedScopeAndBoundedLimit() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of(
                Map.of("table_name", "orders_processed_total_20260730"),
                Map.of("table_name", "other_metric")
        ));

        MetricInventoryRepository.Result result = repository.findMetricNames(query(
                "checkout's-api", "commerce's", "prod's", "collector's",
                "checkout's-7d9", "/checkout/{id}'s", 7));

        assertEquals(SUCCESS, result.status());
        assertEquals(List.of("orders_processed_total_20260730", "other_metric"), result.names());
        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        verify(executor).executeStrict(sqlCaptor.capture());
        String sql = sqlCaptor.getValue();
        assertTrue(sql.contains("FROM greptime_physical_table AS p"));
        assertTrue(sql.contains("JOIN information_schema.tables AS t"));
        assertTrue(sql.contains("p.__table_id = t.table_id"));
        assertTrue(sql.contains("p.service_name = 'checkout''s-api'"));
        assertTrue(sql.contains("p.hertzbeat_workspace_id = 'team-a'"));
        assertTrue(sql.contains("p.service_namespace = 'commerce''s'"));
        assertTrue(sql.contains("p.deployment_environment_name = 'prod''s'"));
        assertTrue(sql.contains("p.hertzbeat_collector_id = 'collector''s'"));
        assertTrue(sql.contains("p.service_instance_id = 'checkout''s-7d9'"));
        assertTrue(sql.contains("p.http_route = '/checkout/{id}''s'"));
        assertTrue(sql.contains("p.greptime_timestamp >= to_timestamp_millis(1000)"));
        assertTrue(sql.contains("p.greptime_timestamp < to_timestamp_millis(2001)"));
        assertTrue(sql.endsWith("LIMIT 7"));
        assertFalse(sql.contains("__name__=~"));
    }

    @Test
    void keepsSuccessEmptyDistinctFromFailureAndUnsupported() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of());
        assertEquals(SUCCESS, repository.findMetricNames(query(
                "checkout", "commerce", "prod", "collector-a", "instance-a", "/checkout", 20)).status());

        String secretSentinel = "SELECT secret WHERE endpoint='/private'";
        when(executor.executeStrict(anyString())).thenThrow(new IllegalStateException(secretSentinel));
        Logger logger = (Logger) LoggerFactory.getLogger(GreptimeMetricInventoryRepository.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        MetricInventoryRepository.Result failure;
        try {
            failure = repository.findMetricNames(query(
                    "checkout", "commerce", "prod", "collector-a", "instance-a", "/checkout", 20));
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
        assertEquals(FAILURE, failure.status());
        assertEquals("metric_inventory_unavailable", failure.errorMessage());
        assertEquals(1, appender.list.size());
        ILoggingEvent event = appender.list.getFirst();
        assertEquals("metric_inventory_unavailable: IllegalStateException", event.getFormattedMessage());
        assertFalse(event.getFormattedMessage().contains(secretSentinel));
        assertEquals(null, event.getThrowableProxy());

        when(executorProvider.getIfAvailable()).thenReturn(null);
        assertEquals(UNSUPPORTED, repository.findMetricNames(query(
                "checkout", "commerce", "prod", "collector-a", "instance-a", "/checkout", 20)).status());
    }

    @Test
    void treatsMissingNativeMetricsTableAsEmptyInventory() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        String body = "{\"code\":4001,\"error\":\"Failed to plan SQL: Table not found: greptime.public.greptime_physical_table\"}";
        when(executor.executeStrict(anyString())).thenThrow(HttpClientErrorException.create(
                HttpStatus.BAD_REQUEST, "Bad Request", HttpHeaders.EMPTY,
                body.getBytes(java.nio.charset.StandardCharsets.UTF_8), java.nio.charset.StandardCharsets.UTF_8));

        MetricInventoryRepository.Result result = repository.findMetricNames(query(
                "checkout", "commerce", "prod", "collector-a", "instance-a", "/checkout", 20));

        assertEquals(SUCCESS, result.status());
        assertEquals(List.of(), result.names());
    }

    @Test
    void keepsOtherStorageFailuresDistinctFromMissingNativeTable() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        String body = "{\"code\":4001,\"error\":\"Failed to plan SQL: syntax error\"}";
        when(executor.executeStrict(anyString())).thenThrow(HttpClientErrorException.create(
                HttpStatus.BAD_REQUEST, "Bad Request", HttpHeaders.EMPTY,
                body.getBytes(java.nio.charset.StandardCharsets.UTF_8), java.nio.charset.StandardCharsets.UTF_8));

        MetricInventoryRepository.Result result = repository.findMetricNames(query(
                "checkout", "commerce", "prod", "collector-a", "instance-a", "/checkout", 20));

        assertEquals(FAILURE, result.status());
    }

    @Test
    void discoversWorkspaceWideMetricsWithoutInventingRequiredResourceFilters() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of(Map.of("table_name", "process_cpu_usage")));
        MetricInventoryRepository.Result result = repository.findMetricNames(query(
                null, null, null, null, null, null, 20));

        assertEquals(SUCCESS, result.status());
        assertEquals(List.of("process_cpu_usage"), result.names());
        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        verify(executor).executeStrict(sqlCaptor.capture());
        assertTrue(sqlCaptor.getValue().contains("p.hertzbeat_workspace_id = 'team-a'"));
        assertFalse(sqlCaptor.getValue().contains("p.service_name ="));
        assertFalse(sqlCaptor.getValue().contains("p.service_namespace ="));
        assertFalse(sqlCaptor.getValue().contains("p.deployment_environment_name ="));
    }

    @Test
    void rejectsMissingWorkspaceBeforeResolvingOrExecutingInventory() {
        MetricInventoryRepository.Query query = new MetricInventoryRepository.Query(
                null, "checkout", "commerce", "prod", null, null, null, 1_000L, 2_000L, null, 20);

        assertEquals(UNSUPPORTED, repository.findMetricNames(query).status());
        verify(executorProvider, never()).getIfAvailable();
        verify(executor, never()).executeStrict(anyString());
    }

    @Test
    void omitsUnspecifiedOptionalDimensionsInsteadOfTreatingThemAsNullLabels() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of());

        assertEquals(SUCCESS, repository.findMetricNames(query(
                "checkout", "commerce", "prod", null, null, null, 20)).status());

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        verify(executor).executeStrict(sqlCaptor.capture());
        String sql = sqlCaptor.getValue();
        assertFalse(sql.contains("hertzbeat_collector_id"));
        assertFalse(sql.contains("service_instance_id"));
        assertFalse(sql.contains("http_route"));
        assertFalse(sql.contains("IS NULL"));
    }

    @Test
    void directResultConstructionEnforcesEveryStatusInvariant() {
        List<String> mutableNames = new ArrayList<>(List.of("orders_processed_total"));
        MetricInventoryRepository.Result success =
                new MetricInventoryRepository.Result(SUCCESS, mutableNames, "raw error");
        mutableNames.add("late_mutation");
        assertEquals(List.of("orders_processed_total"), success.names());
        assertNull(success.errorMessage());

        MetricInventoryRepository.Result emptySuccess =
                new MetricInventoryRepository.Result(SUCCESS, null, "raw error");
        assertEquals(List.of(), emptySuccess.names());
        assertNull(emptySuccess.errorMessage());

        MetricInventoryRepository.Result unsupported =
                new MetricInventoryRepository.Result(UNSUPPORTED, List.of("leaked_metric"), "raw error");
        assertEquals(List.of(), unsupported.names());
        assertNull(unsupported.errorMessage());

        MetricInventoryRepository.Result failure =
                new MetricInventoryRepository.Result(FAILURE, List.of("leaked_metric"), "SELECT secret");
        assertEquals(List.of(), failure.names());
        assertEquals("metric_inventory_unavailable", failure.errorMessage());

        assertThrows(NullPointerException.class, () ->
                new MetricInventoryRepository.Result(null, List.of("leaked_metric"), "raw error"));
    }

    private MetricInventoryRepository.Query query(
            String serviceName,
            String namespace,
            String environment,
            String collectorId,
            String instance,
            String endpoint,
            int limit) {
        return new MetricInventoryRepository.Query(
                "team-a", serviceName, namespace, environment, collectorId, instance, endpoint, 1000L, 2000L, null, limit);
    }

    @Test
    void disclosesPointEvidenceAndMatchesOriginalNamesBeforePagination() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of(Map.of(
                "table_name", "jobs", "first_submission", "count", "last_submission", "rate", "unmarked", true,
                "first_temporality", "delta", "last_temporality", "delta", "has_numbers", true, "has_histograms", false)));
        var result = repository.findMetricNames(typesQuery());
        assertEquals(new TypeInfo("mixed", "partial", "delta", "number"), result.observedTypes().get("jobs").describe("jobs", null));
        var sql = ArgumentCaptor.forClass(String.class);
        verify(executor).executeStrict(sql.capture());
        assertTrue(sql.getValue().contains("t.table_name > 'after'"));
        assertTrue(sql.getValue().contains("parse_json(s.semantic_options)"));
        assertTrue(sql.getValue().contains("OR strpos(lower(n.name)"));
        assertTrue(sql.getValue().contains("i.name <> 'mixed'"));
        assertTrue(sql.getValue().contains("WHERE workspace='team-a' AND kind='received'"));
        assertTrue(sql.getValue().contains("i.instrument=k.instrument AND ends_with(i.table_name,k.suffix)"));
        assertTrue(sql.getValue().contains("n.native_histogram AND p.greptime_native_histogram IS NOT NULL"));
        assertTrue(sql.getValue().contains("k.kind='datadog_distribution'"));
        assertTrue(sql.getValue().contains("p.hertzbeat_metric_submission='datadog/sketch' AND n.sketch_received=1 AND p.greptime_native_histogram IS NOT NULL"));
        assertTrue(sql.getValue().contains("IN ('distribution','datadog/sketch') THEN NULL"));
        assertTrue(sql.getValue().contains("COALESCE(CAST(p.otlp_aggregation_temporality AS STRING), '')"));
        assertTrue(sql.getValue().contains(" END) < COUNT(*) AS unmarked"));
        assertTrue(sql.getValue().contains("NOT n.native_histogram AND p.greptime_value IS NOT NULL"));
        assertTrue(sql.getValue().contains("lower('jobs._%''')"));
        assertTrue(sql.getValue().contains("p.hertzbeat_workspace_id = 'team-a'"));
        assertTrue(sql.getValue().contains("MAX(p.greptime_timestamp) AS TIMESTAMP(3)"));
        assertTrue(sql.getValue().endsWith("GROUP BY t.table_name ORDER BY t.table_name LIMIT 5"));
    }

    @Test
    void missingSemanticsAndSparseColumnsRetainNativeNameSearchAndScalarEvidence() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("information_schema.table_semantics")) {
                String error = "{\"code\":4001,\"error\":\"Failed to plan SQL: Table not found: greptime.information_schema.table_semantics\"}";
                throw HttpClientErrorException.create(HttpStatus.BAD_REQUEST, "", HttpHeaders.EMPTY,
                        error.getBytes(java.nio.charset.StandardCharsets.UTF_8), java.nio.charset.StandardCharsets.UTF_8);
            }
            if (sql.contains("information_schema.columns")) {
                var columns = new ArrayList<>(inventoryColumns(true));
                columns.add(Map.of("column_name", "greptime_value"));
                return columns;
            }
            if (sql.contains("p.greptime_native_histogram")) {
                throw missingColumn("greptime_native_histogram");
            }
            assertTrue(sql.contains("p.hertzbeat_workspace_id = 'team-a'"));
            assertTrue(sql.contains("strpos(lower(t.table_name), lower('jobs._%'''))"));
            return List.of(Map.of("table_name", "jobs", "unmarked", true, "has_numbers", true));
        });
        var result = repository.findMetricNames(typesQuery());
        assertEquals(new TypeInfo("unknown", "unknown", "unknown", "number"), result.observedTypes().get("jobs").describe("jobs", null));
    }

    @Test
    void discoversNewSubmissionColumnsAfterTheFirstAdmittedAgentPacket() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        var available = new ArrayList<>(inventoryColumns(true));
        var submission = Map.<String, Object>of("column_name", "hertzbeat_metric_submission");
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("information_schema.columns")) {
                return List.copyOf(available);
            }
            if (sql.contains("p.hertzbeat_metric_submission")) {
                if (!available.contains(submission)) {
                    throw missingColumn("hertzbeat_metric_submission");
                }
                return List.of(Map.of("table_name", "events", "first_submission", "rate", "last_submission", "rate"));
            }
            return List.of(Map.of("table_name", "events"));
        });
        assertNull(repository.findMetricNames(typesQuery()).observedTypes().get("events").firstSubmission());
        available.add(submission);
        assertEquals("rate", repository.findMetricNames(typesQuery()).observedTypes().get("events").firstSubmission());
    }

    @Test
    void preservesUncertainOriginsAndPartialTemporality() {
        var declared = new Metadata("available", "opentelemetry", "declared", "calls", "counter", null, "cumulative",
                null, "unknown", null);
        var numeric = new MetricInventoryTypes(null, null, true, "", "", true, false, null);
        assertEquals(new TypeInfo("sum", "instrument", "cumulative", "number"), numeric.describe("calls_total", declared));
        assertEquals(new TypeInfo("unknown", "unknown", "cumulative", "number"), numeric.describe("calls_count", declared));
        var conflicts = new MetricInventoryTypes("count", "unknown", true, "", "delta", true, true, null);
        assertEquals(new TypeInfo("unknown", "partial", "partial", "mixed"), conflicts.describe("calls", declared));
    }

    @Test
    void distinguishesConflictingOriginalNamesFromTheLiteralNativeName() {
        var sentinel = new Metadata("available", "opentelemetry", "declared", "mixed", "gauge", null, null, null, "unknown", null);
        var collision = new Item("same_name", null, MetricInventoryTypes.inventoryMetadata(sentinel, null), null, null, null, true);
        assertTrue(collision.isOriginalNameAmbiguous());
        assertNull(collision.getMetadata().originalName());
        assertTrue(MetricReceiptKeys.table(collision).isEmpty());
        var original = new Metadata("available", "opentelemetry", "declared", "jobs.events", "gauge", null, null, null, "unknown", null);
        assertNull(MetricInventoryTypes.inventoryMetadata(original, null).originalName());
        assertEquals("gauge", MetricInventoryTypes.inventoryMetadata(original, null).declaredType());
        assertEquals(original, MetricInventoryTypes.inventoryMetadata(original, "jobs.events"));
        assertFalse(new Item("mixed", null).isOriginalNameAmbiguous());
    }

    private MetricInventoryRepository.Query typesQuery() {
        return new MetricInventoryRepository.Query("team-a", "api", null, null, null, null, null,
                1000, 2000, "jobs._%'", 5, false, "after", null, true);
    }

    @Test
    void filtersLiteralSearchBeforeTheBoundedLookahead() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of(Map.of("table_name", "process_cpu_usage")));

        repository.findMetricNames(new MetricInventoryRepository.Query(
                "team-a", null, null, null, null, null, null, 0L, 0L, "CPU_%'usage", 201));

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        verify(executor).executeStrict(sqlCaptor.capture());
        String sql = sqlCaptor.getValue();
        assertTrue(sql.contains("strpos(lower(t.table_name), lower('CPU_%''usage')) > 0"));
        assertTrue(sql.contains("p.greptime_timestamp >= to_timestamp_millis(0)"));
        assertTrue(sql.contains("p.greptime_timestamp < to_timestamp_millis(1)"));
        assertTrue(sql.endsWith("ORDER BY t.table_name LIMIT 201"));
    }
}
