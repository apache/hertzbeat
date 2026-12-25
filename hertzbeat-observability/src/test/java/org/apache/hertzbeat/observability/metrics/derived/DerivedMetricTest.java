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

package org.apache.hertzbeat.observability.metrics.derived;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.warehouse.repository.MetricQueryRepository;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class DerivedMetricTest {
    @Test
    void bindsOnlyValidatedScopedOperandsAndPreservesPrecedence() {
        var metric = new DerivedMetric("good", "bad", "(a / (a + b)) * 100");
        assertEquals("((good{tag=\"$1\"}) / ((good{tag=\"$1\"}) + (bad{tag=\"$1\"}))) * 100",
                metric.expression(name -> name + "{tag=\"$1\"}"));
        assertTrue(DerivedMetric.named("derived.connector_health"));
        assertFalse(DerivedMetric.named("derived_connector_health"));
        assertThrows(IllegalArgumentException.class, () -> new DerivedMetric("derived.recursive", null, "a"));
        assertThrows(IllegalArgumentException.class, () -> new DerivedMetric("good", null, "a or vector(1)"));
        assertThrows(IllegalArgumentException.class, () -> new DerivedMetric("good", "bad", "a"));
        assertThrows(IllegalArgumentException.class, () -> new DerivedMetric("good", null, "1"));
        assertThrows(IllegalArgumentException.class, () -> new DerivedMetric("good", null, "a+a+a+a+a+a+a+a+a"));
    }

    @Test
    void expandsPaddedLiteralsAsDecimalBeforeBindingMetricNames() {
        String formula = "a * 00012 + 0.010 - .001 + 0000 / 008";
        var metric = new DerivedMetric("gauge_010", null, formula);
        assertEquals("(gauge_010{rack=\"010\"}) * 12 + 0.010 - .001 + 0 / 8",
                metric.expression(name -> name + "{rack=\"010\"}"));
        assertEquals(formula, metric.formula());
    }

    @Test
    void ordinaryAutoWeightedSumsUseTheUnweightedComputedValue() {
        assertTrue(DerivedMetricReader.raw("rollup_auto_weighted_v1:raw", "sum"));
        assertFalse(DerivedMetricReader.raw("rollup_weighted_v1:raw", "sum"));
        assertFalse(DerivedMetricReader.raw("rollup_auto_weighted_v1:raw", "max"));
        assertFalse(DerivedMetricReader.raw("rollup_auto_weighted_v1:rollup_avg_60", "sum"));
    }

    @Test
    void retainsMeasuredZeroAndLeavesUndefinedSamplesAbsent() {
        var repository = mock(MetricQueryRepository.class);
        var fields = new DatasourceQueryData.MetricSchema(List.of(), Map.of("__name__", "good", "team", "blue"), null);
        var data = new DatasourceQueryData.SchemaData(fields, List.of(new Object[]{1000L, "NaN"}, new Object[]{1500L, "-inf"},
                new Object[]{1750L, "inf"}, new Object[]{2000L, "+Inf"}, new Object[]{3000L, "0"}));
        var read = new DatasourceQueryData("a", 200, null, List.of(data));
        var scope = new OtlpMetricsConsoleDto.Context();
        scope.setStart(1000L);
        scope.setEnd(3000L);
        when(repository.queryDerivedRange("(good)", 1000L, 3000L, "1", 2))
                .thenReturn(new MetricQueryRepository.PromqlRangeQueryResult("Greptime-promql", read, null));
        var reply = DerivedMetricReader.read(scope, "derived.good", new DerivedMetric("good", null, "a"), repository, name -> name, "1", 1);
        assertEquals(Map.of("__name__", "derived.good", "team", "blue"), data.getSchema().getLabels());
        assertEquals(5, data.getData().size());
        assertTrue(data.getData().subList(0, 4).stream().allMatch(sample -> sample[1] == null));
        assertEquals("0", data.getData().getLast()[1]);
        assertEquals(3000L, reply.getStats().getLatestObservedAt());
        assertNull(reply.getEmptyStateReason());
        read.setFrames(List.of(data, data));
        assertThrows(TelemetryStorageUnavailableException.class, () ->
                DerivedMetricReader.read(scope, "derived.good", new DerivedMetric("good", null, "a"), repository, name -> name, "1", 1));
    }
}
