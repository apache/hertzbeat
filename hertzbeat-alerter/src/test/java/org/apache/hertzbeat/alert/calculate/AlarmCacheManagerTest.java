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

package org.apache.hertzbeat.alert.calculate;

import org.apache.hertzbeat.alert.dao.SingleAlertDao;
import org.apache.hertzbeat.alert.util.AlertUtil;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.alerter.SingleAlert;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.mockito.Mockito.when;

/**
 * alert cache manager test
 */
@ExtendWith(MockitoExtension.class)
public class AlarmCacheManagerTest {

    @Mock
    private SingleAlertDao singleAlertDao;

    private AlarmCacheManager alarmCacheManager;

    @BeforeEach
    public void setUp() {
        Map<String, String> labels = new HashMap<>();
        labels.put(CommonConstants.LABEL_ALERT_SEVERITY, CommonConstants.ALERT_SEVERITY_CRITICAL);
        labels.put(CommonConstants.LABEL_DEFINE_ID, String.valueOf(1L));
        SingleAlert alert = new SingleAlert();
        alert.setContent("Alert cache manager test");
        alert.setLabels(labels);
        when(singleAlertDao.querySingleAlertsByWorkspaceIdAndStatus(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, CommonConstants.ALERT_STATUS_FIRING))
                .thenReturn(Collections.singletonList(alert));
        alarmCacheManager = new AlarmCacheManager(singleAlertDao);
    }

    @Test
    void testInit() {
        Map<String, String> labels = new HashMap<>();
        labels.put(CommonConstants.LABEL_ALERT_SEVERITY, CommonConstants.ALERT_SEVERITY_CRITICAL);
        labels.put(CommonConstants.LABEL_DEFINE_ID, String.valueOf(1L));

        String fingerprint = AlertUtil.calculateFingerprint(labels);
        SingleAlert firingSingleAlert = alarmCacheManager.getFiring(1L, fingerprint);
        assertNotNull(firingSingleAlert);
        assertEquals("Alert cache manager test", firingSingleAlert.getContent());
        alarmCacheManager.removeFiring(1L, fingerprint);
        firingSingleAlert = alarmCacheManager.getFiring(1L, fingerprint);
        assertNull(firingSingleAlert);
    }

    @Test
    void testPending() {
        Map<String, String> labels = new HashMap<>();
        labels.put(CommonConstants.LABEL_ALERT_SEVERITY, CommonConstants.ALERT_SEVERITY_CRITICAL);
        labels.put(CommonConstants.ALERT_SEVERITY_INFO, CommonConstants.ALERT_STATUS_PENDING);
        labels.put(CommonConstants.LABEL_DEFINE_ID, String.valueOf(2L));

        SingleAlert alert = new SingleAlert();
        alert.setContent("Alert cache manager test");
        alert.setLabels(labels);

        String fingerprint = AlertUtil.calculateFingerprint(alert.getLabels());
        alarmCacheManager.putPending(2L, fingerprint, alert);

        SingleAlert pendingSingleAlert = alarmCacheManager.getPending(2L, fingerprint);
        assertNotNull(pendingSingleAlert);
        alarmCacheManager.removePending(2L, fingerprint);
        pendingSingleAlert = alarmCacheManager.getPending(2L, fingerprint);
        assertNull(pendingSingleAlert);
    }

    @Test
    void testFiring() {
        Map<String, String> labels = new HashMap<>();
        labels.put(CommonConstants.LABEL_ALERT_SEVERITY, CommonConstants.ALERT_SEVERITY_CRITICAL);
        labels.put(CommonConstants.ALERT_SEVERITY_INFO, CommonConstants.ALERT_STATUS_PENDING);
        labels.put(CommonConstants.LABEL_DEFINE_ID, String.valueOf(3L));

        SingleAlert alert = new SingleAlert();
        alert.setContent("Alert cache manager test");
        alert.setLabels(labels);

        String fingerprint = AlertUtil.calculateFingerprint(alert.getLabels());
        alarmCacheManager.putFiring(3L, fingerprint, alert);

        SingleAlert firingSingleAlert = alarmCacheManager.getFiring(3L, fingerprint);
        assertNotNull(firingSingleAlert);
        alarmCacheManager.removeFiring(3L, fingerprint);
        firingSingleAlert = alarmCacheManager.getFiring(3L, fingerprint);
        assertNull(firingSingleAlert);
    }

    @Test
    void testHistorical() {
        SingleAlert alert = new SingleAlert();
        alert.setContent("Alert cache manager test");
        alert.setLabels(Collections.singletonMap(CommonConstants.LABEL_ALERT_SEVERITY, CommonConstants.ALERT_SEVERITY_CRITICAL));
        when(singleAlertDao.querySingleAlertsByWorkspaceIdAndStatus(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, CommonConstants.ALERT_STATUS_FIRING))
                .thenReturn(Collections.singletonList(alert));
        alarmCacheManager = new AlarmCacheManager(singleAlertDao);

        String fingerprint = AlertUtil.calculateFingerprint(alert.getLabels());
        SingleAlert historicalSingleAlert = alarmCacheManager.getFiring(4L, fingerprint);
        assertNotNull(historicalSingleAlert);
        SingleAlert singleAlert = alarmCacheManager.removeFiring(4L, fingerprint);
        assertNotNull(singleAlert);
        historicalSingleAlert = alarmCacheManager.getFiring(4L, fingerprint);
        assertNull(historicalSingleAlert);
    }

    @Test
    void restoringAnOwnedRuleKeepsItsOriginalFiringStateInOneWorkspace() {
        var labels = Map.of(CommonConstants.LABEL_DEFINE_ID, "7", "team", "queue");
        var active = SingleAlert.builder().workspaceId("operator").startAt(17L).labels(labels).build();
        when(singleAlertDao.querySingleAlertsByWorkspaceIdAndStatus("operator", CommonConstants.ALERT_STATUS_FIRING))
                .thenReturn(Collections.singletonList(active));
        alarmCacheManager.restoreFiringWorkspace("operator");
        var key = AlertUtil.calculateFingerprint(labels);
        assertSame(active, alarmCacheManager.removeFiring("operator", 7L, key));
        alarmCacheManager.restoreFiringWorkspace("operator");
        assertNull(alarmCacheManager.getFiring("operator", 7L, key));
        assertNull(alarmCacheManager.getFiring(7L, key));
    }

    @Test
    void sameFingerprintIsIsolatedByWorkspace() {
        SingleAlert teamA = SingleAlert.builder().workspaceId("team-a").build();
        SingleAlert teamB = SingleAlert.builder().workspaceId("team-b").build();

        alarmCacheManager.putFiring(9L, "same", teamA);
        alarmCacheManager.putFiring(9L, "same", teamB);

        assertEquals(teamA, alarmCacheManager.getFiring("team-a", 9L, "same"));
        assertEquals(teamB, alarmCacheManager.getFiring("team-b", 9L, "same"));
        alarmCacheManager.removeFiring("team-a", 9L, "same");
        assertNull(alarmCacheManager.getFiring("team-a", 9L, "same"));
        assertEquals(teamB, alarmCacheManager.getFiring("team-b", 9L, "same"));
    }

    @Test
    void restoresDistinctNativeGroupsWhoseRuleLabelsLookIdentical() {
        String team = "o".repeat(950);
        String zone = "z".repeat(950);
        Map<String, String> labels = Map.of(CommonConstants.LABEL_DEFINE_ID, "7", "team", team, "zone", zone);
        String tagged = "mw/7/" + AlertUtil.calculateFingerprint(Map.of("team", team, "zone", zone));
        String absent = "mw/7/" + AlertUtil.calculateFingerprint(Map.of("zone", zone));
        var first = SingleAlert.builder().labels(labels).fingerprint(tagged).build();
        var second = SingleAlert.builder().labels(labels).fingerprint(absent).build();
        when(singleAlertDao.querySingleAlertsByWorkspaceIdAndStatus("owner", CommonConstants.ALERT_STATUS_FIRING))
                .thenReturn(java.util.List.of(first, second));

        alarmCacheManager.restoreFiringWorkspace("owner");
        assertSame(second, alarmCacheManager.removeFiring("owner", 7L, absent));
        assertSame(first, alarmCacheManager.getFiring("owner", 7L, tagged));
        assertNull(alarmCacheManager.getFiring("other", 7L, tagged));
    }

    @Test
    void restartShouldRebuildCacheKeyWithoutChangingPersistedFingerprint() {
        Map<String, String> labels = Map.of(
                CommonConstants.LABEL_DEFINE_ID, "7",
                CommonConstants.LABEL_ALERT_NAME, "disk_full",
                "instance", "db-1");
        SingleAlert persistedAlert = SingleAlert.builder()
                .id(99L)
                .fingerprint("alertname:disk_full,define_id:7,instance:db-1")
                .labels(labels)
                .status(CommonConstants.ALERT_STATUS_FIRING)
                .build();
        when(singleAlertDao.querySingleAlertsByWorkspaceIdAndStatus(
                AuthTokenScopes.DEFAULT_WORKSPACE_ID, CommonConstants.ALERT_STATUS_FIRING))
                .thenReturn(Collections.singletonList(persistedAlert));

        alarmCacheManager = new AlarmCacheManager(singleAlertDao);
        String rebuiltCacheKey = AlertUtil.calculateFingerprint(labels);
        SingleAlert resolved = alarmCacheManager.removeFiring(7L, rebuiltCacheKey);

        assertSame(persistedAlert, resolved);
        assertEquals("alertname:disk_full,define_id:7,instance:db-1", resolved.getFingerprint());
        assertNull(alarmCacheManager.getFiring(7L, rebuiltCacheKey));
    }

    @Test
    void removeAlertsForMonitorDropsOnlyThatMonitor() {
        Map<String, String> deletedLabels = new HashMap<>();
        deletedLabels.put(CommonConstants.LABEL_MONITOR_ID, "42");
        deletedLabels.put(CommonConstants.LABEL_DEFINE_ID, "5");
        SingleAlert firing = new SingleAlert();
        firing.setContent("deleted monitor");
        firing.setLabels(deletedLabels);
        String firingFingerprint = AlertUtil.calculateFingerprint(deletedLabels);
        alarmCacheManager.putFiring(5L, firingFingerprint, firing);

        Map<String, String> pendingLabels = new HashMap<>();
        pendingLabels.put(CommonConstants.LABEL_MONITOR_ID, "42");
        pendingLabels.put(CommonConstants.LABEL_DEFINE_ID, "5");
        pendingLabels.put("state", "pending");
        SingleAlert pending = new SingleAlert();
        pending.setLabels(pendingLabels);
        String pendingFingerprint = AlertUtil.calculateFingerprint(pendingLabels);
        alarmCacheManager.putPending(5L, pendingFingerprint, pending);

        Map<String, String> otherLabels = new HashMap<>();
        otherLabels.put(CommonConstants.LABEL_MONITOR_ID, "7");
        otherLabels.put(CommonConstants.LABEL_DEFINE_ID, "5");
        SingleAlert other = new SingleAlert();
        other.setLabels(otherLabels);
        String otherFingerprint = AlertUtil.calculateFingerprint(otherLabels);
        alarmCacheManager.putFiring(5L, otherFingerprint, other);

        List<SingleAlert> removed = alarmCacheManager.removeAlertsForMonitor("42");

        assertEquals(1, removed.size());
        assertEquals("deleted monitor", removed.get(0).getContent());
        assertNull(alarmCacheManager.getFiring(5L, firingFingerprint));
        assertNull(alarmCacheManager.getPending(5L, pendingFingerprint));
        assertNotNull(alarmCacheManager.getFiring(5L, otherFingerprint));
        assertEquals(0, alarmCacheManager.removeAlertsForMonitor(" ").size());
    }
}
