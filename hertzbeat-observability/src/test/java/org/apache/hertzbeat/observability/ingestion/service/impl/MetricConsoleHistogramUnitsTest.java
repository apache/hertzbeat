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

package org.apache.hertzbeat.observability.ingestion.service.impl;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricField;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Metadata;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.junit.jupiter.api.Test;

class MetricConsoleHistogramUnitsTest {
    private static final String NATIVE = "checkout_skew_milliseconds";
    private static final String CLASSIC = "checkout_wait_milliseconds";

    @Test
    void nativeDistributionAndItsQuantileRetainTheObservationUnit() {
        var metadata = Map.of(NATIVE, declared("checkout.skew", "histogram", "cumulative"));
        assertThat(unit(NATIVE, "histogram", "sum", "raw", metadata)).isEqualTo("ms");
        assertThat(unit(NATIVE, "number", "histogram_p95", "rate", metadata)).isEqualTo("ms");
        assertThat(unit(NATIVE, "number", "sum", "raw", metadata)).isNull();
        assertThat(unit(NATIVE, "number", "count", "raw", metadata)).isNull();
        assertThat(unit(NATIVE, "number", "histogram_p95", "raw", Map.of(NATIVE, Metadata.unavailable()))).isNull();
    }

    @Test
    void classicBucketAndCountMeasureObservationsWhileSumAndQuantileMeasureSkew() {
        for (String temporality : List.of("cumulative", "delta")) {
            var family = declared("checkout.wait", "histogram", temporality);
            var component = declared("checkout.wait", "counter", temporality);
            var metadata = Map.of(CLASSIC + "_bucket", family, CLASSIC + "_count", component, CLASSIC + "_sum", component);
            assertThat(unit(CLASSIC + "_bucket", "number", "sum", "raw", metadata)).isEqualTo("1");
            assertThat(unit(CLASSIC + "_count", "number", "sum", "raw", metadata)).isEqualTo("1");
            assertThat(unit(CLASSIC + "_sum", "number", "sum", "raw", metadata)).isEqualTo("ms");
            assertThat(unit(CLASSIC + "_bucket", "number", "histogram_p95", "raw", metadata)).isEqualTo("ms");
            assertThat(unit(CLASSIC + "_count", "number", "sum", "rate", metadata))
                    .isEqualTo("cumulative".equals(temporality) ? "1/s" : null);
        }
    }

    @Test
    void similarlyNamedCounterFromAnotherInstrumentRetainsItsOwnUnit() {
        var metadata = Map.of(CLASSIC + "_count", declared("checkout.wait.milliseconds.count", "counter", "cumulative"));
        assertThat(unit(CLASSIC + "_count", "number", "sum", "raw", metadata)).isEqualTo("ms");
        assertThat(unit(CLASSIC + "_count", "number", "histogram_p95", "raw", metadata)).isNull();
        assertThat(unit(CLASSIC + "_count", "number", "sum", "raw",
                Map.of(CLASSIC + "_count", declared(null, "counter", "cumulative")))).isNull();
    }

    @Test
    void rawBucketCountsKeepTheirUnitWhenTemporalityIsUnspecified() {
        String bucket = CLASSIC + "_bucket";
        var metadata = Map.of(bucket, declared("checkout.wait", "histogram", null));
        assertThat(unit(bucket, "number", "sum", "raw", metadata)).isEqualTo("1");
        assertThat(unit(bucket, "number", "sum", "rate", metadata)).isNull();
    }

    @Test
    void summingDeltaBucketsAcrossTimeKeepsTheUnitsOfTheMergedDistribution() {
        var bucket = declared("checkout.wait", "histogram", "delta");
        var component = declared("checkout.wait", "counter", "delta");
        var metadata = Map.of(CLASSIC + "_bucket", bucket, CLASSIC + "_count", component, CLASSIC + "_sum", component);
        assertThat(unit(CLASSIC + "_bucket", "number", "histogram_p95", "rollup_sum_120", metadata)).isEqualTo("ms");
        assertThat(unit(CLASSIC + "_count", "number", "sum", "rollup_sum_120", metadata)).isEqualTo("1");
        assertThat(unit(CLASSIC + "_sum", "number", "sum", "rollup_sum_120", metadata)).isEqualTo("ms");
        assertThat(unit(CLASSIC + "_bucket", "number", "histogram_p95", "nested_count_600_after_sum_120", metadata)).isEqualTo("1");
    }

    @Test
    void nativeIntervalWindowKeepsTheObservationUnitForBothTheHistogramAndItsQuantile() {
        var metadata = Map.of(NATIVE, declared("checkout.skew", "histogram", "delta"));
        assertThat(unit(NATIVE, "histogram", "sum", "rollup_sum_120", metadata)).isEqualTo("ms");
        assertThat(unit(NATIVE, "number", "histogram_p95", "rollup_sum_120", metadata)).isEqualTo("ms");
        assertThat(unit(NATIVE, "histogram", "sum", "rollup_sum_120",
                Map.of(NATIVE, declared("checkout.skew", "histogram", "cumulative")))).isNull();
        assertThat(unit(NATIVE, "number", "sum", "rollup_sum_120",
                Map.of(NATIVE, declared("checkout.skew", "gauge", "delta")))).isNull();
    }

    @Test
    void nestedReducersOfMeasuredPercentilesDescribeTheirScalarResult() {
        for (String name : List.of(NATIVE, CLASSIC + "_bucket")) {
            for (String temporality : List.of("delta", "cumulative")) {
                var metadata = Map.of(name, declared(name, "histogram", temporality));
                for (String reducer : List.of("avg", "min", "max", "sum", "count")) {
                    String control = "nested_" + reducer + "_300_after_sum_60";
                    var measured = schema(name, "number", "histogram_p95", control, metadata);
                    String unit = "count".equals(reducer) ? "1" : "ms";
                    assertThat(measured.getFields().getLast().getUnit()).as("%s, %s, %s", name, temporality, control).isEqualTo(unit);
                    assertThat(measured.getMeta()).containsEntry("percentileRollupUnit", unit);
                }
            }
        }
        assertThat(unit(NATIVE, "number", "histogram_p95", "nested_max_300_after_sum_60", Map.of())).isNull();
    }

    @Test
    void unnamedSumResolvesTheFrameUnitWithoutPooledChoices() {
        var schema = new MetricSchema(List.of(new MetricField("__ts__", "time", null), new MetricField("__value__", "histogram", null)),
                Map.of("__name__", NATIVE), null);
        var input = new DatasourceQueryData("A", 200, null, List.of(new SchemaData(schema, List.<Object[]>of(new Object[]{1000L, Map.of("count", 1)}))));
        var result = MetricConsoleSampleUnits.resolve(WarehouseConstants.GREPTIME_PROMQL, input, null, "sum", "raw",
                names -> Map.of(NATIVE, declared("checkout.skew", "histogram", "delta")), name -> { throw new AssertionError(name); });
        var measured = result.getFrames().getFirst().getSchema();
        assertThat(measured.getFields().getLast().getUnit()).isEqualTo("ms");
        assertThat(measured.getMeta()).isNull();
    }

    private static Metadata declared(String original, String type, String temporality) {
        return new Metadata("available", "opentelemetry", "declared", original, type, "ms", temporality, null, "unknown", null);
    }

    private static String unit(String metric, String type, String aggregation, String temporal, Map<String, Metadata> available) {
        return schema(metric, type, aggregation, temporal, available).getFields().getLast().getUnit();
    }

    private static MetricSchema schema(String metric, String type, String aggregation, String temporal, Map<String, Metadata> available) {
        var schema = new MetricSchema(List.of(new MetricField("__ts__", "time", null), new MetricField("__value__", type, null)),
                Map.of("__name__", metric), null);
        Object value = "histogram".equals(type) ? Map.of("count", "1", "sum", "1", "buckets", List.of(List.of(0, "0", "1", "1"))) : 1;
        var input = new DatasourceQueryData("A", 200, null, List.of(new SchemaData(schema, List.<Object[]>of(new Object[]{1000L, value}))));
        var result = MetricConsoleSampleUnits.resolve(WarehouseConstants.GREPTIME_PROMQL, input, metric, aggregation, temporal, names -> {
            assertThat(names).as("metadata lookups stay inside the visible tenant result").containsExactly(metric);
            var metadata = new HashMap<>(available);
            metadata.keySet().retainAll(names);
            return metadata;
        });
        return result.getFrames().getFirst().getSchema();
    }
}
