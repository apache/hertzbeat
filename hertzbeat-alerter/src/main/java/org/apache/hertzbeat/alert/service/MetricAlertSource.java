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

import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.alerter.AlertDefine;
import org.apache.hertzbeat.common.observability.gateway.SelfTelemetryProperties;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySource;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;

/** Binds a periodic metric rule to the same authorized storage as its graph. */
public final class MetricAlertSource {
    private static final String SOURCE = "hertzbeat_metric_source";

    private MetricAlertSource() {
    }

    public static boolean isSelf(AlertDefine rule) {
        return TelemetrySource.parse(rule.getAnnotations() == null ? null : rule.getAnnotations().get(SOURCE)) == TelemetrySource.SELF;
    }

    public static boolean supportsSelf(String type, String datasource, String provider) {
        return CommonConstants.METRIC_ALERT_THRESHOLD_TYPE_PERIODIC.equals(type)
                && (WarehouseConstants.PROMQL.equals(datasource) && WarehouseConstants.GREPTIME_PROMQL.equals(provider)
                || MetricWindowReader.DATASOURCE.equals(datasource) && MetricWindowReader.supports(provider));
    }

    public static void validateWrite(AlertDefine rule) {
        boolean self = isSelf(rule);
        if (self != TelemetrySourceContext.isSelf()
                || self && !supportsSelf(rule.getType(), rule.getDatasource(), DataSourceService.metricProvider(rule))) {
            throw new IllegalArgumentException("A self metric rule requires the authorized self source and its Greptime provider.");
        }
    }

    /** Scheduled workers have no request context. Resolve the configured destination against the immutable saved owner. */
    public static TelemetrySourceContext.Route scheduledRoute(AlertDefine rule, SelfTelemetryProperties properties) {
        if (!isSelf(rule)) {
            if (MetricWindowReader.DATASOURCE.equals(rule.getDatasource())) {
                if (rule.getWorkspaceId() == null || rule.getWorkspaceId().isBlank()) {
                    throw new IllegalStateException("A native metric window requires its saved workspace.");
                }
                return new TelemetrySourceContext.Route(TelemetrySource.EXTERNAL, null, rule.getWorkspaceId());
            }
            if (WarehouseConstants.PROMQL.equals(rule.getDatasource()) && WarehouseConstants.GREPTIME_PROMQL.equals(DataSourceService.metricProvider(rule))
                    && rule.getWorkspaceId() != null && !rule.getWorkspaceId().isBlank()) {
                return new TelemetrySourceContext.Route(TelemetrySource.EXTERNAL, null, rule.getWorkspaceId());
            }
            return null;
        }
        if (!supportsSelf(rule.getType(), rule.getDatasource(), DataSourceService.metricProvider(rule))
                || !properties.isReady() || rule.getWorkspaceId() == null || !rule.getWorkspaceId().equals(properties.getWorkspaceId())) {
            throw new IllegalStateException("Self metric storage is unavailable for the rule workspace.");
        }
        return new TelemetrySourceContext.Route(TelemetrySource.SELF, properties.getDatabase(), rule.getWorkspaceId());
    }
}
