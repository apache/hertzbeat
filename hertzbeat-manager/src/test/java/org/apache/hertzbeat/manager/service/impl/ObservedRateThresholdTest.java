/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.apache.hertzbeat.observability.metrics.interpolation.ObservedMetricDifferences;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

/** Direct observation functions use physical times and only then aggregate the measured group. */
class ObservedRateThresholdTest {
    private static final String CONTROL = "rollup_samples:raw";

    private final CollectorScopedMetricsQueryService console = mock(CollectorScopedMetricsQueryService.class);

    private final ScopedMetricWindowReader reader = new ScopedMetricWindowReader(console);

    private static DatasourceQueryData.SchemaData stream(String id, String team, String unit, double... pairs) {
        var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null), new DatasourceQueryData.MetricField("bytes", "number", unit));
        var schema = new DatasourceQueryData.MetricSchema(fields, Map.of("team", team), Map.of("metricStreamId", id.repeat(64)));
        var rows = new ArrayList<Object[]>();
        for (int i = 0; i < pairs.length; i += 2) {
            rows.add(new Object[]{100000L + (long) pairs[i], pairs[i + 1]});
        }
        return new DatasourceQueryData.SchemaData(schema, rows);
    }

    private void returns(List<DatasourceQueryData.SchemaData> frames) {
        doAnswer(invocation -> {
            CollectorScopedMetricsQueryService.Request request = invocation.getArgument(0);
            var context = new OtlpMetricsConsoleDto.Context();
            context.setWorkspaceId(request.workspaceId());
            context.setStart(request.start());
            context.setEnd(request.end());
            String summary = JsonUtil.toJson(Map.of("query", "bytes", "aggregation", request.aggregation(), "groupBy", "team", "temporalAggregation", CONTROL));
            var result = new DatasourceQueryData("A", 200, null, frames);
            return new OtlpMetricsConsoleDto(context, summary, "greptime-sql", "observations", result,
                    new OtlpMetricsConsoleDto.Stats(frames.size(), frames.size(), null), null, null);
        }).when(console).query(any());
    }

    private List<Map<String, Object>> evaluate(String change, String unit, String aggregation) {
        return evaluate(change, unit, aggregation, "max");
    }

    private List<Map<String, Object>> evaluate(String change, String unit, String aggregation, String reducer) {
        String spec = JsonUtil.toJson(Map.of("version", 1, "input", Map.of("query", "bytes", "temporalAggregation", CONTROL,
                "groupBy", "team", "aggregation", aggregation, "step", "2"), "sourceUnit", unit, "scale", 1, "offsetSeconds", 0,
                "windowSeconds", 60, "reducer", reducer, "comparator", ">=", "threshold", -Double.MAX_VALUE, "change", change));
        return reader.readAt("owner", spec, "greptime-sql", 150000L);
    }

    @ParameterizedTest
    @CsvSource({"per_second,By/s,12", "derivative,By/s,12", "per_minute,By/min,720", "per_hour,By/h,43200"})
    void usesEachHostsObservedSpacingBeforeGrouping(String change, String unit, double expected) {
        returns(List.of(stream("a", "active", "By", 0, 20, 2000, 32, 7000, 12), stream("b", "active", "By", 500, 10, 2000, 19, 7000, 24),
                stream("c", "flat", "By", 500, 9, 7000, 9), stream("d", "single", "By", 17500, 1)));
        assertEquals(List.of(Map.of("team", "active", "__value__", expected), Map.of("team", "flat", "__value__", 0D)), evaluate(change, unit, "sum"));
        assertEquals(2D, evaluate(change, "1", "count").getFirst().get("__value__"));
        assertThrows(AlertExpressionException.class, () -> evaluate(change, "By", "sum"));
    }

    @Test
    void elapsedTimeUsesAllDistinctObservedTimestampsInOneSeries() {
        returns(List.of(stream("a", "active", "By", 0, 20, 2000, 32, 7000, 12), stream("b", "flat", "By", 500, 9, 2000, 9),
                stream("c", "single", "By", 17500, 1)));
        assertEquals(List.of(Map.of("__value__", 10.5D)), evaluate("dt", "s", "sum"));
        returns(List.of(stream("a", "active", "By", 1000, 1), stream("b", "flat", "By", 1000, 7)));
        assertEquals(List.of(), evaluate("dt", "s", "sum"));
    }

    @Test
    void matchesGraphPrecisionAndRejectsAmbiguousPhysicalStreams() {
        var samples = stream("a", "active", "By/s", 0, -Double.MAX_VALUE, 4000, Double.MAX_VALUE);
        returns(List.of(samples));
        assertEquals(Double.MAX_VALUE / 2, evaluate("derivative", "(By/s)/s", "sum").getFirst().get("__value__"));
        returns(List.of(samples, samples));
        assertThrows(AlertExpressionException.class, () -> evaluate("dt", "s", "sum"));
    }

    @Test
    void roundsTheObservedChangeToTheOutputUnitAndPreservesMeasuredZero() {
        returns(List.of(stream("a", "active", "By", 0, 0, 2000, Double.MIN_VALUE)));
        assertEquals(30 * Double.MIN_VALUE, evaluate("per_minute", "By/min", "sum").getFirst().get("__value__"));
        assertEquals(1800 * Double.MIN_VALUE, evaluate("per_hour", "By/h", "sum").getFirst().get("__value__"));
        assertEquals(List.of(), evaluate("per_second", "By/s", "sum"));
        returns(List.of(stream("a", "active", "By", 0, Double.MIN_VALUE, 2000, 0)));
        assertEquals(-30 * Double.MIN_VALUE, evaluate("per_minute", "By/min", "sum").getFirst().get("__value__"));
        assertEquals(List.of(), evaluate("derivative", "By/s", "sum"));
        returns(List.of(stream("a", "active", "By", 0, 0, 2000, 2 * Double.MIN_NORMAL - Double.MIN_VALUE)));
        assertEquals(Math.nextDown(60 * Double.MIN_NORMAL), evaluate("per_minute", "By/min", "sum").getFirst().get("__value__"));
        returns(List.of(stream("a", "active", "By", 0, 0, 1000, Double.MIN_VALUE)));
        assertEquals(60 * Double.MIN_VALUE, evaluate("per_minute", "By/min", "sum").getFirst().get("__value__"));
        returns(List.of(stream("a", "flat", "By", 0, Double.MIN_VALUE, 2000, Double.MIN_VALUE)));
        assertEquals(0D, evaluate("per_hour", "By/h", "sum").getFirst().get("__value__"));
    }

    @Test
    void unsafeIntervalsLeaveObservedRatesUndefined() {
        var frames = List.of(stream("a", "active", "By", 0, 0, 9_007_199_254_740_992D, 1));
        assertEquals(List.of(), ObservedMetricDifferences.group(frames, "bytes", "By/h", "sum", "per_hour"));
        assertEquals(1D, ObservedMetricDifferences.group(frames, "bytes", "By", "sum", "diff").getFirst().getData().getFirst()[1]);
    }

    @ParameterizedTest
    @CsvSource({"per_second,s,1,0x1.0p-1022", "derivative,s,1,0x1.0p-1022", "per_minute,min,60,0x1.e000000000001p-1017",
                "per_hour,h,3600,0x1.c200000000001p-1011"})
    void roundsSubnormalAndOrdinaryRatesOverAnIrregularMeasuredInterval(String change, String suffix, int period, double boundary) {
        double rise = 635_007_547_459_240L * Double.MIN_VALUE;
        returns(List.of(stream("a", "rising", "By", 0, 0, 141, rise), stream("b", "falling", "By", 0, rise, 141, 0),
                stream("c", "ordinary", "By", 0, 0, 141, 141)));
        assertEquals(List.of(Map.of("team", "rising", "__value__", boundary), Map.of("team", "falling", "__value__", -boundary),
                Map.of("team", "ordinary", "__value__", 1000D * period)), evaluate(change, "By/" + suffix, "sum"));
    }

    @Test
    void roundsScaledIntegersOutsideTheExactRangeAfterDivision() {
        returns(List.of(stream("a", "active", "By", 0, 0, 141, (1L << 43) + 1)));
        assertEquals(3_743_018_307_322_978.5, evaluate("per_minute", "By/min", "sum").getFirst().get("__value__"));
    }

    @Test
    void timeAverageDistinguishesAnUnrepresentableRateFromMeasuredZeroAndAbsence() {
        returns(List.of(stream("a", "active", "By", 0, 0, 1000, 0, 2000, Double.MIN_VALUE)));
        assertThrows(AlertExpressionException.class, () -> evaluate("per_second", "By/s", "sum", "avg"));
        returns(List.of(stream("a", "active", "By", 0, 0, 1000, 0, 2000, 2 * Double.MIN_VALUE)));
        assertEquals(Double.MIN_VALUE, evaluate("per_second", "By/s", "sum", "avg").getFirst().get("__value__"));
        returns(List.of(stream("a", "flat", "By", 0, 0, 1000, Double.MIN_VALUE, 2000, 0)));
        assertEquals(0D, evaluate("per_second", "By/s", "sum", "avg").getFirst().get("__value__"));
        returns(List.of(stream("a", "single", "By", 1000, 1)));
        assertEquals(List.of(), evaluate("per_second", "By/s", "sum", "avg"));
    }

    @Test
    void writeChecksTheFullPhysicalWindowInTheAuthenticatedWorkspace() {
        String expression = JsonUtil.toJson(Map.of("version", 1, "input", Map.of("query", "bytes", "temporalAggregation", CONTROL,
                "groupBy", "team", "aggregation", "sum", "step", "2"), "sourceUnit", "By/s", "scale", 1, "offsetSeconds", 7,
                "windowSeconds", 1800, "reducer", "max", "comparator", ">", "threshold", 1, "change", "per_second"));
        doAnswer(invocation -> {
            CollectorScopedMetricsQueryService.Request request = invocation.getArgument(0);
            assertEquals("owner", request.workspaceId());
            assertEquals(1800000L, request.end() - request.start());
            throw new IllegalArgumentException("Too many physical samples");
        }).when(console).query(any());
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("owner");
        try {
            assertThrows(AlertExpressionException.class, () -> reader.validate(expression, "greptime-sql"));
            verify(console).query(any());
            returns(List.of());
            reader.validate(expression, "greptime-sql");
        } finally {
            AuthTokenRequestContext.clear();
        }
    }
}
