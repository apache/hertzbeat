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

package org.apache.hertzbeat.observability.metrics.rank;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.IntStream;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricField;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.query.ArithmeticFormulaValidator;
import org.apache.hertzbeat.common.observability.query.MetricSeriesRank;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

class MetricRankPopulationTest {
    private static final List<MetricField> FIELDS = List.of(new MetricField("__ts__", "time", null), new MetricField("items", "number", "{item}"));

    @Test
    void nativePerTickSentinelsFitTheExistingTotalPointBudget() {
        long start = 1_800_000_000_000L;
        int ticks = 1200;
        int sentinel = MetricRankPopulation.sentinel(start, start + (ticks - 1) * 1000L, 1000);
        org.junit.jupiter.api.Assertions.assertTrue((long) sentinel * ticks <= MetricRankPopulation.MAX_POINTS);
    }

    @Test
    void winnersAfterTheFirstHundredKeepTheirOriginalSamples() {
        var frames = IntStream.range(0, 134).mapToObj(i -> frame("%03d".formatted(i), Map.of(), new Object[]{1000L, i})).toList();
        for (int limit : List.of(5, 10, 25, 50, 100)) {
            var winners = select(frames, limit, "mean", false);
            assertEquals(limit, winners.size());
            assertSame(frames.getLast(), winners.getFirst());
            assertSame(frames.get(frames.size() - limit), winners.getLast());
        }
        assertThrows(TelemetryStorageUnavailableException.class, () -> MetricRankPopulation.select(data(frames),
                new MetricSeriesRank(100, "min", true), 1000, 134));
    }

    @Test
    void signsTiesAndMissingIntervalsUseTheSameSupportInBothDirections() {
        var negative = frame("a", Map.of(), new Object[]{1000L, -8}, new Object[]{2000L, -4});
        var zero = frame("b", Map.of(), new Object[]{1000L, 0});
        var gap = frame("c", Map.of("rollupGapStarts", "2000"), new Object[]{1000L, 6}, new Object[]{3000L, 5});
        var none = frame("d", Map.of(), new Object[]{1000L, "NaN"});
        var values = List.of(none, gap, zero, negative);
        assertEquals(List.of(zero, gap, negative), select(values, 5, "area", false));
        assertEquals(List.of(negative, zero, gap), select(values, 5, "area", true));
        for (String stat : List.of("max", "min", "mean", "sum", "last")) {
            assertEquals(List.of(gap, zero, negative), select(values, 5, stat, false));
        }
        assertEquals(List.of(negative, gap, zero), select(values, 5, "l2norm", false));
        var interrupted = frame("e", Map.of(), new Object[]{1000L, 9}, new Object[]{2000L, "NaN"}, new Object[]{3000L, 9});
        assertEquals(List.of(zero, interrupted), select(List.of(interrupted, zero), 5, "area", false));
    }

    @Test
    void extremeFiniteScoresRemainComparableAndIncompleteDataFailsClosed() {
        var a = frame("a", Map.of(), new Object[]{1000L, 1e307}, new Object[]{2000L, 1e308});
        var b = frame("b", Map.of(), new Object[]{1000L, 1e308}, new Object[]{2000L, 1e308});
        for (String stat : List.of("sum", "mean", "l2norm", "area")) {
            assertEquals(List.of(b, a), select(List.of(a, b), 5, stat, false));
        }
        assertThrows(TelemetryStorageUnavailableException.class, () -> select(List.of(a, a), 5, "max", false));
        assertThrows(TelemetryStorageUnavailableException.class, () -> select(List.of(frame("x", Map.of(), new Object[]{1000L, null})), 5, "max", true));
    }

    @Test
    void savedRankPreservesTheEditorsWhitespaceGrammar() {
        ArithmeticFormulaValidator.validateMetric("\u00a0top\u2003(a,\u00a05,'min','asc')\ufeff", Set.of("a"));
    }

    @Test
    void savedRankRejectsNonWhitespaceControlCharacters() {
        for (String expression : List.of("\001top(a,5,'max','desc')", "bottom5_min(a)\037")) {
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validateMetric(expression, Set.of("a")));
        }
    }

    @Test
    void savedRanksHaveTheSameMetricOnlyGrammar() {
        var refs = Set.of("a");
        for (String expr : List.of("top(a, 100, 'sum', 'desc')", "bottom10_min(a)", "top20_l2norm(a)", "top15_area2(a)")) {
            ArithmeticFormulaValidator.validateMetric(expr, refs);
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validate(expr, refs));
        }
        for (String expr : List.of("top(a, 15, 'sum', 'asc')", "top5_sum(a)", "bottom10_min(b)", "top(a,5,'max','up')")) {
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validateMetric(expr, refs));
        }
    }

    @Test
    void successfulPartialMatricesCannotEstablishMembership() {
        var response = new org.apache.hertzbeat.warehouse.store.history.tsdb.vm.PromQlQueryContent("success",
                new org.apache.hertzbeat.warehouse.store.history.tsdb.vm.PromQlQueryContent.ContentData("matrix", List.of()));
        org.junit.jupiter.api.Assertions.assertTrue(response.completeScalarMatrix());
        response.setWarnings(List.of("partial response"));
        org.junit.jupiter.api.Assertions.assertFalse(response.completeScalarMatrix());
        response.setWarnings(null);
        response.setStatus("error");
        org.junit.jupiter.api.Assertions.assertFalse(response.completeScalarMatrix());
    }

    private static SchemaData frame(String rack, Map<String, String> meta, Object[]... points) {
        return new SchemaData(new MetricSchema(FIELDS, Map.of("rack", rack), meta), List.of(points));
    }

    private static DatasourceQueryData data(List<SchemaData> frames) {
        return new DatasourceQueryData("a", 200, null, frames);
    }

    private static List<SchemaData> select(List<SchemaData> frames, int n, String statistic, boolean ascending) {
        return MetricRankPopulation.select(data(frames), new MetricSeriesRank(n, statistic, ascending), 0, 0).getFrames();
    }
}
