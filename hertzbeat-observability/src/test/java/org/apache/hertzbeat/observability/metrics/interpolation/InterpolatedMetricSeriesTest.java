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

package org.apache.hertzbeat.observability.metrics.interpolation;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.query.ArithmeticFormulaValidator;
import org.apache.hertzbeat.common.observability.query.MetricInterpolation;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class InterpolatedMetricSeriesTest {
    @Test
    void alignsThePhysicalHostsBeforeReducingTheirGroup() {
        var a = stream("a", "team1", 0, 15, 30, 25, 60, 35);
        var b = stream("b", "team1", -20, -20, 10, 10, 40, 40);
        var frame = read(List.of(a, b), 0, 40, 0, "linear", 300, false).getFirst();
        assertEquals(List.of(0L, 10000L, 30000L, 40000L), frame.getData().stream().map(row -> row[0]).toList());
        assertEquals(28 + 1.0 / 3, (double) frame.getData().get(1)[1], 1e-12);
        assertEquals(55.0, frame.getData().get(2)[1]);
        assertEquals("MMMM", frame.getSchema().getMeta().get("interpolationOrigins"));
        var single = read(List.of(a), 0, 40, 0, "zero", 300, false).getFirst();
        assertEquals(2, single.getData().size());
    }

    @Test
    void isolatedGaugeCarriesForFiveMinutesThenDefaultsAndEmptyGroupsStayAbsent() {
        var frames = read(List.of(stream("x", "one", 900, 1), stream("other", "two", -60, 999)), 0, 1800, 60, "auto", 300, true);
        assertEquals(1, frames.size());
        var f = frames.getFirst();
        assertEquals("900000", f.getSchema().getMeta().get(InterpolatedMetricSeries.LAST_OBSERVED));
        assertEquals("D".repeat(15) + "O" + "H".repeat(5) + "D".repeat(10), f.getSchema().getMeta().get("interpolationOrigins"));
        for (int i = 0; i <= 30; i++) { assertEquals(i >= 15 && i <= 20 ? 1.0 : 0.0, f.getData().get(i)[1]); }
        assertTrue(read(List.of(stream("x", "one", -60, 19)), 0, 1800, 60, "auto", 300, true).isEmpty());
    }

    @Test
    void unreportedFixedIntervalsBreakTheChartWithoutAddingValues() {
        var a = stream("a", "one", 0, 4, 30, 6);
        var frame = read(List.of(a), 0, 30, 10, "null", 300, false).getFirst();
        assertEquals(List.of(0L, 30000L), frame.getData().stream().map(row -> row[0]).toList());
        assertEquals("10000", frame.getSchema().getMeta().get("rollupGapStarts"));
        assertEquals("OO", frame.getSchema().getMeta().get("interpolationOrigins"));
    }

    @Test
    void declaredCountersDefaultOnlyMissingBucketsAfterAggregation() {
        var rows = List.of(stream("a", "one", 60, 4), stream("b", "one", 60, 6));
        var window = new InterpolatedMetricSeries.Window(0, 120000, 60000, 0, "avg");
        for (String type : List.of("counter", "updown_counter")) {
            var result = InterpolatedMetricSeries.evaluate(rows, new MetricInterpolation("auto", 300, true),
                    window, "sum", "size", "By", type).getFrames().getFirst();
            assertEquals(List.of(0.0, 10.0, 0.0), result.getData().stream().map(row -> row[1]).toList());
            assertEquals("DOD", result.getSchema().getMeta().get("interpolationOrigins"));
        }
    }

    @Test
    void explicitNullAndReportedZeroHaveDifferentOriginsFromMissingBuckets() {
        var a = stream("a", "one", 0, 7, 60, 0, 180, 4);
        var f = read(List.of(a), 0, 240, 60, "null", 600, true).getFirst();
        assertEquals("OODOD", f.getSchema().getMeta().get("interpolationOrigins"));
        assertEquals(0.0, f.getData().get(1)[1]);
        var withNull = stream("b", "one", 0, 3, 60, 4, 180, 8);
        withNull.getData().get(1)[1] = null;
        var interrupted = read(List.of(withNull), 0, 240, 60, "last", 300, true).getFirst();
        assertEquals(List.of(0L, 180000L, 240000L), interrupted.getData().stream().map(row -> row[0]).toList());
    }

    @Test
    void savedFormsUseTheSameLimitsAndGrammarAsTheMetricEditor() {
        for (var expr : List.of("fill(a,'linear',300)", "default_zero(a.fill(null))", "a.fill(last, 600) + default_zero(b)", "fill(a, zero, 0)")) {
            ArithmeticFormulaValidator.validateMetric(expr, Set.of("a", "b"));
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validate(expr, Set.of("a", "b")));
        }
        for (var expr : List.of("fill(a,last,601)", "a.fill(linear,-1)", "default_zero(c)", "fill(a,guess)")) {
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validateMetric(expr, Set.of("a")));
        }
    }

    @Test
    void unknownGaugeTypeAndOversizedGridsCannotBecomeApparentZeros() {
        var rows = List.of(stream("a", "one", 0, 1));
        var window = new InterpolatedMetricSeries.Window(0, 60000, 1000, 0, "avg");
        assertThrows(TelemetryStorageUnavailableException.class, () -> InterpolatedMetricSeries.evaluate(rows,
                new MetricInterpolation("auto", 300, true), window, "sum", "size", "By", null));
        assertThrows(TelemetryStorageUnavailableException.class, () -> read(rows, 0, 1200, 1, "null", 0, true));
    }

    private static List<SchemaData> read(List<SchemaData> sources, int start, int end, int width, String method, int limit, boolean zero) {
        var window = new InterpolatedMetricSeries.Window(1000L * start, 1000L * end, 1000L * width, 0, "avg");
        return InterpolatedMetricSeries.evaluate(sources, new MetricInterpolation(method, limit, zero), window, "sum", "size", "By", "gauge").getFrames();
    }

    private static SchemaData stream(String id, String group, int... observationPairs) {
        var points = new ArrayList<Object[]>();
        for (int i = 0; i < observationPairs.length; i += 2) {
            points.add(new Object[]{1000L * observationPairs[i], (double) observationPairs[i + 1]});
        }
        return new SchemaData(new MetricSchema(List.of(), Map.of("team", group), Map.of("metricStreamId", id)), points);
    }
}
