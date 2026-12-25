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

package org.apache.hertzbeat.observability.metrics.rollup;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.junit.jupiter.api.Test;

class MetricWeightedGaugeTest {
    private static SchemaData stream(String cadence, long[] times, Double... values) {
        List<Object[]> data = new ArrayList<>();
        for (int i = 0; i < times.length; i++) { data.add(new Object[]{times[i] * 1000, values[i]}); }
        Map<String, String> labels = cadence == null ? Map.of("team", "one") : Map.of("team", "one", MetricTypeBuckets.SUBMISSION, cadence);
        return new SchemaData(new MetricSchema(List.of(), labels, Map.of()), data);
    }

    @Test
    void timeWeightsThePhysicalStreamsBeforeSumming() {
        var result = MetricWeightedGauge.evaluate("capacity", "By", List.of(
                stream("gauge/10", new long[]{1}, 12d),
                stream("gauge/10", new long[]{11, 21, 31}, 16d, 16d, 16d),
                stream("gauge/10", new long[]{41, 51, 181}, 18d, 18d, 0d)), 60, false, 32);
        var frame = result.getFrames().getFirst();
        assertEquals(Map.of("team", "one"), frame.getSchema().getLabels());
        assertEquals("By", frame.getSchema().getFields().getLast().getUnit());
        assertEquals(List.of(16d, 0d), frame.getData().stream().map(point -> point[1]).toList());
        assertEquals("60000", frame.getSchema().getMeta().get("rollupGapStarts"));
        assertEquals("181000", frame.getSchema().getMeta().get(MetricTypeBuckets.LAST_OBSERVATION));
    }

    @Test
    void irregularOrUndeclaredIntervalsCannotProduceWeights() {
        for (var input : List.of(stream(null, new long[]{1, 11}, 1d, 2d), stream("rate/10", new long[]{1}, 1d),
                stream("gauge/10", new long[]{1, 5}, 1d, 2d), stream("gauge/86401", new long[]{1}, 1d))) {
            assertThrows(TelemetryStorageUnavailableException.class, () -> MetricWeightedGauge.evaluate("m", null, List.of(input), 60, false, 1));
        }
        var missing = MetricWeightedGauge.evaluate("m", null, List.of(stream(null, new long[]{1}, (Double) null)), 60, false, 1);
        assertEquals(List.of(), missing.getFrames());
    }

    @Test
    void conflictingCadencesCannotInflateTheSameGroup() {
        var first = stream("gauge/2", new long[]{3}, 16d);
        var redeclared = stream("gauge/4", new long[]{3}, 16d);
        assertThrows(TelemetryStorageUnavailableException.class,
                () -> MetricWeightedGauge.evaluate("m", null, List.of(first, redeclared), 12, false, 32));
    }

    @Test
    void nonDivisibleBucketsUseTheActualSubmissionSlots() {
        var result = MetricWeightedGauge.evaluate("m", null, List.of(stream("gauge/10", new long[]{2, 12, 22, 32, 42},
                8d, 8d, 8d, 8d, 8d)), 15, false, 1);
        assertEquals(List.of(8d, 8d, 8d), result.getFrames().getFirst().getData().stream().map(point -> point[1]).toList());
    }

    @Test
    void onlyAverageTimeRollupsAndSpatialSumsApply() {
        assertEquals(60, MetricWeightedGauge.seconds("rollup_avg_60", "60", "sum"));
        assertThrows(ObservabilityQueryRequestException.class, () -> MetricWeightedGauge.seconds("rollup_sum_60", "60", "sum"));
        assertThrows(ObservabilityQueryRequestException.class, () -> MetricWeightedGauge.seconds("raw", "60", "avg"));
    }
}
