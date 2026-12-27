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

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.IntStream;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricField;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.query.ArithmeticFormulaValidator;
import org.apache.hertzbeat.common.observability.query.MetricOutliers;
import org.apache.hertzbeat.common.observability.query.MetricWindowSelection;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

class MetricPeerOutliersTest {
    private static final List<MetricField> FIELDS = List.of(new MetricField("timestamp", "time", null), new MetricField("measure", "number", "By"));

    @Test
    void madMeasuresAllPeersAndUsesStrictPercentageOfReportedValues() {
        var groups = new ArrayList<>(IntStream.range(0, 38).mapToObj(i -> frame("g" + i, 0, 0, 0)).toList());
        var half = frame("half", 0, "NaN", 11);
        var all = frame("last", 18, 19, 17);
        groups.addAll(List.of(half, all));
        assertEquals(List.of(half, all), selected(groups, new MetricOutliers("MAD", 3, 49.0)));
        var strict = selected(groups, new MetricOutliers("mad", 3, 50.0));
        assertEquals(1, strict.size());
        assertSame(all, strict.getFirst());
        assertEquals(List.of(), selected(groups, new MetricOutliers("mad", 3, 100.0)));
    }

    @Test
    void dbscanUsesTheAlignedMedianAndConnectsNearbyPeersAcrossCommonChanges() {
        var a = frame("a", 10, 110, 10, 12);
        var b = frame("b", 11, 111, 11, "NaN");
        var c = frame("c", 9, 109, 9, 10);
        var z = frame("z", 50, 150, 50, 300);
        var groups = List.of(c, z, b, a);
        assertEquals(List.of(z), selected(groups, new MetricOutliers("DBSCAN", 1, null)));
        assertEquals(List.of(), selected(groups, new MetricOutliers("dbscan", 100, null)));
        var chain = List.of(frame("0", 0), frame("1", 1), frame("2", 2), frame("3", 3), frame("4", 15));
        assertEquals(List.of(chain.getLast()), selected(chain, new MetricOutliers("dbscan", 0.8, null)));
    }

    @Test
    void scaledAlgorithmsIncludeMagnitudeInAnOtherwiseTightPopulation() {
        for (String family : List.of("mad", "dbscan")) {
            Double pct = family.equals("mad") ? 50.0 : null;
            var nearZero = List.of(frame("a", 0), frame("b", 0), frame("c", 0), frame("z", 4));
            var elevated = List.of(frame("a", 1000), frame("b", 1000), frame("c", 1000), frame("z", 1004));
            assertEquals(List.of(elevated.getLast()), selected(elevated, new MetricOutliers(family, 1, pct)));
            assertEquals(List.of(), selected(elevated, new MetricOutliers("scaled" + family, 1, pct)));
            assertEquals(List.of(nearZero.getLast()), selected(nearZero, new MetricOutliers("scaled" + family, 1, pct)));
        }
    }

    @Test
    void ambiguousOrIncompleteComparisonCannotMasqueradeAsNoOutliers() {
        var dbscan = new MetricOutliers("dbscan", 1, null);
        var tied = List.of(frame("a", 0), frame("b", 0), frame("c", 100), frame("d", 100));
        assertThrows(TelemetryStorageUnavailableException.class, () -> selected(tied, dbscan));
        assertThrows(TelemetryStorageUnavailableException.class, () -> selected(List.of(frame("a", 0, "NaN"), frame("b", "NaN", 1)), dbscan));
        assertThrows(TelemetryStorageUnavailableException.class, () -> selected(List.of(frame("a", 7)), dbscan));
        assertEquals(List.of(), selected(List.of(), dbscan));
        assertThrows(TelemetryStorageUnavailableException.class, () -> MetricRankPopulation.select(data(tied), dbscan, 1000, 4));
        assertThrows(TelemetryStorageUnavailableException.class, () -> selected(List.of(tied.getFirst(), tied.getFirst()), dbscan));
    }

    @Test
    void extremeFiniteAndSubnormalEuclideanDistancesRemainComparable() {
        for (double amount : List.of(Double.MIN_VALUE, 1.0e307)) {
            var groups = List.of(frame("a", -amount), frame("b", 0), frame("c", amount), frame("z", amount * 12));
            assertEquals(List.of(groups.getLast()), selected(groups, new MetricOutliers("dbscan", 1, null)));
        }
    }

    @Test
    void invalidFieldDescriptorsAndUnsafeTimestampsFailAsIncompleteReads() {
        var fields = new ArrayList<>(FIELDS);
        fields.set(0, null);
        var incomplete = new SchemaData(new MetricSchema(fields, Map.of("rack", "a"), Map.of()), List.<Object[]>of(new Object[]{1000L, 1}));
        var unsafeTime = new SchemaData(new MetricSchema(FIELDS, Map.of("rack", "a"), Map.of()), List.<Object[]>of(new Object[]{Long.MAX_VALUE, 1}));
        for (var invalid : List.of(incomplete, unsafeTime)) {
            assertThrows(TelemetryStorageUnavailableException.class, () -> selected(List.of(invalid, frame("b", 1)), new MetricOutliers("mad", 1, 50.0)));
        }
    }

    @Test
    void savedExpressionsAcceptTheSameInputsAsTheScopedReader() {
        for (String expression : List.of("outliers(a, 'mad', 0.33, 50)", "outliers\u2003(b, 'scaledDBSCAN', 3)")) {
            ArithmeticFormulaValidator.validateMetric(expression, Set.of("a", "b"));
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validate(expression, Set.of("a", "b")));
        }
        assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validateMetric("outliers(c, 'DBSCAN', 1)", Set.of("a")));
        for (String bad : List.of("outliers(a, 'MAD', 1, 101)", "outliers(a, 'MAD', 1e999, 0)", "outliers(a, 'DBSCAN', 1, 5)")) {
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validateMetric(bad, Set.of("a")));
        }
        var control = MetricWindowSelection.read("outliers_v1:scaledMAD:0.33:20:rollup_v2:{}");
        assertEquals(new MetricOutliers("scaledmad", 0.33, 20.0), control.selection());
        assertEquals("rollup_v2:{}", control.temporal());
    }

    private static SchemaData frame(String rack, Object... values) {
        var points = new ArrayList<Object[]>();
        Arrays.stream(values).forEach(value -> points.add(new Object[]{1000L * (points.size() + 1), value}));
        return new SchemaData(new MetricSchema(FIELDS, Map.of("rack", rack), Map.of()), points);
    }

    private static DatasourceQueryData data(List<SchemaData> frames) {
        return new DatasourceQueryData("a", 200, null, frames);
    }

    private static List<SchemaData> selected(List<SchemaData> frames, MetricOutliers request) {
        return MetricRankPopulation.select(data(frames), request, 1000, 0).getFrames();
    }
}
