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
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.query.MetricInterpolation;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

class InterpolationPrecisionTest {
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void preservesCancellationInFixedBucketsAndAcrossHosts(boolean fixed) {
        for (double[] samples : List.of(new double[]{1e18, 1, -1e18}, new double[]{-1e18, 1, 1e18})) {
            assertEquals(1.0, reduce(fixed, "sum", samples));
            assertEquals(1.0 / 3, reduce(fixed, "avg", samples));
        }
        assertEquals(Double.MAX_VALUE, reduce(fixed, "sum", Double.MAX_VALUE, Double.MAX_VALUE, -Double.MAX_VALUE));
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void finiteAveragesSurviveIntermediateOverflow(boolean fixed) {
        assertEquals(1e308, reduce(fixed, "avg", 1e308, 1e308));
        assertEquals(-Double.MAX_VALUE, reduce(fixed, "avg", -Double.MAX_VALUE, -Double.MAX_VALUE));
        assertEquals(Math.nextDown(Double.MAX_VALUE), reduce(fixed, "avg", Double.MAX_VALUE, Math.nextDown(Double.MAX_VALUE)));
        assertEquals(2 * Double.MIN_VALUE, reduce(fixed, "avg", Double.MIN_VALUE, 2 * Double.MIN_VALUE));
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void onlyTheRequestedResultCanOverflow(boolean fixed) {
        assertThrows(TelemetryStorageUnavailableException.class, () -> reduce(fixed, "sum", 1e308, 1e308));
        assertThrows(TelemetryStorageUnavailableException.class, () -> reduce(fixed, "sum", -1e308, -1e308));
        double halfUlp = Math.ulp(Double.MAX_VALUE) / 2;
        assertThrows(TelemetryStorageUnavailableException.class, () -> reduce(fixed, "sum", Double.MAX_VALUE, halfUlp));
        assertEquals(Double.MAX_VALUE, reduce(fixed, "sum", Double.MAX_VALUE, Math.nextDown(halfUlp)));
        assertEquals(1e308, reduce(fixed, "min", 1e308, 1e308));
        assertEquals(-1e308, reduce(fixed, "max", -1e308, -1e308));
        assertEquals(2.0, reduce(fixed, "count", 1e308, 1e308));
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void subnormalPerturbationsBreakRoundingTies(boolean fixed) {
        double halfUlp = Math.ulp(1.0) / 2;
        assertEquals(Math.nextUp(1.0), reduce(fixed, "sum", 1, halfUlp, Double.MIN_VALUE));
        assertEquals(1.0, reduce(fixed, "sum", 1, halfUlp, -Double.MIN_VALUE));
        assertEquals(Math.nextUp(1.0), reduce(fixed, "avg", 2, 2, 4 * halfUlp, Double.MIN_VALUE));
        assertEquals(1.0, reduce(fixed, "avg", 2, 2, 4 * halfUlp, -Double.MIN_VALUE));
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void linearMidpointsPreserveSubnormalValuesAndTies(boolean defaultZero) {
        assertEquals(Double.MIN_VALUE, interpolate(defaultZero, Double.MIN_VALUE, Double.MIN_VALUE, 1, 2));
        assertEquals(2 * Double.MIN_VALUE, interpolate(defaultZero, Double.MIN_VALUE, 2 * Double.MIN_VALUE, 1, 2));
        assertEquals(-Double.MIN_VALUE, interpolate(defaultZero, -Double.MIN_VALUE, -Double.MIN_VALUE, 1, 2));
        assertEquals(-0.0, interpolate(defaultZero, -Double.MIN_VALUE, 0, 1, 2));
        assertEquals(0.0, interpolate(defaultZero, -0.0, 0.0, 1, 2));
        assertEquals(0.0, interpolate(defaultZero, 0.0, -0.0, 1, 2));
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void linearInterpolationRoundsOnceNearTheLargestFiniteValues(boolean defaultZero) {
        double upper = Double.MAX_VALUE;
        double lower = Math.nextDown(upper);
        assertEquals(lower, interpolate(defaultZero, lower, upper, 1, 2));
        assertEquals(lower, interpolate(defaultZero, lower, upper, 1, 3));
        assertEquals(upper, interpolate(defaultZero, lower, upper, 2, 3));
        assertEquals(upper, interpolate(defaultZero, upper, lower, 1, 4));
        assertEquals(-upper / 3, interpolate(defaultZero, -upper, upper, 1, 3));
    }

    private static double reduce(boolean fixed, String method, double... values) {
        var hosts = new ArrayList<SchemaData>();
        var points = new ArrayList<Object[]>();
        for (int i = 0; i < values.length; i++) {
            if (fixed) {
                points.add(new Object[]{(long) i, values[i]});
            } else {
                hosts.add(stream("host" + i, "target", List.<Object[]>of(new Object[]{0L, values[i]})));
            }
        }
        if (fixed) { hosts.add(stream("host", "target", points)); }
        var window = new InterpolatedMetricSeries.Window(0, values.length, fixed ? 10 : 0, 0, fixed ? method : "avg");
        var frame = InterpolatedMetricSeries.evaluate(hosts, new MetricInterpolation("null", 300, false),
                window, fixed ? "sum" : method, "reading", "1", "gauge").getFrames().getFirst();
        assertEquals("O", frame.getSchema().getMeta().get("interpolationOrigins"));
        assertEquals(fixed ? Integer.toString(values.length - 1) : "0", frame.getSchema().getMeta().get(InterpolatedMetricSeries.LAST_OBSERVED));
        return (double) frame.getData().getFirst()[1];
    }

    private static double interpolate(boolean defaultZero, double left, double right, long tick, long end) {
        var target = stream("host", "target", List.of(new Object[]{0L, left}, new Object[]{end, right}));
        var clock = stream("clock", "other", List.<Object[]>of(new Object[]{tick, 5.0}));
        var window = new InterpolatedMetricSeries.Window(0, end, defaultZero ? 1 : 0, 0, "avg");
        var spec = new MetricInterpolation(defaultZero ? "auto" : "linear", 300, defaultZero);
        var frame = InterpolatedMetricSeries.evaluate(List.of(target, clock), spec, window, "sum", "reading", "1", "gauge")
                .getFrames().stream().filter(f -> "target".equals(f.getSchema().getLabels().get("team"))).findFirst().orElseThrow();
        int index = defaultZero ? Math.toIntExact(tick) : 1;
        assertEquals(tick, frame.getData().get(index)[0]);
        assertEquals('L', frame.getSchema().getMeta().get("interpolationOrigins").charAt(index));
        assertEquals(Long.toString(end), frame.getSchema().getMeta().get(InterpolatedMetricSeries.LAST_OBSERVED));
        return (double) frame.getData().get(index)[1];
    }

    private static SchemaData stream(String id, String team, List<Object[]> data) {
        return new SchemaData(new MetricSchema(List.of(), Map.of("team", team), Map.of("metricStreamId", id)), data);
    }
}
