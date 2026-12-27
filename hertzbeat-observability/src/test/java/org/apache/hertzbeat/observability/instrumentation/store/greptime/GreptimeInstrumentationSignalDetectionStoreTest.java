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

package org.apache.hertzbeat.observability.instrumentation.store.greptime;

import static org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.DetectionErrorCode.SIGNAL_NOT_RECEIVED;
import static org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.DetectionErrorCode.STORAGE_QUERY_FAILED;
import static org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.DetectionErrorCode.STORAGE_UNAVAILABLE;
import static org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Signal.LOGS;
import static org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Signal.METRICS;
import static org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Signal.TRACES;
import static org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionStatus.ERROR;
import static org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionStatus.RECEIVED;
import static org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionStatus.UNAVAILABLE;
import static org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionStatus.WAITING;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.DetectionErrorCode;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Signal;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore.DetectionCriteria;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore.DetectionSnapshot;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore.SignalObservation;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.HttpClientErrorException;

@ExtendWith(MockitoExtension.class)
class GreptimeInstrumentationSignalDetectionStoreTest {

    private static final long STARTED_AT = 1_710_000_000_000L;
    private static final long DETECTED_AT = STARTED_AT + 5_000;
    private static final String EMPTY_NATIVE_METRICS = "Failed to plan SQL: No field named hertzbeat_workspace_id.\n"
            + "Valid fields are greptime_physical_table.greptime_timestamp, greptime_physical_table.greptime_value.";

    @Mock
    private ObjectProvider<GreptimeSqlQueryExecutor> executorProvider;

    @Mock
    private GreptimeSqlQueryExecutor executor;

    private GreptimeInstrumentationSignalDetectionStore store;

    @BeforeEach
    void setUp() {
        AuthTokenRequestContext.bindWorkspaceId("fulfillment");
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("fulfillment");
        store = new GreptimeInstrumentationSignalDetectionStore(executorProvider);
    }

    @AfterEach
    void clearWorkspace() {
        AuthTokenRequestContext.clear();
    }

    @Test
    void scrapeHealthAloneDoesNotProveThatThePrometheusTargetExposedMetrics() {
        var factory = new GreptimeInstrumentationDetectionQueryFactory("fulfillment");
        var target = new DetectionCriteria("checkout", "commerce", "prod", null, "host:9464", null,
                STARTED_AT, DETECTED_AT, true);

        String sql = factory.latestReceivedAt(METRICS, target);
        assertTrue(sql.contains("__table_id NOT IN (SELECT table_id FROM information_schema.tables"));
        assertTrue(sql.contains("table_schema = current_schema()"));
        assertTrue(sql.contains("service_instance_id = 'host:9464'"));
        for (String name : List.of("up", "scrape_duration_seconds", "scrape_samples_scraped",
                "scrape_samples_post_metric_relabeling", "scrape_series_added")) {
            assertTrue(sql.contains("'" + name + "'"), name);
        }
        String plain = factory.latestReceivedAt(METRICS, criteria("checkout", "commerce", "prod", null));
        assertFalse(plain.contains("information_schema"));
    }

    @Test
    void requiresAnAuthenticatedWorkspaceBeforeReadingStorage() {
        AuthTokenRequestContext.clear();
        var observation = store.detect(criteria("checkout", "commerce", "prod", null)).observation(METRICS);
        assertEquals(DetectionErrorCode.INVALID_CONTEXT, observation.errorCode());

        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("fulfillment");
        AuthTokenRequestContext.bindWorkspaceId("support");
        observation = store.detect(criteria("checkout", "commerce", "prod", null)).observation(METRICS);
        assertEquals(DetectionErrorCode.INVALID_CONTEXT, observation.errorCode());
        org.mockito.Mockito.verifyNoInteractions(executorProvider, executor);
    }

    @Test
    void queriesOnlyLatestTimestampForEachSignalWithTheCompleteEscapedScopeAndInclusiveMillis() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("FROM greptime_physical_table")) {
                return List.of(Map.of("last_received_at", 1_710_000_001_001L));
            }
            if (sql.contains("FROM hertzbeat_otlp_logs")) {
                return List.of(Map.of("last_received_at", Timestamp.from(Instant.ofEpochMilli(1_710_000_002_002L))));
            }
            return List.of(Map.of("last_received_at", "2024-03-09T16:00:03.003Z"));
        });

        DetectionSnapshot snapshot = store.detect(new DetectionCriteria(
                "checkout's-api", "commerce's", "prod's", "collector's",
                "checkout's-7d9", "/checkout/{id}'s", STARTED_AT, DETECTED_AT));

        assertReceived(snapshot.observation(METRICS), 1_710_000_001_001L);
        assertReceived(snapshot.observation(LOGS), 1_710_000_002_002L);
        assertReceived(snapshot.observation(TRACES), 1_710_000_003_003L);

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        verify(executor, org.mockito.Mockito.times(3)).executeStrict(sqlCaptor.capture());
        List<String> queries = sqlCaptor.getAllValues();
        assertEquals(3, queries.size());
        assertTrue(queries.get(0).contains("hertzbeat_workspace_id = 'fulfillment'"));
        String resourceWorkspace = "json_get_string(resource_attributes, '$[\"hertzbeat.workspace_id\"]') = 'fulfillment'";
        assertEquals(2, queries.get(1).split(java.util.regex.Pattern.quote(resourceWorkspace), -1).length - 1);
        assertTrue(queries.get(2).contains(resourceWorkspace));
        assertMetricQuery(queries.get(0));
        assertJsonResourceQuery(queries.get(1), "hertzbeat_otlp_logs");
        assertNativeTraceResourceQuery(queries.get(2));
        queries.forEach(sql -> {
            assertTrue(sql.startsWith("SELECT MAX("));
            assertTrue(sql.contains(" AS last_received_at FROM "));
            assertFalse(sql.toLowerCase().contains("body"));
            assertFalse(sql.toLowerCase().contains("token"));
            assertFalse(sql.contains("SELECT *"));
        });
    }

    @Test
    void waitsForTheNativeMetricsTableBeforeTheFirstOtlpMetricArrives() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenThrow(missingTable("greptime_physical_table", 4001));

        var snapshot = store.detect(criteria("checkout", "commerce", "prod", null));

        assertEquals(WAITING, snapshot.observation(METRICS).status());
        assertEquals(SIGNAL_NOT_RECEIVED, snapshot.observation(METRICS).errorCode());
        assertEquals(ERROR, snapshot.observation(TRACES).status());
        assertEquals(ERROR, snapshot.observation(LOGS).status());
    }

    @Test
    void waitsForFirstMetricLabelsAndRechecksTheCompleteScopeOnTheNextPoll() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        var criteria = new DetectionCriteria(
                "checkout", "commerce", "prod", "42", "node-1", "/checkout", STARTED_AT, DETECTED_AT);
        var query = new GreptimeInstrumentationDetectionQueryFactory("fulfillment").metricsQuery(criteria, Set.of());
        when(executor.executeStrict(query)).thenThrow(plannerFailure(3000, EMPTY_NATIVE_METRICS))
                .thenReturn(List.of(Map.of("last_received_at", STARTED_AT + 100)));

        var first = store.detect(criteria);
        assertEquals(WAITING, first.observation(METRICS).status());
        assertEquals(SIGNAL_NOT_RECEIVED, first.observation(METRICS).errorCode());
        assertReceived(store.detect(criteria).observation(METRICS), STARTED_AT + 100);
        verify(executor, org.mockito.Mockito.times(2)).executeStrict(query);
        verify(executor, org.mockito.Mockito.times(6)).executeStrict(anyString());
    }

    @Test
    void onlyTreatsTheExactUnlabelledNativeTableAsPendingForMetrics() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        var criteria = criteria("checkout", "commerce", "prod", null);
        doThrow(plannerFailure(3000, EMPTY_NATIVE_METRICS)).when(executor).executeStrict(anyString());
        var snapshot = store.detect(criteria);
        assertEquals(WAITING, snapshot.observation(METRICS).status());
        assertEquals(ERROR, snapshot.observation(LOGS).status());
        assertEquals(ERROR, snapshot.observation(TRACES).status());

        for (var error : List.of(
                plannerFailure(4001, EMPTY_NATIVE_METRICS),
                plannerFailure(3000, EMPTY_NATIVE_METRICS.replace("hertzbeat_workspace_id", "service_name")),
                plannerFailure(3000, EMPTY_NATIVE_METRICS.replace("greptime_physical_table", "other_table")),
                plannerFailure(3000, EMPTY_NATIVE_METRICS.replace("greptime_value.",
                        "greptime_value, greptime_physical_table.service_name.")))) {
            doThrow(error).when(executor).executeStrict(anyString());
            var observation = store.detect(criteria).observation(METRICS);
            assertEquals(ERROR, observation.status());
            assertEquals(STORAGE_QUERY_FAILED, observation.errorCode());
        }
    }

    @Test
    void detectsDirectMetricsWhenTheOptionalCollectorColumnHasNeverBeenCreated() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.equals("DESCRIBE greptime_physical_table")) {
                return List.of(Map.of("Column", "greptime_timestamp"));
            }
            if (sql.contains("FROM greptime_physical_table")) {
                if (sql.contains("hertzbeat_collector_id")) {
                    throw missingColumn("hertzbeat_collector_id",
                            " Did you mean 'greptime_physical_table.hertzbeat_workspace_id'?\n");
                }
                assertTrue(sql.contains("hertzbeat_workspace_id = 'fulfillment'"));
                assertTrue(sql.contains("service_name = 'checkout'"));
                assertTrue(sql.contains("service_namespace = 'commerce'"));
                assertTrue(sql.contains("deployment_environment_name = 'prod'"));
                assertTrue(sql.contains("service_instance_id = 'instance-1'"));
                assertTrue(sql.contains("http_route = '/checkout'"));
                assertTrue(sql.contains(">= to_timestamp_millis(" + STARTED_AT + ")"));
                assertTrue(sql.contains("< to_timestamp_millis(" + (DETECTED_AT + 1) + ")"));
                return List.of(Map.of("last_received_at", STARTED_AT + 100));
            }
            return List.of();
        });

        var snapshot = store.detect(new DetectionCriteria(
                "checkout", "commerce", "prod", null, "instance-1", "/checkout", STARTED_AT, DETECTED_AT));

        assertReceived(snapshot.observation(METRICS), STARTED_AT + 100);
        verify(executor).executeStrict("DESCRIBE greptime_physical_table");
    }

    @Test
    void cannotFindCollectorScopedMetricsBeforeTheCollectorColumnExists() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenThrow(missingColumn("hertzbeat_collector_id"));

        var snapshot = store.detect(criteria("checkout", "commerce", "prod", "collector-1"));

        assertEquals(WAITING, snapshot.observation(METRICS).status());
        assertEquals(ERROR, snapshot.observation(LOGS).status());
        assertEquals(ERROR, snapshot.observation(TRACES).status());
        verify(executor, org.mockito.Mockito.times(3)).executeStrict(anyString());
    }

    @Test
    void discardsTheUnscopedResultWhenTheFirstCollectorCreatesItsColumnDuringTheQuery() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        AtomicInteger scopedQueries = new AtomicInteger();
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.equals("DESCRIBE greptime_physical_table")) {
                return List.of(Map.of("Column", "greptime_timestamp"), Map.of("Column", "hertzbeat_collector_id"));
            }
            if (sql.contains("FROM greptime_physical_table")) {
                if (sql.contains("hertzbeat_collector_id IS NULL")) {
                    if (scopedQueries.incrementAndGet() == 1) {
                        throw missingColumn("hertzbeat_collector_id");
                    }
                    return List.of(Map.of("last_received_at", STARTED_AT + 100));
                }
                return List.of(Map.of("last_received_at", STARTED_AT + 4000));
            }
            return List.of();
        });

        var snapshot = store.detect(criteria("checkout", "commerce", "prod", null));

        assertReceived(snapshot.observation(METRICS), STARTED_AT + 100);
        assertEquals(2, scopedQueries.get());
    }

    @Test
    void failsWithoutAnotherRetryWhenTheCollectorColumnDisappearsAgain() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.equals("DESCRIBE greptime_physical_table")) {
                return List.of(Map.of("Column", "hertzbeat_collector_id"));
            }
            if (sql.contains("FROM greptime_physical_table")) {
                if (sql.contains("hertzbeat_collector_id")) {
                    throw missingColumn("hertzbeat_collector_id");
                }
                return List.of(Map.of("last_received_at", STARTED_AT + 100));
            }
            return List.of();
        });

        var snapshot = store.detect(criteria("checkout", "commerce", "prod", null));

        assertEquals(ERROR, snapshot.observation(METRICS).status());
        verify(executor, org.mockito.Mockito.times(6)).executeStrict(anyString());
    }

    @Test
    void failsClosedWhenThePostQuerySchemaCannotConfirmTheCollectorColumnIsAbsent() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        for (List<Map<String, Object>> schema : List.<List<Map<String, Object>>>of(
                List.of(), List.of(Map.of("unexpected", "schema")))) {
            doAnswer(invocation -> {
                String sql = invocation.getArgument(0);
                if (sql.equals("DESCRIBE greptime_physical_table")) {
                    return schema;
                }
                if (sql.contains("FROM greptime_physical_table")) {
                    if (sql.contains("hertzbeat_collector_id")) {
                        throw missingColumn("hertzbeat_collector_id");
                    }
                    return List.of(Map.of("last_received_at", STARTED_AT + 100));
                }
                return List.of();
            }).when(executor).executeStrict(anyString());
            var snapshot = store.detect(criteria("checkout", "commerce", "prod", null));
            assertEquals(ERROR, snapshot.observation(METRICS).status());
        }
    }

    @Test
    void waitsForAnExplicitInstanceOrRouteColumnWithoutRetryingAnUnscopedQuery() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        for (String column : List.of("service_instance_id", "http_route")) {
            doThrow(missingColumn(column)).when(executor).executeStrict(anyString());
            var snapshot = store.detect(new DetectionCriteria(
                    "checkout", "commerce", "prod", null, "instance-1", "/orders/{id}", STARTED_AT, DETECTED_AT));
            assertEquals(WAITING, snapshot.observation(METRICS).status());
            assertEquals(ERROR, snapshot.observation(LOGS).status());
            assertEquals(ERROR, snapshot.observation(TRACES).status());
        }
        verify(executor, org.mockito.Mockito.times(6)).executeStrict(anyString());
    }

    @Test
    void keepsPollingWhenTheDirectServerQueryStillNeedsTheFirstHttpRoute() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("FROM greptime_physical_table")) {
                assertTrue(sql.contains("http_route = '/orders/{id}'"));
                throw missingColumn(sql.contains("hertzbeat_collector_id") ? "hertzbeat_collector_id" : "http_route");
            }
            return List.of();
        });
        var snapshot = store.detect(new DetectionCriteria(
                "checkout", "commerce", "prod", null, null, "/orders/{id}", STARTED_AT, DETECTED_AT));
        assertEquals(WAITING, snapshot.observation(METRICS).status());
        verify(executor, org.mockito.Mockito.times(4)).executeStrict(anyString());
    }

    @Test
    void detectsTheFirstServiceWithoutNamespaceEnvironmentOrCollectorColumns() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.equals("DESCRIBE greptime_physical_table")) {
                return List.of(Map.of("Column", "greptime_timestamp"), Map.of("Column", "service_name"));
            }
            if (!sql.contains("FROM greptime_physical_table")) {
                return List.of();
            }
            assertTrue(sql.contains("hertzbeat_workspace_id = 'fulfillment'"));
            assertTrue(sql.contains("service_name = 'checkout'"));
            for (String column : List.of("service_namespace", "deployment_environment_name", "hertzbeat_collector_id")) {
                if (sql.contains(column)) {
                    throw missingColumn(column);
                }
            }
            return List.of(Map.of("last_received_at", STARTED_AT + 100));
        });

        var snapshot = store.detect(criteria("checkout", null, null, null));

        assertReceived(snapshot.observation(METRICS), STARTED_AT + 100);
        verify(executor).executeStrict("DESCRIBE greptime_physical_table");
    }

    @Test
    void rechecksEmptyNamespaceWhenTheColumnAppearsDuringTheFirstExport() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        AtomicInteger scopedQueries = new AtomicInteger();
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.equals("DESCRIBE greptime_physical_table")) {
                return List.of(Map.of("Column", "service_namespace"), Map.of("Column", "greptime_timestamp"));
            }
            if (!sql.contains("FROM greptime_physical_table")) {
                return List.of();
            }
            assertTrue(sql.contains("deployment_environment_name = 'prod'"));
            if (sql.contains("COALESCE(service_namespace, '') = ''")) {
                if (scopedQueries.incrementAndGet() == 1) {
                    throw missingColumn("service_namespace");
                }
                return List.of();
            }
            return List.of(Map.of("last_received_at", STARTED_AT + 4000));
        });

        var snapshot = store.detect(criteria("checkout", null, "prod", null));

        assertEquals(WAITING, snapshot.observation(METRICS).status());
        assertEquals(2, scopedQueries.get());
    }

    @Test
    void preservesRequestedNamespaceAndEnvironmentBeforeTheirFirstExport() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        for (String column : List.of("service_namespace", "deployment_environment_name")) {
            doThrow(missingColumn(column)).when(executor).executeStrict(anyString());
            var snapshot = store.detect(criteria("checkout", "commerce", "prod", null));
            assertEquals(WAITING, snapshot.observation(METRICS).status());
        }
        verify(executor, org.mockito.Mockito.times(6)).executeStrict(anyString());
    }

    @Test
    void doesNotRelaxTheScopeWhenAnyOtherMetricDimensionIsMissing() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        for (String column : List.of("service_name", "greptime_timestamp", "hertzbeat_workspace_id",
                "service_instance_id", "http_route")) {
            doThrow(missingColumn(column)).when(executor).executeStrict(anyString());
            var snapshot = store.detect(criteria("checkout", "commerce", "prod", null));
            assertEquals(ERROR, snapshot.observation(METRICS).status());
        }
        verify(executor, never()).executeStrict("DESCRIBE greptime_physical_table");
    }

    @Test
    void doesNotHideOtherTablesMalformedResponsesOrQueryFailures() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        for (RuntimeException failure : List.of(
                missingTable("other_table", 4001), missingTable("greptime_physical_table", 3000),
                new RuntimeException("connection timeout"),
                HttpClientErrorException.create(HttpStatus.BAD_REQUEST, "Bad Request", HttpHeaders.EMPTY,
                        "not JSON".getBytes(StandardCharsets.UTF_8), StandardCharsets.UTF_8))) {
            doThrow(failure).when(executor).executeStrict(anyString());
            var snapshot = store.detect(criteria("checkout", "commerce", "prod", null));
            assertEquals(ERROR, snapshot.observation(METRICS).status());
            assertEquals(STORAGE_QUERY_FAILED, snapshot.observation(METRICS).errorCode());
        }
    }

    private static RuntimeException missingTable(String table, int code) {
        String body = "{\"code\":" + code
                + ",\"error\":\"Failed to plan SQL: Table not found: greptime.public." + table + "\"}";
        return new RuntimeException("Failed to execute GreptimeDB SQL query", HttpClientErrorException.create(
                HttpStatus.BAD_REQUEST, "Bad Request", HttpHeaders.EMPTY,
                body.getBytes(StandardCharsets.UTF_8), StandardCharsets.UTF_8));
    }

    private static RuntimeException missingColumn(String column) {
        return missingColumn(column, " ");
    }

    private static RuntimeException missingColumn(String column, String suggestion) {
        return plannerFailure(3000, "Failed to plan SQL: No field named " + column + "." + suggestion
                + "Valid fields are greptime_physical_table.greptime_timestamp.");
    }

    private static RuntimeException plannerFailure(int code, String message) {
        String body = org.apache.hertzbeat.common.util.JsonUtil.toJson(Map.of("code", code, "error", message));
        return new RuntimeException("Failed to execute GreptimeDB SQL query", HttpClientErrorException.create(
                HttpStatus.BAD_REQUEST, "Bad Request", HttpHeaders.EMPTY,
                body.getBytes(StandardCharsets.UTF_8), StandardCharsets.UTF_8));
    }

    @Test
    void returnsWaitingWhenNoScopedRowsExistAtOrAfterTheInclusiveBoundary() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of());

        DetectionSnapshot snapshot = store.detect(criteria("checkout", "commerce", "prod", "collector-1"));

        for (SignalObservation observation : snapshot.observations().values()) {
            assertEquals(WAITING, observation.status());
            assertEquals(SIGNAL_NOT_RECEIVED, observation.errorCode());
            assertNull(observation.lastReceivedAt());
        }
        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        verify(executor, org.mockito.Mockito.times(3)).executeStrict(sqlCaptor.capture());
        sqlCaptor.getAllValues().forEach(sql ->
                assertTrue(sql.contains(">= to_timestamp_millis(" + STARTED_AT + ")")));
    }

    @Test
    void constructsTheInclusiveUpperMillisecondWithoutOverflow() {
        GreptimeInstrumentationDetectionQueryFactory queryFactory =
                new GreptimeInstrumentationDetectionQueryFactory("fulfillment");
        DetectionCriteria criteria = new DetectionCriteria(
                "checkout", "commerce", "prod", "collector-1", null, null, STARTED_AT, Long.MAX_VALUE);

        for (Signal signal : Signal.values()) {
            String sql = queryFactory.latestReceivedAt(signal, criteria);
            assertTrue(sql.contains("<= to_timestamp_millis(" + Long.MAX_VALUE + ")"));
            assertFalse(sql.contains(String.valueOf(Long.MIN_VALUE)));
        }
    }

    @Test
    void scopesDirectServerSignalsToRowsWithoutCollectorAttribution() {
        GreptimeInstrumentationDetectionQueryFactory queryFactory =
                new GreptimeInstrumentationDetectionQueryFactory("fulfillment");
        DetectionCriteria directServer = criteria("checkout", "commerce", "prod", null);

        String metrics = queryFactory.latestReceivedAt(METRICS, directServer);
        String logs = queryFactory.latestReceivedAt(LOGS, directServer);
        String traces = queryFactory.latestReceivedAt(TRACES, directServer);

        assertTrue(metrics.contains("hertzbeat_collector_id IS NULL"));
        assertTrue(logs.contains(
                "json_get_string(resource_attributes,'$[\"hertzbeat.collector.id\"]') IS NULL"));
        assertTrue(traces.contains("json_get_string(resource_attributes, '$[\"hertzbeat.collector.id\"]') IS NULL"));
        assertFalse(metrics.contains("hertzbeat_collector IS NULL"));
        assertFalse(logs.contains(
                "json_get_string(resource_attributes,'$[\"hertzbeat.collector\"]') IS NULL"));
        assertFalse(traces.contains("json_get_string(resource_attributes, '$[\"hertzbeat.collector\"]') IS NULL"));
        assertTrue(metrics.contains("service_namespace = 'commerce'"));
        assertTrue(metrics.contains("deployment_environment_name = 'prod'"));
        assertTrue(logs.contains("json_get_string(resource_attributes, '$[\"service.namespace\"]') = 'commerce'"));
        assertTrue(logs.contains(
                "json_get_string(resource_attributes, '$[\"deployment.environment.name\"]') = 'prod'"));
        assertTrue(traces.contains("json_get_string(resource_attributes, '$[\"service.namespace\"]') = 'commerce'"));
        assertTrue(traces.contains("json_get_string(resource_attributes, '$[\"deployment.environment.name\"]') = 'prod'"));
        for (String sql : List.of(metrics, logs, traces)) {
            assertTrue(sql.contains("service_name = 'checkout'"));
            assertTrue(sql.contains(">= to_timestamp_millis(" + STARTED_AT + ")"));
            assertTrue(sql.contains("< to_timestamp_millis(" + (DETECTED_AT + 1) + ")"));
        }

        DetectionCriteria collector = criteria("checkout", "commerce", "prod", "collector-1");
        assertTrue(queryFactory.latestReceivedAt(METRICS, collector)
                .contains("hertzbeat_collector_id = 'collector-1'"));
        assertTrue(queryFactory.latestReceivedAt(LOGS, collector)
                .contains("json_get_string(resource_attributes, '$[\"hertzbeat.collector.id\"]') = 'collector-1'"));
        assertTrue(queryFactory.latestReceivedAt(TRACES, collector)
                .contains("json_get_string(resource_attributes, '$[\"hertzbeat.collector.id\"]') = 'collector-1'"));
    }

    @Test
    void scopesMissingNamespaceAndEnvironmentWithoutBroadeningTheDetectionRange() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("FROM greptime_physical_table")) {
                return List.of(Map.of("last_received_at", STARTED_AT + 1_000));
            }
            if (sql.contains("FROM hertzbeat_otlp_logs")) {
                return List.of(Map.of("last_received_at", STARTED_AT + 2_000));
            }
            return List.of(Map.of("last_received_at", STARTED_AT + 3_000));
        });

        DetectionSnapshot snapshot = store.detect(new DetectionCriteria(
                "checkout", null, null, null, "instance-1", null, STARTED_AT, DETECTED_AT));

        assertReceived(snapshot.observation(METRICS), STARTED_AT + 1_000);
        assertReceived(snapshot.observation(LOGS), STARTED_AT + 2_000);
        assertReceived(snapshot.observation(TRACES), STARTED_AT + 3_000);

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        verify(executor, org.mockito.Mockito.times(3)).executeStrict(sqlCaptor.capture());
        List<String> queries = sqlCaptor.getAllValues();
        String metrics = queries.get(0);
        String logs = queries.get(1);
        String traces = queries.get(2);

        assertTrue(metrics.contains("COALESCE(service_namespace, '') = ''"));
        assertTrue(metrics.contains("COALESCE(deployment_environment_name, '') = ''"));
        assertTrue(logs.contains(
                "COALESCE(json_get_string(resource_attributes, '$[\"service.namespace\"]'), '') = ''"));
        assertTrue(logs.contains(
                "COALESCE(json_get_string(resource_attributes, '$[\"deployment.environment.name\"]'), '') = ''"));
        assertTrue(traces.contains(
                "COALESCE(json_get_string(resource_attributes, '$[\"service.namespace\"]'), '') = ''"));
        assertTrue(traces.contains(
                "COALESCE(json_get_string(resource_attributes, '$[\"deployment.environment.name\"]'), '') = ''"));

        for (String sql : List.of(metrics, logs, traces)) {
            assertTrue(sql.contains("service_name = 'checkout'"));
            assertTrue(sql.contains(">= to_timestamp_millis(" + STARTED_AT + ")"));
            assertTrue(sql.contains("< to_timestamp_millis(" + (DETECTED_AT + 1) + ")"));
            assertFalse(sql.contains(" OR "));
        }
        assertTrue(metrics.contains("hertzbeat_workspace_id = 'fulfillment'"));
        assertTrue(metrics.contains("hertzbeat_collector_id IS NULL"));
        assertTrue(metrics.contains("service_instance_id = 'instance-1'"));
        assertTrue(logs.contains(
                "json_get_string(resource_attributes, '$[\"hertzbeat.workspace_id\"]') = 'fulfillment'"));
        assertTrue(logs.contains(
                "json_get_string(resource_attributes,'$[\"hertzbeat.collector.id\"]') IS NULL"));
        assertTrue(logs.contains(
                "json_get_string(resource_attributes, '$[\"service.instance.id\"]') = 'instance-1'"));
        assertTrue(traces.contains(
                "json_get_string(resource_attributes, '$[\"hertzbeat.workspace_id\"]') = 'fulfillment'"));
        assertTrue(traces.contains(
                "json_get_string(resource_attributes, '$[\"hertzbeat.collector.id\"]') IS NULL"));
        assertTrue(traces.contains(
                "json_get_string(resource_attributes, '$[\"service.instance.id\"]') = 'instance-1'"));
    }

    @Test
    void doesNotAcceptStorageRowOlderThanTheOnboardingBoundary() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString()))
                .thenReturn(List.of(Map.of("last_received_at", STARTED_AT - 1)));

        DetectionSnapshot snapshot = store.detect(criteria("checkout", "commerce", "prod", "collector-1"));

        snapshot.observations().values().forEach(observation -> {
            assertEquals(WAITING, observation.status());
            assertEquals(SIGNAL_NOT_RECEIVED, observation.errorCode());
        });
    }

    @Test
    void doesNotAcceptStorageRowNewerThanTheDetectionBoundary() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString()))
                .thenReturn(List.of(Map.of("last_received_at", DETECTED_AT + 1)));

        DetectionSnapshot snapshot = store.detect(criteria("checkout", "commerce", "prod", "collector-1"));

        snapshot.observations().values().forEach(observation -> {
            assertEquals(WAITING, observation.status());
            assertEquals(SIGNAL_NOT_RECEIVED, observation.errorCode());
        });
    }

    @Test
    void treatsNullAggregateValuesAsWaiting() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString()))
                .thenReturn(List.of(Collections.singletonMap("last_received_at", null)));

        DetectionSnapshot snapshot = store.detect(criteria("checkout", "commerce", "prod", "collector-1"));

        snapshot.observations().values().forEach(observation -> {
            assertEquals(WAITING, observation.status());
            assertEquals(SIGNAL_NOT_RECEIVED, observation.errorCode());
        });
    }

    @Test
    void interpretsZoneLessGreptimeSqlTimestampsAsUtc() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString()))
                .thenReturn(List.of(Map.of("last_received_at", "2024-03-09 16:00:03.003")));

        DetectionSnapshot snapshot = store.detect(criteria("checkout", "commerce", "prod", "collector-1"));

        snapshot.observations().values().forEach(observation ->
                assertReceived(observation, STARTED_AT + 3_003));
    }

    @Test
    void normalizesNumericMillisMicrosAndNanosBeforeApplyingTheDetectionWindow() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        long receivedAt = STARTED_AT + 1_234;
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("FROM greptime_physical_table")) {
                return List.of(Map.of("last_received_at", receivedAt));
            }
            if (sql.contains("FROM hertzbeat_otlp_logs")) {
                return List.of(Map.of("last_received_at", receivedAt * 1_000L));
            }
            return List.of(Map.of("last_received_at", receivedAt * 1_000_000L));
        });

        DetectionSnapshot snapshot = store.detect(criteria("checkout", "commerce", "prod", "collector-1"));

        snapshot.observations().values().forEach(observation -> assertReceived(observation, receivedAt));
    }

    @Test
    void normalizesNumericStringMillisMicrosAndNanosWithoutOverflow() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        long receivedAt = STARTED_AT + 2_345;
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("FROM greptime_physical_table")) {
                return List.of(Map.of("last_received_at", Long.toString(receivedAt)));
            }
            if (sql.contains("FROM hertzbeat_otlp_logs")) {
                return List.of(Map.of("last_received_at", Long.toString(receivedAt * 1_000L)));
            }
            return List.of(Map.of("last_received_at", Long.toString(receivedAt * 1_000_000L)));
        });

        DetectionSnapshot snapshot = store.detect(criteria("checkout", "commerce", "prod", "collector-1"));

        snapshot.observations().values().forEach(observation -> assertReceived(observation, receivedAt));
    }

    @Test
    void containsMalformedTimestampFailuresWithinEachSignalObservation() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString()))
                .thenReturn(List.of(Map.of("last_received_at", "not-a-timestamp")));

        DetectionSnapshot snapshot = store.detect(criteria("checkout", "commerce", "prod", "collector-1"));

        snapshot.observations().values().forEach(observation -> {
            assertEquals(ERROR, observation.status());
            assertEquals(STORAGE_QUERY_FAILED, observation.errorCode());
            assertNull(observation.lastReceivedAt());
        });
    }

    @Test
    void returnsUnavailableForEverySignalWhenGreptimeExecutorIsAbsent() {
        when(executorProvider.getIfAvailable()).thenReturn(null);

        DetectionSnapshot snapshot = store.detect(criteria("checkout", "commerce", "prod", "collector-1"));

        for (SignalObservation observation : snapshot.observations().values()) {
            assertEquals(UNAVAILABLE, observation.status());
            assertEquals(STORAGE_UNAVAILABLE, observation.errorCode());
            assertNull(observation.lastReceivedAt());
        }
        verify(executor, never()).executeStrict(anyString());
    }

    @Test
    void isolatesOneSignalQueryFailureWithoutDiscardingOtherSignalEvidence() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("FROM hertzbeat_otlp_logs")) {
                throw new IllegalStateException("warehouse query unavailable");
            }
            if (sql.contains("FROM greptime_physical_table")) {
                return List.of(Map.of("last_received_at", STARTED_AT));
            }
            return List.of();
        });

        DetectionSnapshot snapshot = store.detect(criteria("checkout", "commerce", "prod", "collector-1"));

        assertReceived(snapshot.observation(METRICS), STARTED_AT);
        assertEquals(ERROR, snapshot.observation(LOGS).status());
        assertEquals(STORAGE_QUERY_FAILED, snapshot.observation(LOGS).errorCode());
        assertNull(snapshot.observation(LOGS).lastReceivedAt());
        assertEquals(WAITING, snapshot.observation(TRACES).status());
    }

    @Test
    void treatsExecutorResolutionFailureAsStorageUnavailable() {
        when(executorProvider.getIfAvailable()).thenThrow(new IllegalStateException("bean unavailable"));

        DetectionSnapshot snapshot = store.detect(criteria("checkout", "commerce", "prod", "collector-1"));

        snapshot.observations().values().forEach(observation -> {
            assertEquals(UNAVAILABLE, observation.status());
            assertEquals(STORAGE_UNAVAILABLE, observation.errorCode());
        });
        verify(executor, never()).executeStrict(anyString());
    }

    private DetectionCriteria criteria(String serviceName, String namespace, String environment, String collectorId) {
        return new DetectionCriteria(
                serviceName, namespace, environment, collectorId, null, null, STARTED_AT, DETECTED_AT);
    }

    private void assertMetricQuery(String sql) {
        assertTrue(sql.contains("MAX(greptime_timestamp)"));
        assertTrue(sql.contains("FROM greptime_physical_table"));
        assertTrue(sql.contains("service_name = 'checkout''s-api'"));
        assertTrue(sql.contains("service_namespace = 'commerce''s'"));
        assertTrue(sql.contains("deployment_environment_name = 'prod''s'"));
        assertTrue(sql.contains("hertzbeat_collector_id = 'collector''s'"));
        assertTrue(sql.contains("service_instance_id = 'checkout''s-7d9'"));
        assertTrue(sql.contains("http_route = '/checkout/{id}''s'"));
        assertTrue(sql.contains("greptime_timestamp >= to_timestamp_millis(" + STARTED_AT + ")"));
        assertTrue(sql.contains("greptime_timestamp < to_timestamp_millis(" + (DETECTED_AT + 1) + ")"));
    }

    private void assertJsonResourceQuery(String sql, String table) {
        assertTrue(sql.contains("MAX(timestamp)"));
        assertTrue(sql.contains("FROM " + table));
        assertTrue(sql.contains("service_name = 'checkout''s-api'"));
        assertTrue(sql.contains("json_get_string(resource_attributes, '$[\"service.namespace\"]') = 'commerce''s'"));
        assertTrue(sql.contains("json_get_string(resource_attributes, '$[\"deployment.environment.name\"]') = 'prod''s'"));
        assertTrue(sql.contains(
                "json_get_string(resource_attributes, '$[\"hertzbeat.collector.id\"]') = 'collector''s'"));
        assertTrue(sql.contains("json_get_string(resource_attributes, '$[\"service.instance.id\"]') = 'checkout''s-7d9'"));
        assertTrue(sql.contains("json_get_string(log_attributes, '$[\"http.route\"]') = '/checkout/{id}''s'"));
        assertTrue(sql.contains("OR trace_id IN (SELECT trace_id FROM hertzbeat_otlp_traces"));
        assertTrue(sql.contains("json_get_string(span_attributes, '$[\"http.route\"]') = '/checkout/{id}''s'"));
        assertTrue(sql.contains("timestamp >= to_timestamp_millis(" + STARTED_AT + ")"));
        assertTrue(sql.contains("timestamp < to_timestamp_millis(" + (DETECTED_AT + 1) + ")"));
    }

    private void assertNativeTraceResourceQuery(String sql) {
        assertTrue(sql.contains("MAX(timestamp)"));
        assertTrue(sql.contains("FROM hertzbeat_otlp_traces"));
        assertTrue(sql.contains("service_name = 'checkout''s-api'"));
        assertTrue(sql.contains("json_get_string(resource_attributes, '$[\"service.namespace\"]') = 'commerce''s'"));
        assertTrue(sql.contains("json_get_string(resource_attributes, '$[\"deployment.environment.name\"]') = 'prod''s'"));
        assertTrue(sql.contains("json_get_string(resource_attributes, '$[\"hertzbeat.collector.id\"]') = 'collector''s'"));
        assertTrue(sql.contains("json_get_string(resource_attributes, '$[\"service.instance.id\"]') = 'checkout''s-7d9'"));
        assertTrue(sql.contains("json_get_string(span_attributes, '$[\"http.route\"]') = '/checkout/{id}''s'"));
        assertTrue(sql.contains("timestamp >= to_timestamp_millis(" + STARTED_AT + ")"));
        assertTrue(sql.contains("timestamp < to_timestamp_millis(" + (DETECTED_AT + 1) + ")"));
        assertFalse(sql.contains("resource_attributes.http.route"));
    }

    private void assertReceived(SignalObservation observation, long expectedTimestamp) {
        assertEquals(RECEIVED, observation.status());
        assertEquals(expectedTimestamp, observation.lastReceivedAt());
        assertNull(observation.errorCode());
    }
}
