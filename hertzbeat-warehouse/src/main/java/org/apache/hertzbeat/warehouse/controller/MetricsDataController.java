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

package org.apache.hertzbeat.warehouse.controller;

import static org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE;
import static org.apache.hertzbeat.common.constants.CommonConstants.MONITOR_NOT_EXIST_CODE;
import static org.springframework.http.MediaType.APPLICATION_JSON_VALUE;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.entity.dto.MetricsData;
import org.apache.hertzbeat.common.entity.dto.MetricsHistoryData;
import org.apache.hertzbeat.common.observability.gateway.MonitorAccessGateway;
import org.apache.hertzbeat.warehouse.service.MetricsDataService;
import org.apache.hertzbeat.warehouse.service.WarehouseStorageStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Indicator data query interface
 */
@RestController
@RequestMapping(produces = {APPLICATION_JSON_VALUE})
@Tag(name = "Metrics Data API | The API for monitoring metric data")
public class MetricsDataController {

    private static final Integer METRIC_FULL_LENGTH = 3;

    private final MetricsDataService metricsDataService;

    private final MonitorAccessGateway monitorAccess;

    public MetricsDataController(MetricsDataService metricsDataService, MonitorAccessGateway monitorAccess) {
        this.metricsDataService = metricsDataService;
        this.monitorAccess = monitorAccess;
    }

    @GetMapping("/api/warehouse/storage/status")
    @Operation(summary = "Query Warehouse Storage Server Status", description = "Query the availability status of the storage service under the warehouse")
    public ResponseEntity<Message<WarehouseStorageStatus>> getWarehouseStorageServerStatus() {
        WarehouseStorageStatus status = metricsDataService.getWarehouseStorageStatus();
        Message<WarehouseStorageStatus> message = Message.success(status);
        if (!status.available()) {
            message.setCode(FAIL_CODE);
            message.setMsg("Service not available!");
        }
        return ResponseEntity.ok(message);
    }

    @GetMapping("/api/monitor/{monitorId}/metrics/{metrics}")
    @Operation(summary = "Query Real Time Metrics Data", description = "Query real-time metrics data of monitoring indicators")
    public ResponseEntity<Message<MetricsData>> getMetricsData(
            @Parameter(description = "Monitor Id", example = "343254354")
            @PathVariable Long monitorId,
            @Parameter(description = "Metrics Name", example = "cpu")
            @PathVariable String metrics) {
        if (!monitorAccess.monitorExists(monitorId)) {
            return ResponseEntity.ok(Message.fail(MONITOR_NOT_EXIST_CODE, "Monitor not exist."));
        }
        MetricsData metricsData = metricsDataService.getMetricsData(monitorId, metrics);
        if (metricsData == null){
            return ResponseEntity.ok(Message.success("query metrics data is empty"));
        }
        return ResponseEntity.ok(Message.success(metricsData));
    }

    @GetMapping("/api/monitor/{instance}/metric/{metricFull}")
    @Operation(summary = "Queries historical data for a specified metric for monitoring", description = "Queries historical data for a specified metric under monitoring")
    public ResponseEntity<Message<MetricsHistoryData>> getMetricHistoryData(
            @Parameter(description = "monitor instance", example = "127.0.0.1:8080")
            @PathVariable String instance,
            @Parameter(description = "monitor metric full path", example = "linux.cpu.usage")
            @PathVariable() String metricFull,
            @Parameter(description = "query historical time period, default 6h-6 hours: s-seconds, M-minutes, h-hours, d-days, w-weeks", example = "6h")
            @RequestParam(required = false) String history,
            @Parameter(description = "aggregate data calc. off by default; 4-hour window, query limit >1 week", example = "false")
            @RequestParam(required = false) Boolean interval,
            @Parameter(description = "query start time in milliseconds", example = "1712730000000")
            @RequestParam(required = false) Long start,
            @Parameter(description = "query end time in milliseconds", example = "1712733600000")
            @RequestParam(required = false) Long end,
            @Parameter(description = "query step, for example 60s or 5m", example = "60s")
            @RequestParam(required = false) String step,
            @Parameter(description = "monitor id, used to match the stored series instead of the instance", example = "343254354")
            @RequestParam(required = false) Long monitorId
    ) {
        if (!metricsDataService.getWarehouseStorageServerStatus()) {
            return ResponseEntity.ok(Message.fail(FAIL_CODE, "time series database not available"));
        }
        String[] names = metricFull.split("\\.");
        if (names.length != METRIC_FULL_LENGTH) {
            throw new IllegalArgumentException("metrics full name: " + metricFull + " is illegal.");
        }
        String app = names[0];
        String metrics = names[1];
        String metric = names[2];
        return queryMetricHistoryData(monitorId, instance, app, metrics, metric, history, interval, start,
                end, step);
    }

    @GetMapping("/api/monitor/{instance}/metric")
    @Operation(summary = "Query metric history by structured identity",
            description = "Queries historical data without combining application, group, and field names")
    public ResponseEntity<Message<MetricsHistoryData>> getMetricHistoryDataByIdentity(
            @Parameter(description = "monitor instance", example = "127.0.0.1:8080")
            @PathVariable String instance,
            @Parameter(description = "monitor application", example = "linux")
            @RequestParam String app,
            @Parameter(description = "metric group", example = "cpu")
            @RequestParam String metrics,
            @Parameter(description = "metric field", example = "usage")
            @RequestParam String metric,
            @RequestParam(required = false) String history,
            @RequestParam(required = false) Boolean interval,
            @RequestParam(required = false) Long start,
            @RequestParam(required = false) Long end,
            @RequestParam(required = false) String step,
            @Parameter(description = "monitor id, used to match the stored series instead of the instance", example = "343254354")
            @RequestParam(required = false) Long monitorId) {
        if (!metricsDataService.getWarehouseStorageServerStatus()) {
            return ResponseEntity.ok(Message.fail(FAIL_CODE, "time series database not available"));
        }
        return queryMetricHistoryData(monitorId, instance, app, metrics, metric, history, interval, start,
                end, step);
    }

    private ResponseEntity<Message<MetricsHistoryData>> queryMetricHistoryData(
            Long monitorId,
            String instance,
            String app,
            String metrics,
            String metric,
            String history,
            Boolean interval,
            Long start,
            Long end,
            String step) {
        MetricsHistoryData historyData = metricsDataService.getMetricHistoryData(monitorId, instance, app, metrics,
                metric, history, interval, start, end, step);
        return ResponseEntity.ok(Message.success(historyData));
    }
}
