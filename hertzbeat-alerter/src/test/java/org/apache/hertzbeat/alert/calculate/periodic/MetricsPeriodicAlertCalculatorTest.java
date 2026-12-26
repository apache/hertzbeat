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

package org.apache.hertzbeat.alert.calculate.periodic;

import org.apache.hertzbeat.alert.calculate.AlarmCacheManager;
import org.apache.hertzbeat.alert.dao.SingleAlertDao;
import org.apache.hertzbeat.alert.reduce.AlarmCommonReduce;
import org.apache.hertzbeat.alert.service.DataSourceService;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.alerter.AlertDefine;
import org.apache.hertzbeat.common.entity.alerter.SingleAlert;
import org.apache.hertzbeat.common.observability.gateway.SelfTelemetryProperties;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySource;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Test case for {@link MetricsPeriodicAlertCalculator}
 */
@ExtendWith(MockitoExtension.class)
class MetricsPeriodicAlertCalculatorTest {

    @Mock
    private DataSourceService dataSourceService;

    @Mock
    private AlarmCommonReduce alarmCommonReduce;

    @Mock
    private AlarmCacheManager alarmCacheManager;

    @Mock
    private SelfTelemetryProperties selfTelemetry;

    private MetricsPeriodicAlertCalculator periodicAlertCalculator;

    private AlertDefine rule;

    @Test
    void testFiringAlertNotRecreatedOrResentOnSubsequentMatches() throws Exception {
        AlarmCacheManager cacheManager = spy(new AlarmCacheManager(mock(SingleAlertDao.class)));
        MetricsPeriodicAlertCalculator calculator =
                calculator(cacheManager);
        when(dataSourceService.calculate(anyString(), anyString()))
                .thenAnswer(invocation -> List.of(matchedResult()));

        calculator.calculate(rule);
        SingleAlert firstFiring = cacheManager.getFiringAlerts(rule.getId()).values().iterator().next();
        long firstStartAt = firstFiring.getStartAt();

        Thread.sleep(5);
        calculator.calculate(rule);
        calculator.calculate(rule);

        SingleAlert currentFiring = cacheManager.getFiringAlerts(rule.getId()).values().iterator().next();
        assertSame(firstFiring, currentFiring);
        assertEquals(firstStartAt, currentFiring.getStartAt());
        assertTrue(currentFiring.getActiveAt() > firstStartAt);
        verify(cacheManager, times(1)).putFiring(eq(rule.getId()), anyString(), any());
        verify(alarmCommonReduce, times(1)).reduceAndSendPeriodicAlarm(eq("default"), any(), anyString());
    }

    @Test
    void testFiringAlertDoesNotReturnToPendingWhenTimesGreaterThanOne() {
        rule.setTimes(2);
        AlarmCacheManager cacheManager = spy(new AlarmCacheManager(mock(SingleAlertDao.class)));
        MetricsPeriodicAlertCalculator calculator =
                calculator(cacheManager);
        when(dataSourceService.calculate(anyString(), anyString()))
                .thenAnswer(invocation -> List.of(matchedResult()));

        calculator.calculate(rule);
        verify(alarmCommonReduce, never()).reduceAndSendPeriodicAlarm(eq("default"), any(), anyString());
        calculator.calculate(rule);
        verify(alarmCommonReduce, times(1)).reduceAndSendPeriodicAlarm(eq("default"), any(), anyString());

        for (int i = 0; i < 4; i++) {
            calculator.calculate(rule);
        }
        assertTrue(cacheManager.getPendingAlerts(rule.getId()).isEmpty());
        assertEquals(1, cacheManager.getFiringAlerts(rule.getId()).size());
        verify(cacheManager, times(1)).putPending(eq(rule.getId()), anyString(), any());
        verify(alarmCommonReduce, times(1)).reduceAndSendPeriodicAlarm(eq("default"), any(), anyString());
    }

    private static Map<String, Object> matchedResult() {
        Map<String, Object> result = new HashMap<>();
        result.put("__value__", 95.0);
        result.put("__timestamp__", System.currentTimeMillis());
        result.put("instance", "node-1");
        return result;
    }

    private MetricsPeriodicAlertCalculator calculator(AlarmCacheManager cache) {
        return new MetricsPeriodicAlertCalculator(dataSourceService, new PeriodicThresholdEvaluator(alarmCommonReduce, cache), selfTelemetry);
    }

    @Test
    void scheduledSelfReadsUseTheConfiguredDatabaseOnlyForItsSavedOwner() {
        rule.setType("periodic_metric");
        rule.setDatasource("promql");
        rule.setAnnotations(Map.of("hertzbeat_metric_source", "self", "hertzbeat_metric_datasource", "Greptime-promql"));
        rule.setWorkspaceId("owner");
        when(selfTelemetry.isReady()).thenReturn(true);
        when(selfTelemetry.getWorkspaceId()).thenReturn("owner");
        when(selfTelemetry.getDatabase()).thenReturn("self_metrics");
        when(dataSourceService.calculate("promql", rule.getExpr(), "Greptime-promql")).thenAnswer(invocation -> {
            assertEquals(new TelemetrySourceContext.Route(TelemetrySource.SELF, "self_metrics", "owner"), TelemetrySourceContext.capture());
            return List.of();
        });
        periodicAlertCalculator.calculate(rule);
        rule.setWorkspaceId("other");
        periodicAlertCalculator.calculate(rule);
        rule.setWorkspaceId(null);
        periodicAlertCalculator.calculate(rule);
        verify(dataSourceService).calculate("promql", rule.getExpr(), "Greptime-promql");
        assertNull(TelemetrySourceContext.capture());
        verifyNoInteractions(alarmCacheManager, alarmCommonReduce);
    }

    @BeforeEach
    void setUp() {
        periodicAlertCalculator = calculator(alarmCacheManager);

        rule = AlertDefine.builder()
                .id(1L)
                .name("high_cpu_usage")
                .type("periodic")
                .expr("usage>90")
                .times(1)
                .labels(Map.of("team", "test-team", "priority", "P1"))
                .annotations(Map.of("summary", "High CPU usage detected"))
                .template("High CPU usage (${__value__}%)")
                .datasource("PROMETHEUS")
                .enable(true)
                .period(300)
                .build();
    }

    @Test
    void testTriggerAlertWhenMatchThreshold() {
        reset(alarmCacheManager);
        Map<String, Object> result = new HashMap<>();
        result.put("__value__", 95.0); // Non-null, matched with threshold
        result.put("__timestamp__", System.currentTimeMillis());
        when(dataSourceService.calculate(anyString(), anyString())).thenReturn(List.of(result));
        when(alarmCacheManager.getPending(eq("default"), eq(rule.getId()), anyString())).thenReturn(null);
        periodicAlertCalculator.calculate(rule);
        // Verify that putFiring is called
        ArgumentCaptor<String> idCaptor = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<SingleAlert> alertCaptor = ArgumentCaptor.forClass(SingleAlert.class);
        verify(alarmCacheManager).putFiring(eq(rule.getId()), idCaptor.capture(), alertCaptor.capture());
        // Assertion alarm status and content
        SingleAlert alert = alertCaptor.getValue();
        assertAll(() -> assertEquals(CommonConstants.ALERT_STATUS_FIRING, alert.getStatus()),
                () -> assertEquals("High CPU usage (95.0%)", alert.getContent()),
                () -> assertEquals("test-team", alert.getLabels().get("team")),
                () -> assertEquals("P1", alert.getLabels().get("priority")));
    }

    @Test
    void testNoTriggerAlertWhenNotMatchThreshold() {
        reset(alarmCacheManager);
        Map<String, Object> result = new HashMap<>();
        result.put("__value__", null); // null, not matched with threshold
        result.put("__timestamp__", System.currentTimeMillis());
        when(dataSourceService.calculate(anyString(), anyString())).thenReturn(List.of(result));
        periodicAlertCalculator.calculate(rule);
        verify(alarmCacheManager, times(0)).putFiring(any(), any(), any());
    }

    @Test
    void testResolveFiringAlert() {
        reset(alarmCacheManager);
        Map<String, Object> result = new HashMap<>();
        result.put("__value__", null); // null, not matched with threshold
        result.put("__timestamp__", System.currentTimeMillis());
        SingleAlert pendingAlert = SingleAlert.builder()
                .status(CommonConstants.ALERT_STATUS_FIRING)
                .triggerTimes(2).startAt(System.currentTimeMillis() - 60000)
                .activeAt(System.currentTimeMillis() - 30000)
                .build();
        when(alarmCacheManager.removeFiring(eq("default"), eq(rule.getId()), anyString())).thenReturn(pendingAlert);
        when(dataSourceService.calculate(anyString(), anyString())).thenReturn(List.of(result));
        periodicAlertCalculator.calculate(rule);
        ArgumentCaptor<SingleAlert> resolvedCaptor = ArgumentCaptor.forClass(SingleAlert.class);
        verify(alarmCommonReduce).reduceAndSendPeriodicAlarm(eq("default"), resolvedCaptor.capture(), anyString());
        SingleAlert resolvedAlert = resolvedCaptor.getValue();
        assertAll(() -> assertEquals(CommonConstants.ALERT_STATUS_RESOLVED, resolvedAlert.getStatus()),
                () -> assertNotNull(resolvedAlert.getEndAt()),
                () -> assertTrue(resolvedAlert.getEndAt() > resolvedAlert.getStartAt()));
    }

    @ParameterizedTest
    @NullAndEmptySource
    void testSkipWhenDataSourceResultInvalid(List<Map<String, Object>> results) {
        when(dataSourceService.calculate(anyString(), anyString())).thenReturn(results);
        periodicAlertCalculator.calculate(rule);
        verifyNoInteractions(alarmCacheManager);
    }

    @Test
    void testHandleDisabledRule() {
        rule.setEnable(false);
        periodicAlertCalculator.calculate(rule);
        verifyNoInteractions(dataSourceService);
    }

    @Test
    void keepsOneFiringIncidentUntilTheSameTeamRecoversWithEvidence() {
        var cache = new AlarmCacheManager(org.mockito.Mockito.mock(org.apache.hertzbeat.alert.dao.SingleAlertDao.class));
        var calculator = calculator(cache);
        rule.setTimes(2);
        rule.setWorkspaceId("owner");
        rule.setDatasource("promql");
        rule.setAnnotations(Map.of("hertzbeat_metric_datasource", "Greptime-promql"));
        var below = new HashMap<String, Object>(Map.of("team", "ops", "__ts__", 50));
        below.put("__value__", null);
        when(dataSourceService.calculate("promql", rule.getExpr(), "Greptime-promql")).thenReturn(
                List.of(Map.of("team", "ops", "__ts__", 10, "__value__", 5)),
                List.of(Map.of("team", "ops", "__timestamp__", 20, "__value__", 6)),
                List.of(Map.of("team", "ops", "__ts__", 30, "__value__", 7)),
                List.of(), List.of(Map.of("team", "ops", "__timestamp__", 40)), List.of(below));
        calculator.calculate(rule);
        assertEquals(1, cache.getPendingAlerts("owner", rule.getId()).size());
        calculator.calculate(rule);
        var firing = cache.getFiringAlerts("owner", rule.getId());
        assertEquals(1, firing.size());
        calculator.calculate(rule);
        calculator.calculate(rule);
        calculator.calculate(rule);
        assertEquals(firing, cache.getFiringAlerts("owner", rule.getId()));
        assertTrue(cache.getPendingAlerts("owner", rule.getId()).isEmpty());
        calculator.calculate(rule);
        assertTrue(cache.getFiringAlerts("owner", rule.getId()).isEmpty());
        var sent = ArgumentCaptor.forClass(SingleAlert.class);
        verify(alarmCommonReduce, times(2)).reduceAndSendPeriodicAlarm(eq("owner"), sent.capture(), anyString());
        var transitions = sent.getAllValues();
        assertEquals(CommonConstants.ALERT_STATUS_FIRING, transitions.getFirst().getStatus());
        assertEquals(CommonConstants.ALERT_STATUS_RESOLVED, transitions.getLast().getStatus());
        assertEquals(transitions.getFirst().getStartAt(), transitions.getLast().getStartAt());
        assertEquals(transitions.getFirst().getLabels(), transitions.getLast().getLabels());
        assertEquals("ops", transitions.getFirst().getLabels().get("team"));
    }


    @Test
    void absentRuleLabelsUseTheMeasuredTeamIdentity() {
        rule.setLabels(null);
        when(dataSourceService.calculate(anyString(), anyString())).thenReturn(List.of(Map.of("team", "ops", "__value__", 7)));
        periodicAlertCalculator.calculate(rule);
        var sent = ArgumentCaptor.forClass(SingleAlert.class);
        verify(alarmCommonReduce).reduceAndSendPeriodicAlarm(eq("default"), sent.capture(), anyString());
        assertEquals("ops", sent.getValue().getLabels().get("team"));
    }


    @Test
    void workspaceGroupedReadingRecoversTheRestoredIncident() {
        rule.setWorkspaceId("owner");
        rule.setLabels(Map.of("workspace_id", "owner"));
        var persisted = SingleAlert.builder().workspaceId("owner").startAt(50L)
                .labels(Map.of("defineid", "1", "alertname", rule.getName(), "team", "ops"))
                .status(CommonConstants.ALERT_STATUS_FIRING).build();
        var dao = org.mockito.Mockito.mock(org.apache.hertzbeat.alert.dao.SingleAlertDao.class);
        when(dao.querySingleAlertsByWorkspaceIdAndStatus("default", CommonConstants.ALERT_STATUS_FIRING)).thenReturn(List.of());
        when(dao.querySingleAlertsByWorkspaceIdAndStatus("owner", CommonConstants.ALERT_STATUS_FIRING)).thenReturn(List.of(persisted));
        var cache = new AlarmCacheManager(dao);
        var below = new HashMap<String, Object>(Map.of("team", "ops", "hertzbeat_workspace_id", "owner"));
        below.put("__value__", null);
        when(dataSourceService.calculate(rule.getDatasource(), rule.getExpr())).thenReturn(List.of(below));
        calculator(cache).calculate(rule);
        assertTrue(cache.getFiringAlerts("owner", rule.getId()).isEmpty());
        verify(alarmCommonReduce).reduceAndSendPeriodicAlarm(eq("owner"), any(SingleAlert.class), anyString());
    }

    @Test
    void legacyUnownedRuleRecoversItsPersistedCustomAlertName() {
        rule.setLabels(Map.of("alertname", "existing-name"));
        var persisted = SingleAlert.builder().workspaceId("default").startAt(50L)
                .labels(Map.of("defineid", "1", "alertname", "existing-name", "team", "ops"))
                .status(CommonConstants.ALERT_STATUS_FIRING).build();
        var dao = org.mockito.Mockito.mock(org.apache.hertzbeat.alert.dao.SingleAlertDao.class);
        when(dao.querySingleAlertsByWorkspaceIdAndStatus("default", CommonConstants.ALERT_STATUS_FIRING)).thenReturn(List.of(persisted));
        var cache = new AlarmCacheManager(dao);
        var below = new HashMap<String, Object>(Map.of("team", "ops"));
        below.put("__value__", null);
        when(dataSourceService.calculate(rule.getDatasource(), rule.getExpr())).thenReturn(List.of(below));

        calculator(cache).calculate(rule);

        assertTrue(cache.getFiringAlerts("default", rule.getId()).isEmpty());
        var sent = ArgumentCaptor.forClass(SingleAlert.class);
        verify(alarmCommonReduce).reduceAndSendPeriodicAlarm(eq("default"), sent.capture(), anyString());
        assertEquals(persisted.getLabels(), sent.getValue().getLabels());
        assertEquals(CommonConstants.ALERT_STATUS_RESOLVED, sent.getValue().getStatus());
        assertEquals(50L, sent.getValue().getStartAt());
    }

    @Test
    void nativeDefinitionIdGroupsRecoverSeparatelyAfterColdRestore() {
        rule.setWorkspaceId("owner");
        rule.setType("periodic_metric");
        rule.setDatasource("metric_window");
        rule.setLabels(Map.of("metric.defineid", "operator-label"));
        rule.setAnnotations(Map.of("hertzbeat_metric_datasource", "greptime-sql"));
        var below = new HashMap<String, Object>(Map.of("defineid", "east"));
        below.put("__value__", null);
        when(dataSourceService.calculate("metric_window", rule.getExpr(), "greptime-sql")).thenReturn(
                List.of(Map.of("defineid", "east", "__value__", 8), Map.of("defineid", "west", "__value__", 5)), List.of(below));
        var dao = org.mockito.Mockito.mock(org.apache.hertzbeat.alert.dao.SingleAlertDao.class);
        var cache = new AlarmCacheManager(dao);
        calculator(cache).calculate(rule);
        var firing = List.copyOf(cache.getFiringAlerts("owner", rule.getId()).values());
        assertEquals(2, firing.size());
        assertTrue(firing.stream().allMatch(alert -> "1".equals(alert.getLabels().get("defineid"))
                && "operator-label".equals(alert.getLabels().get("metric.defineid"))));
        var east = firing.stream().filter(alert -> "east".equals(alert.getLabels().get("metric.metric.defineid"))).findFirst().orElseThrow();

        when(dao.querySingleAlertsByWorkspaceIdAndStatus("default", CommonConstants.ALERT_STATUS_FIRING)).thenReturn(List.of());
        when(dao.querySingleAlertsByWorkspaceIdAndStatus("owner", CommonConstants.ALERT_STATUS_FIRING)).thenReturn(firing);
        var restored = new AlarmCacheManager(dao);
        calculator(restored).calculate(rule);
        var remaining = restored.getFiringAlerts("owner", rule.getId()).values();
        assertEquals(1, remaining.size());
        assertEquals("west", remaining.iterator().next().getLabels().get("metric.metric.defineid"));
        var sent = ArgumentCaptor.forClass(SingleAlert.class);
        verify(alarmCommonReduce, times(3)).reduceAndSendPeriodicAlarm(eq("owner"), sent.capture(), anyString());
        var resolved = sent.getAllValues().getLast();
        assertEquals(CommonConstants.ALERT_STATUS_RESOLVED, resolved.getStatus());
        assertEquals(east.getLabels(), resolved.getLabels());
        assertEquals(east.getStartAt(), resolved.getStartAt());
    }

    @Test
    void ruleLabelsStillSupplyTemplateOverridesForMeasuredSeries() {
        rule.setLabels(Map.of("team", "owner"));
        rule.setTemplate("Assigned team ${team}");
        when(dataSourceService.calculate(anyString(), anyString())).thenReturn(List.of(Map.of("team", "measured", "__value__", 5)));
        periodicAlertCalculator.calculate(rule);
        var sent = ArgumentCaptor.forClass(SingleAlert.class);
        verify(alarmCommonReduce).reduceAndSendPeriodicAlarm(eq("default"), sent.capture(), anyString());
        assertEquals("measured", sent.getValue().getLabels().get("team"));
        assertEquals("Assigned team owner", sent.getValue().getContent());
    }

}
