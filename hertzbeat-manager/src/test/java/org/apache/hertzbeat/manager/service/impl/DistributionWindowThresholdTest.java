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

package org.apache.hertzbeat.manager.service.impl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.junit.jupiter.api.Test;

class DistributionWindowThresholdTest {
    private static final String PLAN = """
            {"version":1,"input":{"query":"parcel_bucket","aggregation":"histogram_p95","temporalAggregation":"distribution_window","groupBy":"team"},
             "sourceUnit":"ms","scale":1,"offsetSeconds":0,"windowSeconds":60,"reducer":"percentile","comparator":">","threshold":3}
            """;

    @Test
    void savedPercentileGraphProviderAcceptsOnlyTheScopedPhysicalPopulation() {
        var console = mock(CollectorScopedMetricsQueryService.class);
        var reader = new ScopedMetricWindowReader(console);
        var context = new OtlpMetricsConsoleDto.Context();
        context.setWorkspaceId("parcel");
        context.setStart(40000L);
        context.setEnd(100000L);
        var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null), new DatasourceQueryData.MetricField("parcel_bucket", "number", "ms"));
        var schema = new DatasourceQueryData.MetricSchema(fields, Map.of("team", "shipping"), null);
        var frame = new DatasourceQueryData.SchemaData(schema, List.<Object[]>of(new Object[]{100000L, 3.919}));
        var data = new DatasourceQueryData("A", 200, null, List.of(frame));
        String summary = """
                {"query":"parcel_bucket","aggregation":"histogram_p95","temporalAggregation":"distribution_window","groupBy":"team"}
                """;
        var selected = new OtlpMetricsConsoleDto(context, summary, "greptime-sql", "distribution_window", data, new OtlpMetricsConsoleDto.Stats(1, 1, 100000L), null, null);
        when(console.query(any())).thenReturn(selected);
        assertEquals(List.of(Map.of("team", "shipping", "__value__", 3.919)), reader.readAt("parcel", PLAN, "Greptime-promql", 100000));
        assertThrows(AlertExpressionException.class, () -> reader.readAt("foreign", PLAN, "Greptime-promql", 100000));
        selected.setDatasource("another-provider");
        assertThrows(AlertExpressionException.class, () -> reader.readAt("parcel", PLAN, "Greptime-promql", 100000));
    }

    @Test
    void bindsOneDistributionToTheOwningWorkspaceAndExactWindow() {
        var plan = MetricWindowThreshold.parse(PLAN, "Greptime-promql");
        var request = plan.request("peer", 90009, plan.windowSeconds());
        assertEquals("peer", request.workspaceId());
        assertEquals(30009, request.start());
        assertEquals(90009, request.end());
        assertEquals("histogram_p95", request.aggregation());
        assertEquals("distribution_window", plan.queryMode());
    }

    @Test
    void boundsPooledDurationIndependentlyOfSteppedReaders() {
        for (long seconds : List.of(60L, 86400L, 172800L, 2628000L)) {
            String expression = PLAN.replace("\"windowSeconds\":60", "\"windowSeconds\":" + seconds);
            assertEquals(seconds, MetricWindowThreshold.parse(expression, "Greptime-promql").windowSeconds());
        }
        for (long seconds : List.of(59L, 2628001L, Long.MAX_VALUE)) {
            String expression = PLAN.replace("\"windowSeconds\":60", "\"windowSeconds\":" + seconds);
            assertThrows(AlertExpressionException.class, () -> MetricWindowThreshold.parse(expression, "Greptime-promql"));
        }
    }

    @Test
    void rejectsFractionalPooledSecondsBeforeIntegerCoercion() {
        for (String seconds : List.of("60.5", "2628000.5", "2628000.00000000000001")) {
            String fractional = PLAN.replace("\"windowSeconds\":60", "\"windowSeconds\":" + seconds);
            assertThrows(AlertExpressionException.class, () -> MetricWindowThreshold.parse(fractional, "Greptime-promql"));
        }
        String integral = PLAN.replace("\"windowSeconds\":60", "\"windowSeconds\":2628000.0");
        assertEquals(2628000L, MetricWindowThreshold.parse(integral, "Greptime-promql").windowSeconds());
    }

    @Test
    void keepsTheSteppedGaugePlanAtOneDay() {
        String gauge = PLAN.replace("distribution_window", "rollup_type_v1:as_count:raw").replace("histogram_p95", "sum")
                .replace("percentile", "sum").replace("parcel_bucket", "parcel").replace("\"groupBy\"", "\"step\":\"3600\",\"groupBy\"");
        String oneDay = gauge.replace("\"windowSeconds\":60", "\"windowSeconds\":86400");
        assertEquals(86400L, MetricWindowThreshold.parse(oneDay, "Greptime-promql").windowSeconds());
        assertThrows(AlertExpressionException.class, () -> MetricWindowThreshold.parse(oneDay.replace("86400", "86401"), "Greptime-promql"));
    }

    @Test
    void rejectsDifferentSourcesReducersAndTruncatedDistributions() {
        for (String invalid : List.of(PLAN.replace("distribution_window", "raw"), PLAN.replace("histogram_p95", "avg"),
                PLAN.replace("percentile", "max"), PLAN.replace("\"scale\":1", "\"factor\":2,\"scale\":1"),
                PLAN.replace("\"groupBy\"", "\"limit\":\"1\",\"groupBy\""), PLAN.replace("parcel_bucket", "not a metric"))) {
            assertThrows(AlertExpressionException.class, () -> MetricWindowThreshold.parse(invalid, "Greptime-promql"));
        }
        assertThrows(AlertExpressionException.class, () -> MetricWindowThreshold.parse(PLAN, "greptime-sql"));
    }
}
