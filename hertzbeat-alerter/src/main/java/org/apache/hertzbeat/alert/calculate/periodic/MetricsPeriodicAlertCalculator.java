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

import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.apache.hertzbeat.alert.service.DataSourceService;
import org.apache.hertzbeat.alert.service.MetricAlertSource;
import org.apache.hertzbeat.common.observability.gateway.SelfTelemetryProperties;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.common.entity.alerter.AlertDefine;
import org.apache.hertzbeat.warehouse.db.GreptimeMetricReads;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;

/**
 * Metrics Periodic Alert Calculator
 */
@Slf4j
@Component
public class MetricsPeriodicAlertCalculator {

    private final DataSourceService dataSourceService;
    private final PeriodicThresholdEvaluator thresholds;
    private final SelfTelemetryProperties selfTelemetry;

    @Autowired(required = false)
    private GreptimeMetricReads.Recorder metricReads;

    public MetricsPeriodicAlertCalculator(DataSourceService dataSourceService, PeriodicThresholdEvaluator thresholds,
                                          SelfTelemetryProperties selfTelemetry) {
        this.selfTelemetry = selfTelemetry;
        this.thresholds = thresholds;
        this.dataSourceService = dataSourceService;
    }

    /**
     * Calculate alerts for the given alert definition
     * @param define The alert definition to calculate
     */
    public void calculate(AlertDefine define) {
        if (!define.isEnable() || StringUtils.isEmpty(define.getExpr())) {
            log.error("Periodic define {} is disabled or expression is empty", define.getName());
            return;
        }

        long currentTimeMilli = System.currentTimeMillis();
        try {
            doCalculate(define, currentTimeMilli);
        } catch (Exception e) {
            log.error("Calculate periodic define {} failed: {}", define.getName(), e.getMessage());
        }
    }

    private void doCalculate(AlertDefine define, long currentTimeMilli) throws Exception {
        String provider = DataSourceService.metricProvider(define);
        var route = MetricAlertSource.scheduledRoute(define, selfTelemetry);
        List<Map<String, Object>> results = TelemetrySourceContext.call(route, () ->
                GreptimeMetricReads.observe(define.getWorkspaceId(), metricReads, () -> provider == null
                        ? dataSourceService.calculate(define.getDatasource(), define.getExpr())
                        : dataSourceService.calculate(define.getDatasource(), define.getExpr(), provider)));
        thresholds.apply(define, currentTimeMilli, results);
    }
}
