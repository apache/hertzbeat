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

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import org.apache.commons.collections4.CollectionUtils;
import org.apache.hertzbeat.alert.calculate.AlarmCacheManager;
import org.apache.hertzbeat.alert.reduce.AlarmCommonReduce;
import org.apache.hertzbeat.alert.service.DataSourceService;
import org.apache.hertzbeat.alert.service.LogWindowReader;
import org.apache.hertzbeat.alert.service.MetricWindowGroup;
import org.apache.hertzbeat.alert.util.AlertTemplateUtil;
import org.apache.hertzbeat.alert.util.AlertUtil;
import org.apache.hertzbeat.alert.util.AlertWorkspaceLabelKeys;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.alerter.AlertDefine;
import org.apache.hertzbeat.common.entity.alerter.SingleAlert;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.springframework.stereotype.Component;

/** Applies measured scalar threshold rows to the existing workspace-scoped pending/firing/recovery lifecycle. */
@Component
public class PeriodicThresholdEvaluator {
    private static final String VALUE = "__value__";
    private static final String TIMESTAMP = "__timestamp__";
    private final AlarmCommonReduce alarmCommonReduce;
    private final AlarmCacheManager alarmCacheManager;

    public PeriodicThresholdEvaluator(AlarmCommonReduce alarmCommonReduce, AlarmCacheManager alarmCacheManager) {
        this.alarmCommonReduce = alarmCommonReduce;
        this.alarmCacheManager = alarmCacheManager;
    }

    void apply(AlertDefine define, long currentTimeMilli, List<Map<String, Object>> results) {
        apply(define, currentTimeMilli, results, false);
    }

    void apply(AlertDefine define, long currentTimeMilli, List<Map<String, Object>> results, boolean completeIssueWindow) {
        // Only a complete issue population proves the absence of a previously firing series.
        if (!completeIssueWindow && CollectionUtils.isEmpty(results)) {
            return;
        }

        String workspace = define.getWorkspaceId() == null ? AuthTokenScopes.DEFAULT_WORKSPACE_ID : define.getWorkspaceId();
        alarmCacheManager.restoreFiringWorkspace(workspace);
        Map<String, String> ruleLabels = define.getLabels() == null ? Map.of() : define.getLabels();
        var absent = new HashSet<String>();
        if (completeIssueWindow) {
            absent.addAll(alarmCacheManager.getPendingAlerts(workspace, define.getId()).keySet());
            absent.addAll(alarmCacheManager.getFiringAlerts(workspace, define.getId()).keySet());
        }
        for (Map<String, Object> result : results) {
            if (result == null || !result.containsKey(VALUE)) {
                continue;
            }
            Map<String, String> fingerPrints = new HashMap<>(8);
            fingerPrints.put(CommonConstants.LABEL_DEFINE_ID, String.valueOf(define.getId()));
            fingerPrints.put(CommonConstants.LABEL_ALERT_NAME, define.getName());
            fingerPrints.putAll(ruleLabels);
            for (Map.Entry<String, Object> entry : result.entrySet()) {
                if (entry.getValue() != null && !VALUE.equals(entry.getKey())
                        && (result instanceof MetricWindowGroup || !TIMESTAMP.equals(entry.getKey()) && !"__ts__".equals(entry.getKey()))) {
                    fingerPrints.put(entry.getKey(), entry.getValue().toString());
                }
            }

            if (DataSourceService.metricProvider(define) != null || LogWindowReader.DATASOURCE.equals(define.getDatasource())) {
                preserveRuleId(fingerPrints, result.get(CommonConstants.LABEL_DEFINE_ID), define.getId());
            }
            fingerPrints.keySet().removeIf(AlertWorkspaceLabelKeys::isReserved);
            String fingerprint = result instanceof MetricWindowGroup group
                    ? group.fingerprint(define.getId()) : AlertUtil.calculateFingerprint(fingerPrints);
            absent.remove(fingerprint);
            if (result.get(VALUE) == null) {
                // Recovery the alert
                handleRecoveredAlert(workspace, define.getId(), fingerprint);
                continue;
            }

            Map<String, Object> fieldValueMap = new HashMap<>(8);
            fieldValueMap.put(CommonConstants.LABEL_ALERT_NAME, define.getName());
            for (Map.Entry<String, Object> entry : result.entrySet()) {
                if (entry.getValue() != null) {
                    fieldValueMap.put(entry.getKey(), entry.getValue());
                }
            }
            // User-defined template variables take precedence over measured fields of the same name.
            fieldValueMap.putAll(ruleLabels);
            Map<String, String> annotations = define.getAnnotations();
            if (completeIssueWindow) {
                fieldValueMap.put("issueId", result.get("issueId"));
                fieldValueMap.put("issueMeasure", result.get("issueMeasure"));
                annotations = annotations == null ? new HashMap<>() : new HashMap<>(annotations);
                annotations.put("issueMeasure", result.get("issueMeasure").toString());
            }
            afterThresholdRuleMatch(currentTimeMilli, fingerPrints, fieldValueMap, define, workspace, fingerprint, annotations);
        }
        absent.forEach(fingerprint -> handleRecoveredAlert(workspace, define.getId(), fingerprint));
    }

    // Cold restoration indexes persisted alerts by defineid. Retain a homonymous measured group separately.
    private static void preserveRuleId(Map<String, String> labels, Object measuredId, long ruleId) {
        if (measuredId != null) {
            String groupKey = "metric." + CommonConstants.LABEL_DEFINE_ID;
            while (labels.containsKey(groupKey)) {
                groupKey = "metric." + groupKey;
            }
            labels.put(groupKey, measuredId.toString());
        }
        labels.put(CommonConstants.LABEL_DEFINE_ID, String.valueOf(ruleId));
    }

    /**
     * Handle alert after threshold rule match
     */
    private void afterThresholdRuleMatch(long currentTimeMilli, Map<String, String> fingerPrints,
                                           Map<String, Object> fieldValueMap, AlertDefine define, String workspace, String fingerprint,
                                           Map<String, String> annotations) {
        Long defineId = define.getId();
        SingleAlert firing = alarmCacheManager.getFiring(workspace, defineId, fingerprint);
        if (firing != null) {
            firing.setActiveAt(currentTimeMilli);
            return;
        }
        SingleAlert existingAlert = alarmCacheManager.getPending(workspace, defineId, fingerprint);
        int requiredTimes = define.getTimes() == null ? 1 : define.getTimes();
        if (existingAlert == null) {
            // First time triggering alert, create new alert and set to pending status
            SingleAlert newAlert = SingleAlert.builder()
                    .workspaceId(workspace)
                    .labels(fingerPrints)
                    .annotations(annotations)
                    .content(AlertTemplateUtil.render(define.getTemplate(), fieldValueMap))
                    .status(CommonConstants.ALERT_STATUS_PENDING)
                    .triggerTimes(1)
                    .startAt(currentTimeMilli)
                    .activeAt(currentTimeMilli)
                    .build();

            // If required trigger times is 1, set to firing status directly
            if (requiredTimes <= 1) {
                newAlert.setStatus(CommonConstants.ALERT_STATUS_FIRING);
                alarmCacheManager.putFiring(defineId, fingerprint, newAlert);
                alarmCommonReduce.reduceAndSendPeriodicAlarm(workspace, newAlert.clone(), fingerprint);
            } else {
                // Otherwise put into pending queue first
                alarmCacheManager.putPending(defineId, fingerprint, newAlert);
            }
        } else {
            // Update existing alert
            existingAlert.setTriggerTimes(existingAlert.getTriggerTimes() + 1);
            existingAlert.setActiveAt(currentTimeMilli);

            // Check if required trigger times reached
            if (existingAlert.getStatus().equals(CommonConstants.ALERT_STATUS_PENDING) && existingAlert.getTriggerTimes() >= requiredTimes) {
                // Reached trigger times threshold, change to firing status
                alarmCacheManager.removePending(workspace, defineId, fingerprint);
                existingAlert.setStatus(CommonConstants.ALERT_STATUS_FIRING);
                alarmCacheManager.putFiring(defineId, fingerprint, existingAlert);
                alarmCommonReduce.reduceAndSendPeriodicAlarm(workspace, existingAlert.clone(), fingerprint);
            }
        }
    }

    private void handleRecoveredAlert(String workspace, Long defineId, String fingerprint) {
        SingleAlert firingAlert = alarmCacheManager.removeFiring(workspace, defineId, fingerprint);
        if (firingAlert != null) {
            firingAlert.setTriggerTimes(1);
            firingAlert.setEndAt(System.currentTimeMillis());
            firingAlert.setStatus(CommonConstants.ALERT_STATUS_RESOLVED);
            alarmCommonReduce.reduceAndSendPeriodicAlarm(workspace, firingAlert.clone(), fingerprint);
        }
        alarmCacheManager.removePending(workspace, defineId, fingerprint);
    }

}
