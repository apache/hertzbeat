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

import org.apache.hertzbeat.alert.service.MetricWindowGroup;
import org.apache.hertzbeat.alert.util.AlertUtil;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.observability.ingestion.service.OtlpIngestionWorkspaceService;
import org.apache.hertzbeat.observability.metrics.service.impl.CollectorScopedMetricsQueryServiceImpl;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** Scheduled native windows use measured, grouped console samples and the supplied owner. */
class ScopedMetricWindowReaderTest {
    private static final String CONTROL = "rollup_v2:" + org.apache.hertzbeat.common.util.JsonUtil.toJson(
            Map.of("mode", "fixed", "aggregation", "max", "intervalSeconds", 15));

    private static final String PLAN = plan(CONTROL, 120);

    private final CollectorScopedMetricsQueryService console = mock(CollectorScopedMetricsQueryService.class);
    private final ScopedMetricWindowReader reader = new ScopedMetricWindowReader(console);

    private static String plan(String control, int windowSeconds) {
        return plan(control, windowSeconds, "15");
    }

    private static String plan(String control, int windowSeconds, String step) {
        var input = new HashMap<>(Map.of("query", "pressure", "groupBy", "team", "aggregation", "sum",
                "filter", "stage=night", "temporalAggregation", control));
        if (step != null) {
            input.put("step", step);
        }
        return org.apache.hertzbeat.common.util.JsonUtil.toJson(Map.of("version", 1, "input", input,
                "sourceUnit", "ms", "scale", 0.001, "offsetSeconds", 10, "windowSeconds", windowSeconds,
                "reducer", "avg", "comparator", ">", "threshold", 0));
    }

    @Test
    void reducesFiniteMeasuredBucketsByGroupInTheirDisplayUnit() {
        when(console.query(any())).thenAnswer(invocation -> {
            CollectorScopedMetricsQueryService.Request request = invocation.getArgument(0);
            assertEquals("owner", request.workspaceId());
            assertEquals(10000L, request.start());
            assertEquals(130000L, request.end());
            var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null),
                    new DatasourceQueryData.MetricField("pressure", "number", "ms"));
            var frames = List.of(frame(fields, "harbor", 7D, null, 13D), frame(fields, "orchard", -3D, -1D),
                    frame(fields, "absent", Double.NaN));
            var result = new OtlpMetricsConsoleDto();
            var context = new OtlpMetricsConsoleDto.Context();
            context.setStart(request.start());
            context.setEnd(request.end());
            result.setContext(context);
            result.setQueryMode("rollup");
            result.setDatasource("greptime-sql");
            result.setResults(new DatasourceQueryData("A", 200, null, frames));
            return result;
        });
        var rows = reader.readAt("owner", PLAN, "greptime-sql", 140000);
        assertEquals(2, rows.size());
        assertEquals(Map.of("team", "harbor", "__value__", 0.01), rows.getFirst());
        assertEquals("orchard", rows.getLast().get("team"));
        assertNull(rows.getLast().get("__value__"));
    }

    @Test
    void rankedWindowsRequireTheExactProviderAndCompleteMeasuredPopulation() {
        var plan = plan("rank_v1:5:max:desc:raw", 120);
        var result = new OtlpMetricsConsoleDto();
        result.setQueryMode("rank");
        result.setDatasource("Greptime-promql");
        var context = new OtlpMetricsConsoleDto.Context();
        context.setStart(10000L);
        context.setEnd(130000L);
        result.setContext(context);
        var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null),
                new DatasourceQueryData.MetricField("pressure", "number", "ms"));
        result.setResults(new DatasourceQueryData("A", 200, null, List.of(frame(fields, "selected", 120D))));
        result.setStats(new OtlpMetricsConsoleDto.Stats(1, 1, 15000L));
        when(console.query(any())).thenReturn(result);
        assertEquals(List.of(Map.of("team", "selected", "__value__", 0.12)), reader.readAt("owner", plan, "Greptime-promql", 140000L));
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", plan, "greptime-sql", 140000L));
        result.getStats().setTotalSeries(2);
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", plan, "Greptime-promql", 140000L));
    }

    @Test
    void selectedOutlierWindowsUseOriginalMeasurementsAndTheCompleteWorkspacePopulation() {
        String control = "outliers_v1:mad:3:50:raw";
        String expression = plan(control, 120);
        var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null), new DatasourceQueryData.MetricField("__value__", "number", "ms"));
        var measured = frame(fields, "outlying", 1D, 3D, 5D);
        measured.getData().getFirst()[1] = "NaN";
        measured.getData().getLast()[1] = "5.0";
        var context = new OtlpMetricsConsoleDto.Context();
        context.setWorkspaceId("owner");
        context.setStart(10000L);
        context.setEnd(130000L);
        var result = new OtlpMetricsConsoleDto(context, "max by (team) (pressure)", "Greptime-promql", "outliers",
                new DatasourceQueryData("A", 200, null, List.of(measured)), new OtlpMetricsConsoleDto.Stats(1, 1, 45000L), null, null);
        when(console.query(any())).thenAnswer(invocation -> {
            CollectorScopedMetricsQueryService.Request request = invocation.getArgument(0);
            assertEquals(control, request.temporalAggregation());
            assertNull(request.limit());
            return result;
        });
        assertEquals(List.of(Map.of("team", "outlying", "__value__", 0.004)), reader.readAt("owner", expression, "Greptime-promql", 140000));
        assertThrows(AlertExpressionException.class, () -> reader.readAt("other", expression, "Greptime-promql", 140000));
        assertThrows(AlertExpressionException.class, () -> reader.validate(expression.replace("\"groupBy\"", "\"limit\":\"1\",\"groupBy\""), "Greptime-promql"));
        assertThrows(AlertExpressionException.class, () -> reader.validate(expression, "greptime-sql"));
        result.setStats(new OtlpMetricsConsoleDto.Stats(2, 1, null));
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", expression, "Greptime-promql", 140000));
        assertWindowBoundary(control, "Greptime-promql", "10", 1199 * 10);
    }

    @ParameterizedTest
    @CsvSource({"max,gaugeRollupUnit", "histogram_p95,percentileRollupUnit"})
    void recognizesOnlyMatchingUnscaledRollupUnitMetadata(String aggregation, String unitMetadata) {
        String control = "rank_v1:5:max:desc:nested_min_20_after_max_10";
        var input = Map.of("query", "pressure", "groupBy", "team", "aggregation", aggregation, "temporalAggregation", control, "step", "20");
        String saved = org.apache.hertzbeat.common.util.JsonUtil.toJson(Map.of("version", 1, "input", input, "scale", 1,
                "offsetSeconds", 10, "windowSeconds", 120, "reducer", "max", "comparator", ">", "threshold", 0));
        var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null), new DatasourceQueryData.MetricField("__value__", "number", "By"));
        var group = frame(fields, "main", 17D);
        group.getSchema().setMeta(Map.of(unitMetadata, "By"));
        var context = new OtlpMetricsConsoleDto.Context();
        context.setWorkspaceId("owner");
        context.setStart(10000L);
        context.setEnd(130000L);
        var result = new OtlpMetricsConsoleDto(context, "max by (team) (pressure)", "Greptime-promql", "rank",
                new DatasourceQueryData("A", 200, null, List.of(group)), new OtlpMetricsConsoleDto.Stats(1, 1, 15000L), null, null);
        when(console.query(any())).thenReturn(result);
        assertEquals(17D, reader.readAt("owner", saved, "Greptime-promql", 140000L).getFirst().get("__value__"));
        String scaled = saved.replace("\"scale\":1", "\"scale\":0.5");
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", scaled, "Greptime-promql", 140000L));
        String measured = saved.replace("\"scale\":1", "\"sourceUnit\":\"By\",\"scale\":1");
        assertEquals(17D, reader.readAt("owner", measured, "Greptime-promql", 140000L).getFirst().get("__value__"));
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", plan(control, 120, "20"), "Greptime-promql", 140000L));
        group.getSchema().setMeta(Map.of(unitMetadata, "ms"));
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", saved, "Greptime-promql", 140000L));
        String wrongKind = "gaugeRollupUnit".equals(unitMetadata) ? "percentileRollupUnit" : "gaugeRollupUnit";
        group.getSchema().setMeta(Map.of(wrongKind, "By"));
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", saved, "Greptime-promql", 140000L));
        group.getSchema().setMeta(null);
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", saved, "Greptime-promql", 140000L));
    }

    @Test
    void nativeMetricAliasesResolveThroughTheSameConsoleMapping() {
        String control = "rank_v1:5:max:desc:rollup_max_10";
        String expression = plan(control, 120, "10");
        for (var alias : Map.of("system.load.15", "system_load_15", "system.cpu.utilization", "system_cpu_utilization_ratio",
                "system.cpu.idle", "system_cpu_idle_percent").entrySet()) {
            var threshold = MetricWindowThreshold.parse(expression.replace("pressure", alias.getKey()), "Greptime-promql");
            assertEquals(alias.getValue(), threshold.request("owner", 140000L, 120L).query());
        }
        assertThrows(AlertExpressionException.class, () -> reader.validate(expression.replace("pressure", "unknown.dotted.metric"), "Greptime-promql"));
    }

    @Test
    void unrepresentableDisplayChangeCannotSignalMeasuredNoChange() {
        var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null), new DatasourceQueryData.MetricField("pressure", "number", "ms"));
        var stream = frame(fields, "engine", 0D, Double.MIN_VALUE);
        stream.getSchema().setMeta(Map.of("metricStreamId", "1".repeat(64)));
        var context = new OtlpMetricsConsoleDto.Context();
        context.setWorkspaceId("owner");
        context.setStart(10000L);
        context.setEnd(130000L);
        String control = "rollup_samples:raw";
        var query = Map.of("query", "pressure", "aggregation", "sum", "groupBy", "team", "temporalAggregation", control);
        var result = new OtlpMetricsConsoleDto(context, org.apache.hertzbeat.common.util.JsonUtil.toJson(query), "greptime-sql", "observations",
                new DatasourceQueryData("A", 200, null, List.of(stream)), new OtlpMetricsConsoleDto.Stats(1, 1, 30000L), null, null);
        String expression = plan(control, 120).replace("\"scale\":", "\"change\":\"abs_diff\",\"scale\":").replace("\">\"", "\"<=\"");
        when(console.query(any())).thenReturn(result);
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", expression, "greptime-sql", 140000L));
        stream.getData().getLast()[1] = 0D;
        assertEquals(0D, reader.readAt("owner", expression, "greptime-sql", 140000L).getFirst().get("__value__"));
    }

    @Test
    void rejectsAnUnexecutableFixedWindowAtSaveTime() {
        assertDoesNotThrow(() -> reader.validate(plan(CONTROL, 1199 * 15), "greptime-sql"));
        assertThrows(AlertExpressionException.class, () -> reader.validate(plan(CONTROL, 1199 * 15 + 1), "greptime-sql"));
        assertThrows(AlertExpressionException.class, () -> reader.validate(plan(CONTROL, 21600), "greptime-sql"));
        verifyNoInteractions(console);
    }

    @Test
    void boundsRankedMovingAndNestedWindowsAtTheirExecutedCadence() {
        String moving = "rollup_v2:" + org.apache.hertzbeat.common.util.JsonUtil.toJson(
                Map.of("mode", "moving", "aggregation", "sum", "intervalSeconds", 60));
        String nested = "rank_v1:5:max:desc:rollup_v2:" + org.apache.hertzbeat.common.util.JsonUtil.toJson(
                Map.of("mode", "fixed", "aggregation", "sum", "intervalSeconds", 10,
                        "layers", List.of(Map.of("kind", "time", "aggregation", "max", "intervalSeconds", 17))));
        assertWindowBoundary("rank_v1:5:max:desc:raw", "Greptime-promql", "10", 1199 * 10);
        assertWindowBoundary(moving, "greptime-sql", "7", 1199 * 7);
        assertWindowBoundary(nested, "greptime-sql", null, 1199 * 17 - 10);
        verifyNoInteractions(console);
    }

    @Test
    void boundsInterpolationToItsExecutedRawGridOrFixedBuckets() {
        String raw = "rollup_interpolation_v1:default_zero:auto:300:raw";
        String fixed = "rollup_interpolation_v1:fill:linear:60:" + CONTROL;
        assertWindowBoundary(raw, "greptime-sql", "3", 3597);
        assertWindowBoundary(fixed, "greptime-sql", "15", 1199 * 15);
        for (String invalid : List.of(raw.replace("raw", "rate"), fixed.replace("fixed", "moving"),
                raw.replace("300", "601"), "rank_v1:3:max:desc:" + raw)) {
            assertThrows(AlertExpressionException.class, () -> reader.validate(plan(invalid, 60), "greptime-sql"));
        }
        assertThrows(AlertExpressionException.class, () -> reader.validate(plan(raw, 60).replace("\"sum\"", "\"not_a_reducer\""), "greptime-sql"));
        assertThrows(AlertExpressionException.class, () -> reader.validate(plan(raw, 60, null), "greptime-sql"));
        assertThrows(AlertExpressionException.class, () -> reader.validate(plan(raw, 60), "Greptime-promql"));
        verifyNoInteractions(console);
    }

    @Test
    void selectedLegacyRollupsRetainTheOuterReadStepAndBothPointBounds() {
        for (String selection : List.of("rank_v1:5:max:desc:", "outliers_v1:mad:3:50:")) {
            String simple = selection + "rollup_max_10";
            String nested = selection + "nested_min_20_after_max_10";
            assertWindowBoundary(simple, "Greptime-promql", "10", 11990);
            assertWindowBoundary(nested, "Greptime-promql", "20", 23980);
            for (String invalid : List.of(selection + "nested_min_20_after_max_20", selection + "nested_min_20_after_raw",
                    selection + "nested_min_20_after_max_0", selection + "rollup_max_90000", selection + "rollup_unknown_20")) {
                assertThrows(AlertExpressionException.class, () -> reader.validate(plan(invalid, 120, "20"), "Greptime-promql"));
            }
            assertThrows(AlertExpressionException.class, () -> reader.validate(plan(nested, 120, "10"), "Greptime-promql"));
            assertThrows(AlertExpressionException.class, () -> reader.validate(plan(simple, 120, "10"), "greptime-sql"));
            assertThrows(AlertExpressionException.class, () -> reader.validate(plan(simple, 9, "10"), "Greptime-promql"));
        }
        verifyNoInteractions(console);
    }

    @Test
    void derivedWindowReducesFiniteObservationsAcrossArithmeticGaps() {
        var input = Map.of("query", "derived.ratio", "groupBy", "team", "temporalAggregation", "raw", "step", "15");
        var avg = org.apache.hertzbeat.common.util.JsonUtil.toJson(Map.of("version", 1, "input", input,
                "windowSeconds", 120, "offsetSeconds", 0, "scale", 1, "reducer", "avg", "comparator", ">", "threshold", 0));
        var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null),
                new DatasourceQueryData.MetricField("__value__", "number", null));
        var balanced = frame(fields, "balanced", 1e18, null, 1D, -1e18);
        var large = frame(fields, "large", 1e308, 1e308);
        var context = new OtlpMetricsConsoleDto.Context();
        context.setWorkspaceId("owner");
        context.setStart(10000L);
        context.setEnd(130000L);
        var result = new OtlpMetricsConsoleDto(context, "native expression", "Greptime-promql", "derived",
                new DatasourceQueryData("A", 200, null, List.of(balanced, large)), new OtlpMetricsConsoleDto.Stats(2, 2, 60000L), null, null);
        when(console.query(any())).thenReturn(result);
        assertEquals(List.of(Map.of("team", "balanced", "__value__", 1D / 3), Map.of("team", "large", "__value__", 1e308)),
                reader.readAt("owner", avg, "Greptime-promql", 130000));
        String sum = avg.replace("\"avg\"", "\"sum\"");
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", sum, "Greptime-promql", 130000));
        result.getResults().setFrames(List.of(balanced));
        result.setStats(new OtlpMetricsConsoleDto.Stats(1, 1, 60000L));
        assertEquals(List.of(Map.of("team", "balanced", "__value__", 1D)), reader.readAt("owner", sum, "Greptime-promql", 130000));
    }

    @Test
    void reducesOnlyCertifiedInterpolationSamplesWithOneFinalRounding() {
        String control = "rollup_interpolation_v1:fill:linear:300:raw";
        String expr = plan(control, 120).replace("0.001", "1.0");
        var result = new OtlpMetricsConsoleDto();
        result.setQuery(control);
        result.setQueryMode("interpolation");
        result.setDatasource("greptime-sql");
        var context = new OtlpMetricsConsoleDto.Context();
        context.setStart(10000L);
        context.setEnd(130000L);
        result.setContext(context);
        var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null),
                new DatasourceQueryData.MetricField("pressure", "number", "ms"));
        context.setWorkspaceId("owner");
        var balanced = frame(fields, "balanced", 1e16, 1D, -1e16);
        var large = frame(fields, "large", 1e308, 1e308);
        for (var frame : List.of(balanced, large)) {
            frame.getSchema().setMeta(new HashMap<>(Map.of("interpolationOrigins", frame == balanced ? "OLM" : "OO")));
        }
        result.setResults(new DatasourceQueryData("A", 200, null, List.of(balanced, large)));
        result.setStats(new OtlpMetricsConsoleDto.Stats(2, 2, 45000L));
        when(console.query(any())).thenReturn(result);
        assertEquals(List.of(Map.of("team", "balanced", "__value__", 1D / 3), Map.of("team", "large", "__value__", 1e308)),
                reader.readAt("owner", expr, "greptime-sql", 140000));
        result.getStats().setTotalSeries(3);
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", expr, "greptime-sql", 140000));
        result.getStats().setTotalSeries(2);
        context.setWorkspaceId("other");
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", expr, "greptime-sql", 140000));
        context.setWorkspaceId("owner");
        for (String origins : List.of("", "OL", "OOX")) {
            balanced.getSchema().getMeta().put("interpolationOrigins", origins);
            assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", expr, "greptime-sql", 140000));
        }
    }

    @Test
    void keepsMissingAndMeasuredGroupLabelsDistinctForTheScheduler() {
        String control = "rollup_interpolation_v1:fill:null:0:raw";
        String expr = plan(control, 120);
        when(console.query(any())).thenAnswer(invocation -> {
            CollectorScopedMetricsQueryService.Request request = invocation.getArgument(0);
            var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null),
                    new DatasourceQueryData.MetricField("pressure", "number", "ms"));
            var tagged = frame(fields, "ops", 9D);
            var missing = frame(fields, "", 5D);
            missing.getSchema().setLabels(Map.of());
            for (var group : List.of(tagged, missing)) {
                group.getSchema().setMeta(Map.of("interpolationOrigins", "O"));
            }
            var context = new OtlpMetricsConsoleDto.Context();
            context.setStart(request.start());
            context.setEnd(request.end());
            context.setWorkspaceId(request.workspaceId());
            return new OtlpMetricsConsoleDto(context, control, "greptime-sql", "interpolation",
                    new DatasourceQueryData("A", 200, null, List.of(tagged, missing)), new OtlpMetricsConsoleDto.Stats(2, 2, 15000L), null, null);
        });
        var preview = reader.read("owner", expr, "greptime-sql");
        assertEquals(java.util.Set.of("__value__"), preview.getLast().keySet());
        var rows = reader.readScheduled("owner", expr, "greptime-sql");
        assertEquals(java.util.Set.of("team", "__value__"), rows.getFirst().keySet());
        assertEquals("ops", rows.getFirst().get("team"));
        assertEquals("mw/7/" + AlertUtil.calculateFingerprint(Map.of("team", "ops")), ((MetricWindowGroup) rows.getFirst()).fingerprint(7L));
        assertEquals("mw/7/" + AlertUtil.calculateFingerprint(Map.of()), ((MetricWindowGroup) rows.getLast()).fingerprint(7L));
    }

    @Test
    void rejectsAnEditablePartialInterpolationPopulationBeforeQuerying() {
        String raw = plan("rollup_interpolation_v1:fill:last:0:raw", 60);
        String capped = raw.replace("\"input\":{", "\"input\":{\"limit\":\"1\",");
        assertThrows(AlertExpressionException.class, () -> reader.validate(capped, "greptime-sql"));
        verifyNoInteractions(console);
    }

    @Test
    void boundsTypeModifiersAtTheCapturedCadenceAndKeepsGaugeDelegation() {
        String raw = "rollup_type_v1:as_rate:raw";
        for (String provider : List.of("greptime-sql", "Greptime-promql")) {
            assertWindowBoundary(raw, provider, "2", 2398);
            assertThrows(AlertExpressionException.class, () -> reader.validate(plan(raw, 60, null), provider));
            var limited = plan(raw, 60).replace("\"input\":{", "\"input\":{\"limit\":\"1\",");
            assertThrows(AlertExpressionException.class, () -> reader.validate(limited, provider));
        }
        assertWindowBoundary("rollup_type_v1:as_count:" + CONTROL, "greptime-sql", null, 1199 * 15);
        assertWindowBoundary("rollup_type_v1:as_count:rollup_avg_15", "greptime-sql", "15", 1199 * 15);
        assertWindowBoundary("rollup_type_v1:as_rate:nested_max_30_after_sum_15", "Greptime-promql", "30", 1199 * 30);
        assertThrows(AlertExpressionException.class, () -> reader.validate(plan("rollup_type_v1:as_count:rollup_avg_15", 60, "7"), "greptime-sql"));
        assertThrows(AlertExpressionException.class, () -> reader.validate(plan("rollup_type_v1:as_count:rate", 60), "greptime-sql"));
        assertThrows(AlertExpressionException.class, () -> reader.validate(plan("rollup_type_v1:as_count:" + CONTROL, 60), "Greptime-promql"));
        verifyNoInteractions(console);
    }

    @Test
    void typeModifiersUseTheExecutedUnitGroupAndWorkspaceForPreviewAndRecovery() {
        String control = "rollup_type_v1:as_rate:raw";
        String expr = plan(control, 120).replace("0.001", "1.0");
        var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null),
                new DatasourceQueryData.MetricField("pressure", "number", "ms"));
        var balanced = frame(fields, "balanced", 1e16, 1D, -1e16);
        var zero = frame(fields, "orchard", 0D);
        var absent = frame(fields, "dry", Double.NaN);
        absent.getData().getFirst()[1] = "NaN";
        var empty = frame(fields, "empty");
        // A raw unchanged PromQL gauge returns text values on the same typed console path.
        zero.getData().getFirst()[1] = "0.0";
        var result = new OtlpMetricsConsoleDto();
        var context = new OtlpMetricsConsoleDto.Context();
        result.setContext(context);
        result.setDatasource("Greptime-promql");
        result.setQuery(control);
        result.setQueryMode("type-modifier");
        result.setResults(new DatasourceQueryData("A", 200, null, List.of(balanced, zero, absent, empty)));
        result.setStats(new OtlpMetricsConsoleDto.Stats(4, 3, 45000L));
        when(console.queryCompleteGroups(any())).thenAnswer(invocation -> {
            CollectorScopedMetricsQueryService.Request request = invocation.getArgument(0);
            assertEquals("owner", request.workspaceId());
            context.setStart(request.start());
            context.setEnd(request.end());
            return result;
        });
        context.setWorkspaceId("owner");
        var rows = reader.readScheduled("owner", expr, "Greptime-promql");
        assertEquals(2, rows.size());
        assertEquals(1D / 3, rows.getFirst().get("__value__"));
        assertEquals("mw/7/" + AlertUtil.calculateFingerprint(Map.of("team", "balanced")), ((MetricWindowGroup) rows.getFirst()).fingerprint(7L));
        assertNull(rows.getLast().get("__value__"));
        assertEquals(rows, reader.read("owner", expr, "Greptime-promql"));
        String multiplied = expr.replace("\"scale\":", "\"factor\":2,\"scale\":");
        assertEquals(2D / 3, reader.readScheduled("owner", multiplied, "Greptime-promql").getFirst().get("__value__"));
        assertEquals(2, reader.read("owner", multiplied.replace("\"factor\":2", "\"factor\":0"), "Greptime-promql").size());
        assertThrows(AlertExpressionException.class, () -> reader.read("owner", expr, "greptime-sql"));
        context.setWorkspaceId("other");
        assertThrows(AlertExpressionException.class, () -> reader.read("owner", expr, "Greptime-promql"));
        context.setWorkspaceId("owner");
        absent.getData().getFirst()[1] = "+Inf";
        assertThrows(AlertExpressionException.class, () -> reader.read("owner", expr, "Greptime-promql"));
        absent.getData().getFirst()[1] = null;
        assertThrows(AlertExpressionException.class, () -> reader.read("owner", expr, "Greptime-promql"));
        absent.getData().getFirst()[1] = "NaN";
        result.setDatasource("greptime-sql");
        assertThrows(AlertExpressionException.class, () -> reader.read("owner", expr, "greptime-sql"));
        result.setDatasource("Greptime-promql");
        result.setQuery(control.replace("rate", "count"));
        assertThrows(AlertExpressionException.class, () -> reader.read("owner", expr, "Greptime-promql"));
    }

    @Test
    void movingModifierSaveProvesGaugeDelegationWithoutRequiringRecentSamples() {
        String control = "rollup_type_v1:as_count:rollup_v2:{\"mode\":\"moving\",\"aggregation\":\"max\",\"intervalSeconds\":60}";
        String expr = plan(control, 600, "15");
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("owner");
        try {
            when(console.queryCompleteGroups(any())).thenAnswer(invocation -> {
                CollectorScopedMetricsQueryService.Request request = invocation.getArgument(0);
                assertEquals("owner", request.workspaceId());
                assertEquals(1000L, request.end() - request.start());
                assertEquals(control, request.temporalAggregation());
                var context = new OtlpMetricsConsoleDto.Context();
                context.setWorkspaceId("owner");
                context.setStart(request.start());
                context.setEnd(request.end());
                return new OtlpMetricsConsoleDto(context, control, "greptime-sql", "type-modifier", new DatasourceQueryData("A", 200, null, List.of()),
                        new OtlpMetricsConsoleDto.Stats(0, 0, null), "no_matching_metrics", null);
            }).thenThrow(new IllegalArgumentException("Unsupported counter interval"));
            assertDoesNotThrow(() -> reader.validate(expr, "greptime-sql"));
            assertThrows(AlertExpressionException.class, () -> reader.validate(expr, "greptime-sql"));
        } finally {
            AuthTokenRequestContext.clear();
        }
    }

    @Test
    void exactlyFullGaugePopulationIsDistinctFromAnOmittedThresholdCrossing() {
        var size = new java.util.concurrent.atomic.AtomicInteger(32);
        String control = "rollup_type_v1:as_rate:" + CONTROL;
        var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null),
                new DatasourceQueryData.MetricField("pressure", "number", "ms"));
        var workspace = mock(OtlpIngestionWorkspaceService.class, invocation -> {
            assertEquals("getBoundedMetricsConsole", invocation.getMethod().getName());
            assertEquals("33", invocation.getArgument(17, String.class));
            var frames = java.util.stream.IntStream.range(0, Math.min(size.get(), 33))
                    .mapToObj(id -> frame(fields, "team" + id, id == 32 ? 100D : 0D)).toList();
            var context = new OtlpMetricsConsoleDto.Context();
            context.setWorkspaceId("owner");
            context.setStart(invocation.getArgument(3, Long.class));
            context.setEnd(invocation.getArgument(4, Long.class));
            return new OtlpMetricsConsoleDto(context, control, "greptime-sql", "type-modifier", new DatasourceQueryData("A", 200, null, frames),
                    new OtlpMetricsConsoleDto.Stats(frames.size(), frames.size(), null), null, null);
        });
        var bounded = new ScopedMetricWindowReader(new CollectorScopedMetricsQueryServiceImpl(workspace));
        String expr = plan(control, 120);
        assertEquals(32, bounded.readAt("owner", expr, "greptime-sql", 140000).size());
        size.incrementAndGet();
        assertThrows(AlertExpressionException.class, () -> bounded.readAt("owner", expr, "greptime-sql", 140000));
    }

    private void assertWindowBoundary(String control, String provider, String step, int maximum) {
        assertDoesNotThrow(() -> reader.validate(plan(control, maximum, step), provider));
        assertThrows(AlertExpressionException.class, () -> reader.validate(plan(control, maximum + 1, step), provider));
    }

    @Test
    void differencesAdjacentObservationsWithinEachPhysicalStreamBeforeGrouping() {
        String control = "rollup_samples:raw";
        String expr = plan(control, 120).replace("\"scale\":0.001", "\"change\":\"diff\",\"scale\":1");
        var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null),
                new DatasourceQueryData.MetricField("pressure", "number", "ms"));
        var left = frame(fields, "harbor", 10D, 5D, 7D);
        var right = frame(fields, "harbor", 1D, 13D, 15D);
        var missing = frame(fields, "unpaired", 80D);
        var zero = frame(fields, "zero", 9D, 9D);
        var streams = List.of(left, right, missing, zero);
        for (int i = 0; i < streams.size(); i++) {
            streams.get(i).getSchema().setMeta(Map.of("metricStreamId", String.format("%064x", i + 1)));
        }
        var context = new OtlpMetricsConsoleDto.Context();
        context.setWorkspaceId("owner");
        context.setStart(10000L);
        context.setEnd(130000L);
        var query = Map.of("query", "pressure", "aggregation", "sum", "groupBy", "team", "temporalAggregation", control);
        var data = new OtlpMetricsConsoleDto(context, org.apache.hertzbeat.common.util.JsonUtil.toJson(query), "greptime-sql", "observations",
                new DatasourceQueryData("A", 200, null, streams), new OtlpMetricsConsoleDto.Stats(4, 4, 45000L), null, null);
        when(console.query(any())).thenReturn(data);
        var rows = reader.readAt("owner", expr, "greptime-sql", 140000L);
        assertEquals(2, rows.size());
        var harbor = rows.stream().filter(row -> "harbor".equals(row.get("team"))).findFirst().orElseThrow();
        assertEquals(5.5, harbor.get("__value__"));
        assertNull(rows.stream().filter(row -> "zero".equals(row.get("team"))).findFirst().orElseThrow().get("__value__"));
        assertThrows(AlertExpressionException.class, () -> reader.readAt("other", expr, "greptime-sql", 140000L));
        for (var change : Map.of("groupBy", "host", "aggregation", "avg").entrySet()) {
            var mismatch = new HashMap<>(query);
            mismatch.put(change.getKey(), change.getValue());
            data.setQuery(org.apache.hertzbeat.common.util.JsonUtil.toJson(mismatch));
            assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", expr, "greptime-sql", 140000L));
        }
        data.setQuery(org.apache.hertzbeat.common.util.JsonUtil.toJson(query));
        // The grouped changes are -3 and +8. Applying abs per stream or after time reduction gives a different mean.
        right.getData().get(1)[1] = 3D;
        right.getData().getLast()[1] = 9D;
        var absolute = reader.readAt("owner", expr.replace("\"diff\"", "\"abs_diff\""), "greptime-sql", 140000L);
        assertEquals(2, absolute.size());
        assertEquals(5.5, absolute.stream().filter(row -> "harbor".equals(row.get("team"))).findFirst().orElseThrow().get("__value__"));
        right.getSchema().setMeta(left.getSchema().getMeta());
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", expr, "greptime-sql", 140000L));
    }

    @Test
    void nonzeroDifferencesThatRoundBelowTheDisplayableAverageRemainMissing() {
        var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null),
                new DatasourceQueryData.MetricField("pressure", "number", "ms"));
        var left = frame(fields, "harbor", 0D, Double.MIN_VALUE);
        var right = frame(fields, "harbor", 0D, 0D);
        left.getSchema().setMeta(Map.of("metricStreamId", "0".repeat(64)));
        right.getSchema().setMeta(Map.of("metricStreamId", "1".repeat(64)));
        assertEquals(List.of(), org.apache.hertzbeat.observability.metrics.interpolation.ObservedMetricDifferences.group(
                List.of(left, right), "pressure", "ms", "avg", false));
    }

    @Test
    void mergesInterleavedPhysicalStreamsWithinTheirIndividualPointBudgets() {
        var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null),
                new DatasourceQueryData.MetricField("pressure", "number", "ms"));
        var streams = new java.util.ArrayList<DatasourceQueryData.SchemaData>();
        for (int host = 0; host < 2; host++) {
            var stream = frame(fields, "harbor");
            stream.getSchema().setMeta(Map.of("metricStreamId", String.format("%064x", host)));
            for (int i = 0; i < 602; i++) {
                stream.getData().add(new Object[]{2L * i + host, (double) i});
            }
            streams.add(stream);
        }
        var result = org.apache.hertzbeat.observability.metrics.interpolation.ObservedMetricDifferences.group(
                streams, "pressure", "ms", "sum", false);
        assertEquals(1, result.size());
        var points = result.getFirst().getData();
        assertEquals(1202, points.size());
        assertEquals(2L, points.getFirst()[0]);
        assertEquals(1203L, points.getLast()[0]);
        assertTrue(points.stream().allMatch(point -> point[1].equals(1D)));
    }

    @Test
    void rejectsOverridesAndUnsupportedProvidersBeforeReading() {
        assertThrows(AlertExpressionException.class, () -> reader.readAt(null, PLAN, "greptime-sql", 140000));
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", PLAN, "another-provider", 140000));
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", PLAN.replace("\"groupBy\"", "\"workspaceId\""), "greptime-sql", 140000));
        assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", PLAN.replace("120", "86401"), "greptime-sql", 140000));
        verifyNoInteractions(console);
    }

    private static DatasourceQueryData.SchemaData frame(List<DatasourceQueryData.MetricField> fields, String team, Double... values) {
        var rows = new java.util.ArrayList<Object[]>();
        for (int i = 0; i < values.length; i++) {
            rows.add(new Object[]{15000L * (i + 1), values[i]});
        }
        return new DatasourceQueryData.SchemaData(new DatasourceQueryData.MetricSchema(fields, Map.of("team", team), Map.of()), rows);
    }
}
