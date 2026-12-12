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

package org.apache.hertzbeat.warehouse.db;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.Map;
import java.util.TreeMap;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class GreptimeFormulaValuesTest {

    private static final Map<String, String> TEAM = Map.of("team", "exact");
    private static final Map<String, String> LATENCY = Map.of("__name__", "latency", "team", "exact");
    private static final Map<String, String> GAUGE = Map.of("__name__", "gauge", "team", "exact");

    @Test
    void capturedPercentileFormulasKeepTheMeasuredValueAndProviderLabels() {
        var a = series(LATENCY, Map.of(10L, 128.0));
        var b = series(GAUGE, Map.of(10L, 7.5));
        assertEquals(Map.of(TEAM, Map.of(10L, 64.0)), a.binary("/", literal(2)).groups());
        assertEquals(Map.of(TEAM, Map.of(10L, 256.0)), a.binary("+", a).groups());
        assertEquals(Map.of(LATENCY, Map.of(10L, 128.0)), a.unary("abs").groups());
        assertEquals(Map.of(TEAM, Map.of(10L, 135.5)), a.binary("+", b).groups());
    }

    @Test
    void savedDoubleNegationKeepsThePercentileAndItsNativeTeamIdentity() {
        var a = series(LATENCY, Map.of(10L, 128.0));
        var result = a.unary("finite").unary("-").unary("finite").unary("-").unary("finite");
        assertEquals(Map.of(TEAM, Map.of(10L, 128.0)), result.groups());
    }

    @Test
    void unaryPlusAndScalarClampsRetainTheNativeInstrumentLabel() {
        var a = series(LATENCY, Map.of(10L, 128.0));
        assertEquals(Map.of(LATENCY, Map.of(10L, 128.0)), a.unary("+").groups());
        assertEquals(Map.of(LATENCY, Map.of(10L, 96.0)), a.binary("clamp_max", literal(96)).groups());
        assertEquals(Map.of(LATENCY, Map.of(10L, 160.0)), a.binary("clamp_min", literal(160)).groups());
    }

    @Test
    void arithmeticIntersectsTheExactTagSetAndTickAndPreservesOperandOrder() {
        var a = series(LATENCY, Map.of(10L, 0.0, 20L, 4.0, 30L, 12.0));
        var b = GreptimeFormulaValues.vector(Map.of(GAUGE, new TreeMap<>(Map.of(9L, 18.0, 20L, 32.0)),
                Map.of("team", "exact", "region", "extra"), new TreeMap<>(Map.of(30L, 1.0))));
        assertEquals(Map.of(TEAM, Map.of(20L, -28.0)), a.binary("-", b).groups());
        assertEquals(Map.of(TEAM, Map.of(20L, 8.0)), b.binary("/", a).groups());
        assertEquals(Map.of(TEAM, Map.of(20L, 3.0, 30L, 1.0)), literal(12).binary("/", a).unary("finite").groups());
        assertEquals(Map.of(), a.binary("+", GreptimeFormulaValues.vector(Map.of())).groups());
    }

    @Test
    void finiteFilteringPreservesMeasuredZeroAndMissingSamples() {
        var a = series(LATENCY, Map.of(1L, Double.NaN, 2L, Double.POSITIVE_INFINITY, 3L, Double.NEGATIVE_INFINITY, 4L, 0.0, 5L, -2.0));
        var finite = a.unary("finite");
        assertEquals(Map.of(LATENCY, Map.of(4L, 0.0, 5L, -2.0)), finite.groups());
        assertEquals(Map.of(LATENCY, Map.of(4L, 0.0)), finite.binary(">=", literal(0)).groups());
        assertEquals(Map.of(LATENCY, Map.of(5L, -2.0)), literal(0).binary(">", finite).groups());
        assertEquals(Map.of(), finite.binary("/", literal(0)).unary("finite").groups());
    }

    @ParameterizedTest
    @CsvSource({"abs,8.0,8.0", "log2,8.0,3.0", "log10,100.0,2.0", "ceil,-1.25,-1.0", "floor,-1.25,-2.0", "+,-3.0,-3.0", "-,-3.0,3.0"})
    void emittedUnaryOperationsUseTheirMeasuredOperands(String operation, double input, double expected) {
        var frames = series(LATENCY, Map.of(10L, input)).unary(operation).groups();
        assertEquals(1, frames.size());
        assertEquals(Map.of(10L, expected), frames.values().iterator().next());
    }

    @Test
    void exactPowerOfTwoNeverCrossesItsBaseTwoLogThreshold() {
        var a = series(LATENCY, Map.of(10L, 128.0));
        var result = a.binary("*", literal(4_194_304)).unary("log2");
        assertEquals(Map.of(TEAM, Map.of(10L, 29.0)), result.groups());
        assertEquals(Map.of(), result.binary(">", literal(29)).groups());

        var powers = new TreeMap<Long, Double>();
        var exponents = new TreeMap<Long, Double>();
        for (int exponent = -1074; exponent <= 1023; exponent++) {
            powers.put((long) exponent, Math.scalb(1.0, exponent));
            exponents.put((long) exponent, (double) exponent);
        }
        assertEquals(exponents, series(LATENCY, powers).unary("log2").groups().get(LATENCY));
    }

    @Test
    void baseTwoLogMatchesTheChartOnBothSidesOfTheStrictThreshold() {
        double source = 128.0;
        var points = Map.of(1L, source - 6 * Math.ulp(source), 2L, Math.nextDown(source),
                3L, Math.nextUp(source), 4L, source + 12 * Math.ulp(source));
        var result = series(LATENCY, points).binary("*", literal(4_194_304)).unary("log2");
        assertEquals(Map.of(TEAM, Map.of(1L, Math.nextDown(29.0), 2L, 29.0, 3L, 29.0, 4L, Math.nextUp(29.0))), result.groups());
        assertEquals(Map.of(TEAM, Map.of(4L, Math.nextUp(29.0))), result.binary(">", literal(29)).groups());
    }

    @Test
    void clampAndPowerUseTheScalarInItsAuthoredPosition() {
        var a = series(LATENCY, Map.of(1L, -2.0, 2L, 4.0));
        assertEquals(Map.of(1L, 0.0, 2L, 4.0), a.binary("clamp_min", literal(0)).groups().values().iterator().next());
        assertEquals(Map.of(1L, -2.0, 2L, 1.0), a.binary("clamp_max", literal(1)).groups().values().iterator().next());
        assertEquals(Map.of(TEAM, Map.of(1L, 4.0, 2L, 16.0)), a.binary("^", literal(2)).groups());
        assertEquals(Map.of(TEAM, Map.of(1L, 0.25, 2L, 16.0)), literal(2).binary("^", a).groups());
    }

    @Test
    void extremaChooseOneSourceOnTiesAndCarryTheWinnerAtEachTick() {
        var a = series(LATENCY, Map.of(1L, -7.0, 2L, 10.0, 3L, 2.0));
        var b = series(GAUGE, Map.of(1L, 3.0, 2L, 6.0, 3L, 2.0, 4L, 99.0));
        var lower = a.binary("<=", b).binary("or", b.binary("<", a));
        assertEquals(Map.of(LATENCY, Map.of(1L, -7.0, 3L, 2.0), GAUGE, Map.of(2L, 6.0)), lower.groups());
        assertEquals(Map.of(TEAM, Map.of(1L, -7.0, 2L, 6.0, 3L, 2.0)), lower.binary("*", literal(1)).groups());
        var higher = a.binary(">=", b).binary("or", b.binary(">", a)).binary("*", literal(1));
        assertEquals(Map.of(TEAM, Map.of(1L, 3.0, 2L, 10.0, 3L, 2.0)), higher.groups());
        assertEquals(Map.of(LATENCY, a.groups().get(LATENCY), GAUGE, Map.of(4L, 99.0)), a.binary("or", b).groups());
    }

    @Test
    void identicalGroupTagsCanSwitchNamesBetweenTicksButCannotMultiplyMatch() {
        var other = series(TEAM, Map.of(1L, 10.0, 2L, 20.0));
        var disjoint = GreptimeFormulaValues.vector(Map.of(LATENCY, new TreeMap<>(Map.of(1L, 1.0)), GAUGE, new TreeMap<>(Map.of(2L, 2.0))));
        assertEquals(Map.of(TEAM, Map.of(1L, 11.0, 2L, 22.0)), disjoint.binary("+", other).groups());
        var overlap = GreptimeFormulaValues.vector(Map.of(LATENCY, new TreeMap<>(Map.of(1L, 1.0)), GAUGE, new TreeMap<>(Map.of(1L, 2.0))));
        assertThrows(IllegalStateException.class, () -> overlap.binary("+", other));
        assertThrows(IllegalStateException.class, () -> other.binary("<", overlap));
        assertThrows(IllegalStateException.class, () -> overlap.binary("*", literal(1)));
    }

    @Test
    void boundedUnionRejectsCombinedInputsBeyondThePointLimit() {
        var samples = new TreeMap<Long, Double>();
        for (long tick = 0; tick < 38_400; tick++) { samples.put(tick, 1.0); }
        var full = series(TEAM, samples);
        assertEquals(38_400, full.binary("or", full).groups().get(TEAM).size());
        var extra = series(TEAM, Map.of(38_400L, 2.0));
        assertThrows(IllegalStateException.class, () -> full.binary("or", extra));
        samples.put(38_400L, 1.0);
        assertThrows(IllegalStateException.class, () -> series(TEAM, samples));
    }

    private static GreptimeFormulaValues literal(double value) {
        return GreptimeFormulaValues.literal(value);
    }

    private static GreptimeFormulaValues series(Map<String, String> labels, Map<Long, Double> points) {
        return GreptimeFormulaValues.vector(Map.of(labels, new TreeMap<>(points)));
    }
}
