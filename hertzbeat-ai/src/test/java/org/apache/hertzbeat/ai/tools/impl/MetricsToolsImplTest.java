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

package org.apache.hertzbeat.ai.tools.impl;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.when;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.ai.config.McpContextHolder;
import org.apache.hertzbeat.common.entity.dto.Field;
import org.apache.hertzbeat.common.entity.dto.MetricsData;
import org.apache.hertzbeat.common.entity.dto.MetricsHistoryData;
import org.apache.hertzbeat.common.entity.dto.Value;
import org.apache.hertzbeat.common.entity.dto.ValueRow;
import org.apache.hertzbeat.warehouse.service.MetricsDataService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

/**
 * Unit tests for {@link MetricsToolsImpl}.
 */
@ExtendWith(MockitoExtension.class)
class MetricsToolsImplTest {

    @Mock
    private MetricsDataService metricsDataService;

    @InjectMocks
    private MetricsToolsImpl metricsTools;

    @AfterEach
    void clearContext() {
        McpContextHolder.clear();
    }

    @Test
    void getRealtimeMetricsShouldHandleNullValueOriginWithoutNpe() {
        Field usageField = Field.builder().name("usage").unit("%").build();
        Field stateField = Field.builder().name("state").build();
        Field emptyField = Field.builder().name("optional_metric").build();

        ValueRow row = ValueRow.builder()
                .values(List.of(
                        new Value("42.5"),
                        new Value("healthy"),
                        new Value(null)))
                .build();
        MetricsData data = MetricsData.builder()
                .fields(List.of(usageField, stateField, emptyField))
                .valueRows(List.of(row))
                .build();

        when(metricsDataService.getMetricsData(1L, "cpu")).thenReturn(data);

        String result = metricsTools.getRealtimeMetrics(1L, "cpu");

        assertFalse(result.startsWith("Error retrieving real-time metrics:"));
        assertTrue(result.contains("Current Value: 42.5 [Numeric]"));
        assertTrue(result.contains("Current Value: healthy [String]"));
        assertTrue(result.contains("Current Value: null [Null]"));
    }

    @Test
    void getHistoricalMetricsShouldApplyLabelFilterToCountsAndSamples() {
        Map<String, List<Value>> series = new LinkedHashMap<>();
        series.put("cpu0", List.of(
                new Value("10.0", 1000L),
                new Value("12.0", 2000L)));
        series.put("cpu1", List.of(
                new Value("80.0", 1000L)));

        MetricsHistoryData historyData = MetricsHistoryData.builder()
                .field(Field.builder().name("usage").build())
                .values(series)
                .build();

        when(metricsDataService.getMetricHistoryData("10.0.0.1", "linux", "cpu", "usage", "1h", true))
                .thenReturn(historyData);

        String result = metricsTools.getHistoricalMetrics(
                "10.0.0.1", "linux", "cpu", "usage", "cpu1", "1h", true);

        assertTrue(result.contains("Data Points: 1\n"));
        assertTrue(result.contains("Label: cpu1 | Time: 1000 | Value: 80.0\n"));
        assertFalse(result.contains("Label: cpu0"));
    }

    @Test
    void getHistoricalMetricsShouldReportWhenNoSeriesMatchesLabelFilter() {
        Map<String, List<Value>> series = new LinkedHashMap<>();
        series.put("cpu0", List.of(new Value("10.0", 1000L)));

        MetricsHistoryData historyData = MetricsHistoryData.builder()
                .field(Field.builder().name("usage").build())
                .values(series)
                .build();

        when(metricsDataService.getMetricHistoryData("10.0.0.1", "linux", "cpu", "usage", "24h", true))
                .thenReturn(historyData);

        String result = metricsTools.getHistoricalMetrics(
                "10.0.0.1", "linux", "cpu", "usage", "cpu9", null, null);

        assertTrue(result.contains("No historical data points matching label filter 'cpu9'."));
        assertFalse(result.contains("Data Points:"));
    }

    @Test
    void getHistoricalMetricsWithoutLabelFilterShouldIncludeAllSeries() {
        Map<String, List<Value>> series = new LinkedHashMap<>();
        series.put("cpu0", List.of(new Value("10.0", 1000L)));
        series.put("cpu1", List.of(new Value("20.0", 2000L)));

        MetricsHistoryData historyData = MetricsHistoryData.builder()
                .field(Field.builder().name("usage").build())
                .values(series)
                .build();

        when(metricsDataService.getMetricHistoryData("10.0.0.1", "linux", "cpu", "usage", "6h", false))
                .thenReturn(historyData);

        String result = metricsTools.getHistoricalMetrics(
                "10.0.0.1", "linux", "cpu", "usage", "  ", "6h", false);

        assertTrue(result.contains("Data Points: 2\n"));
        assertTrue(result.contains("Label: cpu0 | Time: 1000 | Value: 10.0\n"));
        assertTrue(result.contains("Label: cpu1 | Time: 2000 | Value: 20.0\n"));
    }
}
