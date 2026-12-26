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

import com.google.common.collect.Lists;
import org.apache.hertzbeat.alert.calculate.periodic.PeriodicAlertRuleScheduler;
import org.apache.hertzbeat.alert.dao.AlertDefineDao;
import org.apache.hertzbeat.alert.service.impl.AlertDefineServiceImpl;
import org.apache.hertzbeat.base.dao.LabelDao;
import org.apache.hertzbeat.base.service.LabelService;
import org.apache.hertzbeat.common.cache.CacheFactory;
import org.apache.hertzbeat.common.entity.alerter.AlertDefine;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.warehouse.store.history.tsdb.HistoryDataReader;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockedStatic;
import org.mockito.Mockito;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.apache.hertzbeat.common.constants.CommonConstants.LOG_ALERT_THRESHOLD_TYPE_PERIODIC;
import static org.apache.hertzbeat.common.constants.CommonConstants.LOG_ALERT_THRESHOLD_TYPE_REALTIME;
import static org.apache.hertzbeat.common.constants.CommonConstants.METRIC_ALERT_THRESHOLD_TYPE_PERIODIC;
import static org.apache.hertzbeat.common.constants.CommonConstants.METRIC_ALERT_THRESHOLD_TYPE_REALTIME;
import static org.apache.hertzbeat.common.constants.CommonConstants.TRACE_ALERT_THRESHOLD_TYPE_PERIODIC;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.any;
import static org.mockito.Mockito.anySet;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Test case for {@link AlertDefineService}
 */
@ExtendWith(MockitoExtension.class)
class AlertDefineServiceTest {

    private AlertDefine alertDefine;

    @Mock
    private AlertDefineDao alertDefineDao;

    @Mock
    private LabelService labelService;

    @Mock
    private LabelDao labelDao;

    @Mock
    private PeriodicAlertRuleScheduler periodicAlertRuleScheduler;

    @Mock
    private List<AlertDefineImExportService> alertDefineImExportServiceList;

    @Mock
    private DataSourceService dataSourceService;

    @InjectMocks
    private AlertDefineServiceImpl alertDefineService;

    @Test
    void selfMetricWriteMustMatchTheAuthorizedSource() {
        alertDefine.setAnnotations(Map.of("hertzbeat_metric_source", "self", "hertzbeat_metric_datasource", "Greptime-promql"));
        alertDefine.setType(METRIC_ALERT_THRESHOLD_TYPE_PERIODIC);
        alertDefine.setDatasource("promql");
        assertThrows(IllegalArgumentException.class, () -> alertDefineService.validate(alertDefine, false));
    }

    @BeforeEach
    void setUp() {
        ReflectionTestUtils.setField(this.alertDefineService, "alertDefineDao", alertDefineDao);
        ReflectionTestUtils.setField(this.alertDefineService, "periodicAlertRuleScheduler", periodicAlertRuleScheduler);
        ReflectionTestUtils.setField(this.alertDefineService, "labelService", labelService);
        ReflectionTestUtils.setField(this.alertDefineService, "labelDao", labelDao);

        this.alertDefine = AlertDefine.builder()
                .id(1L)
                .expr("1 > 0")
                .times(1)
                .template("template")
                .creator("tom")
                .modifier("tom")
                .build();
    }

    @Test
    void validate() {
        assertDoesNotThrow(() -> alertDefineService.validate(alertDefine, true));
        assertDoesNotThrow(() -> alertDefineService.validate(alertDefine, false));
    }

    @Test
    void validateRejectsNonPositivePeriodForRealtimeLog() {
        AlertDefine missingPeriod = AlertDefine.builder()
                .id(1L).type(LOG_ALERT_THRESHOLD_TYPE_REALTIME).expr("1 > 0").build();
        AlertDefine zeroPeriod = AlertDefine.builder()
                .id(1L).type(LOG_ALERT_THRESHOLD_TYPE_REALTIME).expr("1 > 0").period(0).build();
        AlertDefine negativePeriod = AlertDefine.builder()
                .id(1L).type(LOG_ALERT_THRESHOLD_TYPE_REALTIME).expr("1 > 0").period(-5).build();
        AlertDefine validPeriod = AlertDefine.builder()
                .id(1L).type(LOG_ALERT_THRESHOLD_TYPE_REALTIME).expr("1 > 0").period(60).build();

        assertDoesNotThrow(() -> alertDefineService.validate(missingPeriod, false));
        assertThrows(IllegalArgumentException.class, () -> alertDefineService.validate(zeroPeriod, false));
        assertThrows(IllegalArgumentException.class, () -> alertDefineService.validate(negativePeriod, true));
        assertDoesNotThrow(() -> alertDefineService.validate(validPeriod, false));
    }

    @Test
    void addAlertDefine() {
        assertThrows(IllegalArgumentException.class, () -> alertDefineService.addAlertDefine(alertDefine));
        alertDefine.setId(null);
        assertDoesNotThrow(() -> this.alertDefineService.addAlertDefine(alertDefine));
        when(alertDefineDao.saveAndFlush(alertDefine)).thenThrow(new RuntimeException());
        assertThrows(RuntimeException.class, () -> this.alertDefineService.addAlertDefine(alertDefine));
    }

    @Test
    void modifyAlertDefine() {
        AlertDefine alertDefine = AlertDefine.builder().id(1L).build();
        when(alertDefineDao.findOne(any(Specification.class))).thenReturn(Optional.of(alertDefine));
        when(alertDefineDao.saveAndFlush(alertDefine)).thenReturn(alertDefine);
        assertDoesNotThrow(() -> this.alertDefineService.modifyAlertDefine(alertDefine));
        reset();
        when(alertDefineDao.saveAndFlush(alertDefine)).thenThrow(new RuntimeException());
        assertThrows(RuntimeException.class, () -> this.alertDefineService.modifyAlertDefine(alertDefine));
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void editPreservesStoredCreationAudit(boolean legacy) {
        var created = LocalDateTime.of(2026, 1, 1, 12, 0);
        var stored = AlertDefine.builder().id(1L).workspaceId("default")
                .creator(legacy ? null : "author").gmtCreate(legacy ? null : created).build();
        var edit = AlertDefine.builder().id(1L).name("Updated rule")
                .creator(legacy ? "editor" : null).gmtCreate(legacy ? created : null).build();
        when(alertDefineDao.findOne(any(Specification.class))).thenReturn(Optional.of(stored));

        alertDefineService.modifyAlertDefine(edit);

        verify(alertDefineDao).saveAndFlush(edit);
        assertEquals(stored.getCreator(), edit.getCreator());
        assertEquals(stored.getGmtCreate(), edit.getGmtCreate());
        assertEquals("default", edit.getWorkspaceId());
    }

    @Test
    void deleteAlertDefine() {
        long id = 1L;
        when(alertDefineDao.findBy(any(Specification.class), any())).thenReturn(Set.of(id));
        alertDefineService.deleteAlertDefine(id);
        verify(alertDefineDao).deleteAlertDefinesByIdIn(Set.of(id));
        verify(periodicAlertRuleScheduler).cancelSchedule(id);
    }

    @Test
    void disableUsesOnlyTheSavedDefinitionInTheCurrentWorkspace() {
        alertDefine.setEnable(true);
        when(alertDefineDao.findOne(any(Specification.class))).thenReturn(Optional.of(alertDefine), Optional.empty());
        alertDefineService.disableAlertDefine(alertDefine.getId());
        assertEquals(false, alertDefine.isEnable());
        verify(periodicAlertRuleScheduler).cancelSchedule(alertDefine.getId());
        assertThrows(IllegalArgumentException.class, () -> alertDefineService.disableAlertDefine(alertDefine.getId()));
        Mockito.verifyNoInteractions(dataSourceService);
    }

    @Test
    void existingSelfRuleCannotLoseItsStorageBindingOnEdit() {
        var stored = AlertDefine.builder().id(alertDefine.getId()).workspaceId("owner")
                .annotations(Map.of("hertzbeat_metric_source", "self")).build();
        when(alertDefineDao.findOne(any(Specification.class))).thenReturn(Optional.of(stored));
        assertThrows(IllegalArgumentException.class, () -> alertDefineService.modifyAlertDefine(alertDefine));
        verify(alertDefineDao, Mockito.never()).saveAndFlush(any());
        Mockito.verifyNoInteractions(periodicAlertRuleScheduler);
    }

    @Test
    void legacyDefinitionRejectsNativeWindowWithoutItsImmutableOwner() {
        var stored = AlertDefine.builder().id(alertDefine.getId()).datasource("promql").build();
        alertDefine.setType(METRIC_ALERT_THRESHOLD_TYPE_PERIODIC);
        alertDefine.setDatasource("metric_window");
        alertDefine.setAnnotations(Map.of("hertzbeat_metric_datasource", "greptime-sql"));
        when(alertDefineDao.findOne(any(Specification.class))).thenReturn(Optional.of(stored));
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("default");
        try {
            assertThrows(IllegalArgumentException.class, () -> alertDefineService.modifyAlertDefine(alertDefine));
            verify(alertDefineDao, Mockito.never()).saveAndFlush(any());
            Mockito.verifyNoInteractions(periodicAlertRuleScheduler);
        } finally {
            AuthTokenRequestContext.clear();
        }
    }

    @Test
    void unavailableRuleCannotBeEditedOrScheduled() {
        when(alertDefineDao.findOne(any(Specification.class))).thenReturn(Optional.empty());
        assertThrows(IllegalArgumentException.class, () -> alertDefineService.modifyAlertDefine(alertDefine));
        Mockito.verifyNoInteractions(labelService, periodicAlertRuleScheduler);
        verify(alertDefineDao, Mockito.never()).saveAndFlush(any());
    }

    @Test
    void getAlertDefine() {
        when(alertDefineDao.findOne(any(Specification.class))).thenReturn(Optional.of(alertDefine));
        assertEquals(alertDefine, alertDefineService.getAlertDefine(alertDefine.getId()));
    }

    @Test
    void deleteAlertDefines() {
        when(alertDefineDao.findBy(any(Specification.class), any())).thenReturn(Set.of());
        alertDefineService.deleteAlertDefines(Set.of(1L));
        verify(alertDefineDao, Mockito.never()).deleteAlertDefinesByIdIn(anySet());
        Mockito.verifyNoInteractions(periodicAlertRuleScheduler);
    }

    @Test
    void addAlertDefineSchedulesOnlyAfterCommitWhenTransactionActive() {
        alertDefine.setId(null);
        TransactionSynchronizationManager.initSynchronization();
        try {
            when(alertDefineDao.saveAndFlush(alertDefine)).thenReturn(alertDefine);
            alertDefineService.addAlertDefine(alertDefine);

            verify(periodicAlertRuleScheduler, never()).updateSchedule(any());

            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(TransactionSynchronization::afterCommit);

            verify(periodicAlertRuleScheduler, times(1)).updateSchedule(alertDefine);
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void addAlertDefineDoesNotScheduleWhenTransactionRollsBack() {
        alertDefine.setId(null);
        TransactionSynchronizationManager.initSynchronization();
        try {
            when(alertDefineDao.saveAndFlush(alertDefine)).thenReturn(alertDefine);
            alertDefineService.addAlertDefine(alertDefine);

            verify(periodicAlertRuleScheduler, never()).updateSchedule(any());

            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(synchronization -> synchronization.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));

            verify(periodicAlertRuleScheduler, never()).updateSchedule(any());
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void deleteAlertDefineCancelsOnlyAfterCommitWhenTransactionActive() {
        TransactionSynchronizationManager.initSynchronization();
        try {
            when(alertDefineDao.findBy(any(Specification.class), any())).thenReturn(Set.of(1L));
            doNothing().when(alertDefineDao).deleteAlertDefinesByIdIn(anySet());
            alertDefineService.deleteAlertDefine(1L);

            verify(periodicAlertRuleScheduler, never()).cancelSchedule(any());

            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(TransactionSynchronization::afterCommit);

            verify(periodicAlertRuleScheduler, times(1)).cancelSchedule(1L);
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void deleteAlertDefinesCancelsOnlyAfterCommitWhenTransactionActive() {
        TransactionSynchronizationManager.initSynchronization();
        try {
            when(alertDefineDao.findBy(any(Specification.class), any())).thenReturn(Set.of(1L, 2L));
            doNothing().when(alertDefineDao).deleteAlertDefinesByIdIn(anySet());
            alertDefineService.deleteAlertDefines(Set.of(1L, 2L));

            verify(periodicAlertRuleScheduler, never()).cancelSchedule(any());

            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(TransactionSynchronization::afterCommit);

            verify(periodicAlertRuleScheduler, times(1)).cancelSchedule(1L);
            verify(periodicAlertRuleScheduler, times(1)).cancelSchedule(2L);
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void getAlertDefines() {
        when(alertDefineDao.findAll(any(Specification.class), any(PageRequest.class))).thenReturn(Page.empty());
        assertNotNull(alertDefineService.getAlertDefines(null, null, "id", "desc", 1, 10));
        verify(alertDefineDao, times(1)).findAll(any(Specification.class), any(PageRequest.class));
    }

    @Test
    void getDefinePreview() {
        String expr = "http_server_requests_seconds_count > 10";

        Map<String, Object> countValue1 = new HashMap<>() {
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
        };
        when(dataSourceService.calculatePreview(eq("promql"), eq(expr))).thenReturn(Lists.newArrayList(countValue1));
        List<Map<String, Object>> result = alertDefineService.getDefinePreview("promql", METRIC_ALERT_THRESHOLD_TYPE_PERIODIC, expr);
        assertNotNull(result);
        assertEquals(1307, result.get(0).get("__value__"));

        result = alertDefineService.getDefinePreview("promql", METRIC_ALERT_THRESHOLD_TYPE_PERIODIC, null);
        assertEquals(0, result.size());

        result = alertDefineService.getDefinePreview("promql", METRIC_ALERT_THRESHOLD_TYPE_REALTIME, null);
        assertEquals(0, result.size());
    }

    @Test
    void getDefinePreviewPreservesDatasourceExecutionFailure() {
        String expr = "up > 0";
        when(dataSourceService.calculatePreview("promql", expr))
                .thenThrow(new AlertExpressionException("Preview query execution failed"));

        assertThrows(AlertExpressionException.class,
                () -> alertDefineService.getDefinePreview("promql", METRIC_ALERT_THRESHOLD_TYPE_PERIODIC, expr));
    }

    @Test
    void getDefinePreviewCapsReturnedTelemetryRows() {
        String expr = "up > 0";
        List<Map<String, Object>> rows = java.util.stream.IntStream.range(0, 101)
                .mapToObj(index -> Map.<String, Object>of("__value__", index))
                .toList();
        when(dataSourceService.calculatePreview("promql", expr)).thenReturn(rows);

        List<Map<String, Object>> result =
                alertDefineService.getDefinePreview("promql", METRIC_ALERT_THRESHOLD_TYPE_PERIODIC, expr);

        assertEquals(100, result.size());
    }

    @Test
    void getDefinePreviewSupportsPeriodicTraceSql() {
        String expr = "SELECT service_name, 0.2 AS __value__ FROM hertzbeat_apm_red_v2_1m";
        Map<String, Object> row = Map.of("service_name", "checkout", "__value__", 0.2D);
        when(dataSourceService.queryPreview(eq("sql"), eq(expr), eq(TRACE_ALERT_THRESHOLD_TYPE_PERIODIC)))
                .thenReturn(List.of(row));

        List<Map<String, Object>> result =
                alertDefineService.getDefinePreview("sql", TRACE_ALERT_THRESHOLD_TYPE_PERIODIC, expr);

        assertEquals(1, result.size());
        assertEquals(0.2D, result.get(0).get("__value__"));
    }

    @Test
    void getDefinePreviewPreservesPeriodicLogAndTraceExecutionFailures() {
        String logExpr = "SELECT * FROM hertzbeat_logs";
        String traceExpr = "SELECT __value__ FROM hertzbeat_apm_red_v2_1m";
        AlertExpressionException safeFailure = new AlertExpressionException("Preview query execution failed");
        when(dataSourceService.queryPreview("sql", logExpr, LOG_ALERT_THRESHOLD_TYPE_PERIODIC))
                .thenThrow(safeFailure);
        when(dataSourceService.queryPreview("sql", traceExpr, TRACE_ALERT_THRESHOLD_TYPE_PERIODIC))
                .thenThrow(safeFailure);

        assertThrows(AlertExpressionException.class,
                () -> alertDefineService.getDefinePreview("sql", LOG_ALERT_THRESHOLD_TYPE_PERIODIC, logExpr));
        assertThrows(AlertExpressionException.class,
                () -> alertDefineService.getDefinePreview("sql", TRACE_ALERT_THRESHOLD_TYPE_PERIODIC, traceExpr));
    }

    @Test
    void getDefinePreviewValidatesRealtimeLogExpression() {
        HistoryDataReader historyDataReader = Mockito.mock(HistoryDataReader.class);
        ReflectionTestUtils.setField(this.alertDefineService, "historyDataReaders", List.of(historyDataReader));
        when(historyDataReader.queryLogsByMultipleConditionsWithPagination(
                any(), any(), any(), any(), any(), any(), any(), eq(0), eq(50)))
                .thenReturn(List.of(
                        LogEntry.builder()
                                .timeUnixNano(1710000000000000000L)
                                .severityText("INFO")
                                .body("checkout started")
                                .build(),
                        LogEntry.builder()
                                .timeUnixNano(1710000001000000000L)
                                .severityText("ERROR")
                                .body("checkout timeout")
                                .traceId("trace-1")
                                .spanId("span-1")
                                .build()
                ));

        List<Map<String, Object>> result = alertDefineService.getDefinePreview(
                "jexl",
                LOG_ALERT_THRESHOLD_TYPE_REALTIME,
                "log.severityText == 'ERROR' && contains(log.body, 'timeout')");

        assertEquals(1, result.size());
        assertEquals("log_sample", result.get(0).get("preview_mode"));
        assertEquals(LOG_ALERT_THRESHOLD_TYPE_REALTIME, result.get(0).get("type"));
        assertEquals("ERROR", result.get(0).get("severityText"));
        assertEquals("checkout timeout", result.get(0).get("body"));
        assertEquals("trace-1", result.get(0).get("traceId"));
    }

    @Test
    void getDefinePreviewRejectsInvalidRealtimeLogExpression() {
        AlertExpressionException exception = assertThrows(AlertExpressionException.class,
                () -> alertDefineService.getDefinePreview(
                        "jexl",
                        LOG_ALERT_THRESHOLD_TYPE_REALTIME,
                        "log.severityText =="));

        assertTrue(exception.getMessage().startsWith("Realtime alert expression is invalid:"));
    }

    @Test
    void getDefinePreviewRejectsPeriodicTraceSqlWithoutValueColumn() {
        String expr = "SELECT service_name FROM hertzbeat_apm_red_v2_1m";
        when(dataSourceService.queryPreview(eq("sql"), eq(expr), eq(TRACE_ALERT_THRESHOLD_TYPE_PERIODIC)))
                .thenReturn(List.of(Map.of("service_name", "checkout")));

        AlertExpressionException exception = assertThrows(AlertExpressionException.class,
                () -> alertDefineService.getDefinePreview("sql", TRACE_ALERT_THRESHOLD_TYPE_PERIODIC, expr));

        assertEquals("Trace alert preview SQL must return __value__ column", exception.getMessage());
    }

    @Test
    void getMetricsRealTimeAlertDefines() {
        // Test cache hit scenario
        List<AlertDefine> cachedAlertDefines = Lists.newArrayList(
                AlertDefine.builder().id(1L).type(METRIC_ALERT_THRESHOLD_TYPE_REALTIME).enable(true).build(),
                AlertDefine.builder().id(2L).type(METRIC_ALERT_THRESHOLD_TYPE_REALTIME).enable(true).build()
        );

        try (MockedStatic<CacheFactory> cacheFactoryMock = Mockito.mockStatic(CacheFactory.class)) {
            // Mock cache hit
            cacheFactoryMock.when(CacheFactory::getMetricsAlertDefineCache).thenReturn(cachedAlertDefines);

            List<AlertDefine> result = alertDefineService.getMetricsRealTimeAlertDefines();

            assertNotNull(result);
            assertEquals(2, result.size());
            assertEquals(1L, result.get(0).getId());
            assertEquals(2L, result.get(1).getId());

            // Verify no database query was called
            verify(alertDefineDao, times(0)).findAlertDefinesByTypeAndEnableTrue(any());
            cacheFactoryMock.verify(() -> CacheFactory.setMetricsAlertDefineCache(any()), times(0));
        }

        // Test cache miss scenario
        List<AlertDefine> dbAlertDefines = Lists.newArrayList(
                AlertDefine.builder().id(3L).type(METRIC_ALERT_THRESHOLD_TYPE_REALTIME).enable(true).build()
        );

        try (MockedStatic<CacheFactory> cacheFactoryMock = Mockito.mockStatic(CacheFactory.class)) {
            // Mock cache miss
            cacheFactoryMock.when(CacheFactory::getMetricsAlertDefineCache).thenReturn(null);
            when(alertDefineDao.findAlertDefinesByTypeAndEnableTrue(METRIC_ALERT_THRESHOLD_TYPE_REALTIME))
                    .thenReturn(dbAlertDefines);

            List<AlertDefine> result = alertDefineService.getMetricsRealTimeAlertDefines();

            assertNotNull(result);
            assertEquals(1, result.size());
            assertEquals(3L, result.get(0).getId());

            // Verify database query and cache setting were called
            verify(alertDefineDao, times(1)).findAlertDefinesByTypeAndEnableTrue(METRIC_ALERT_THRESHOLD_TYPE_REALTIME);
            cacheFactoryMock.verify(() -> CacheFactory.setMetricsAlertDefineCache(dbAlertDefines), times(1));
        }
    }

    @Test
    void getLogRealTimeAlertDefines() {
        // Test cache hit scenario
        List<AlertDefine> cachedAlertDefines = Lists.newArrayList(
                AlertDefine.builder().id(4L).type(LOG_ALERT_THRESHOLD_TYPE_REALTIME).enable(true).build(),
                AlertDefine.builder().id(5L).type(LOG_ALERT_THRESHOLD_TYPE_REALTIME).enable(true).build()
        );

        try (MockedStatic<CacheFactory> cacheFactoryMock = Mockito.mockStatic(CacheFactory.class)) {
            // Mock cache hit
            cacheFactoryMock.when(CacheFactory::getLogAlertDefineCache).thenReturn(cachedAlertDefines);

            List<AlertDefine> result = alertDefineService.getLogRealTimeAlertDefines();

            assertNotNull(result);
            assertEquals(2, result.size());
            assertEquals(4L, result.get(0).getId());
            assertEquals(5L, result.get(1).getId());

            // Verify no database query was called
            verify(alertDefineDao, times(0)).findAlertDefinesByTypeAndEnableTrue(any());
            cacheFactoryMock.verify(() -> CacheFactory.setLogAlertDefineCache(any()), times(0));
        }

        // Test cache miss scenario
        List<AlertDefine> dbAlertDefines = Lists.newArrayList(
                AlertDefine.builder().id(6L).type(LOG_ALERT_THRESHOLD_TYPE_REALTIME).enable(true).build()
        );

        try (MockedStatic<CacheFactory> cacheFactoryMock = Mockito.mockStatic(CacheFactory.class)) {
            // Mock cache miss
            cacheFactoryMock.when(CacheFactory::getLogAlertDefineCache).thenReturn(null);
            when(alertDefineDao.findAlertDefinesByTypeAndEnableTrue(LOG_ALERT_THRESHOLD_TYPE_REALTIME))
                    .thenReturn(dbAlertDefines);

            List<AlertDefine> result = alertDefineService.getLogRealTimeAlertDefines();

            assertNotNull(result);
            assertEquals(1, result.size());
            assertEquals(6L, result.get(0).getId());

            // Verify database query and cache setting were called
            verify(alertDefineDao, times(1)).findAlertDefinesByTypeAndEnableTrue(LOG_ALERT_THRESHOLD_TYPE_REALTIME);
            cacheFactoryMock.verify(() -> CacheFactory.setLogAlertDefineCache(dbAlertDefines), times(1));
        }
    }

    @Test
    void getAlertDefinesByType() {
        List<AlertDefine> mockAlertDefines = Lists.newArrayList(
                AlertDefine.builder().id(7L).type(METRIC_ALERT_THRESHOLD_TYPE_REALTIME).enable(true).build(),
                AlertDefine.builder().id(8L).type(METRIC_ALERT_THRESHOLD_TYPE_REALTIME).enable(true).build()
        );

        // Test valid metric realtime alert type
        when(alertDefineDao.findAlertDefinesByTypeAndEnableTrue(METRIC_ALERT_THRESHOLD_TYPE_REALTIME))
                .thenReturn(mockAlertDefines);

        List<AlertDefine> result = alertDefineService.getAlertDefinesByType(METRIC_ALERT_THRESHOLD_TYPE_REALTIME);

        assertNotNull(result);
        assertEquals(2, result.size());
        assertEquals(7L, result.get(0).getId());
        assertEquals(8L, result.get(1).getId());
        verify(alertDefineDao, times(1)).findAlertDefinesByTypeAndEnableTrue(METRIC_ALERT_THRESHOLD_TYPE_REALTIME);

        // Test valid metric periodic alert type
        reset(alertDefineDao);
        when(alertDefineDao.findAlertDefinesByTypeAndEnableTrue(METRIC_ALERT_THRESHOLD_TYPE_PERIODIC))
                .thenReturn(Lists.newArrayList());

        result = alertDefineService.getAlertDefinesByType(METRIC_ALERT_THRESHOLD_TYPE_PERIODIC);

        assertNotNull(result);
        assertEquals(0, result.size());
        verify(alertDefineDao, times(1)).findAlertDefinesByTypeAndEnableTrue(METRIC_ALERT_THRESHOLD_TYPE_PERIODIC);

        // Test valid log realtime alert type
        reset(alertDefineDao);
        when(alertDefineDao.findAlertDefinesByTypeAndEnableTrue(LOG_ALERT_THRESHOLD_TYPE_REALTIME))
                .thenReturn(mockAlertDefines);

        result = alertDefineService.getAlertDefinesByType(LOG_ALERT_THRESHOLD_TYPE_REALTIME);

        assertNotNull(result);
        assertEquals(2, result.size());
        verify(alertDefineDao, times(1)).findAlertDefinesByTypeAndEnableTrue(LOG_ALERT_THRESHOLD_TYPE_REALTIME);

        // Test valid log periodic alert type
        reset(alertDefineDao);
        when(alertDefineDao.findAlertDefinesByTypeAndEnableTrue(LOG_ALERT_THRESHOLD_TYPE_PERIODIC))
                .thenReturn(Lists.newArrayList());

        result = alertDefineService.getAlertDefinesByType(LOG_ALERT_THRESHOLD_TYPE_PERIODIC);

        assertNotNull(result);
        assertEquals(0, result.size());
        verify(alertDefineDao, times(1)).findAlertDefinesByTypeAndEnableTrue(LOG_ALERT_THRESHOLD_TYPE_PERIODIC);

        // Test valid trace periodic alert type
        reset(alertDefineDao);
        when(alertDefineDao.findAlertDefinesByTypeAndEnableTrue(TRACE_ALERT_THRESHOLD_TYPE_PERIODIC))
                .thenReturn(Lists.newArrayList());

        result = alertDefineService.getAlertDefinesByType(TRACE_ALERT_THRESHOLD_TYPE_PERIODIC);

        assertNotNull(result);
        assertEquals(0, result.size());
        verify(alertDefineDao, times(1)).findAlertDefinesByTypeAndEnableTrue(TRACE_ALERT_THRESHOLD_TYPE_PERIODIC);

        // Test empty string type
        assertThrows(IllegalArgumentException.class, () -> alertDefineService.getAlertDefinesByType(""));

        // Test null type
        assertThrows(IllegalArgumentException.class, () -> alertDefineService.getAlertDefinesByType(null));

        // Test invalid type
        assertThrows(IllegalArgumentException.class, () -> alertDefineService.getAlertDefinesByType("invalid_type"));
    }


    @Test
    void periodicRuleWritesValidateTheSameBudgetAndSyntaxWithoutReadingSamples() {
        ReflectionTestUtils.setField(alertDefineService, "dataSourceService",
                new org.apache.hertzbeat.alert.service.impl.DataSourceServiceImpl(List.of()));
        alertDefine.setType(METRIC_ALERT_THRESHOLD_TYPE_PERIODIC);
        String prefix = "promql('load') >= -0";
        alertDefine.setExpr(prefix + " ".repeat(8192 - prefix.length()));
        assertDoesNotThrow(() -> alertDefineService.validate(alertDefine, false));
        for (String expr : List.of(alertDefine.getExpr() + " ", "promql('load[25h]') > 0", "promql('load') > --1",
                "promql('load') > 1e999", " ")) {
            alertDefine.setExpr(expr);
            assertThrows(IllegalArgumentException.class, () -> alertDefineService.validate(alertDefine, false));
            assertThrows(IllegalArgumentException.class, () -> alertDefineService.validate(alertDefine, true));
        }
    }

}
