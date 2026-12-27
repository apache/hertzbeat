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

package org.apache.hertzbeat.observability.metrics.inventory.greptime;

import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.metrics.v1.AggregationTemporality;
import io.opentelemetry.proto.metrics.v1.ExponentialHistogram;
import io.opentelemetry.proto.metrics.v1.ExponentialHistogramDataPoint;
import io.opentelemetry.proto.metrics.v1.Gauge;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.NumberDataPoint;
import java.time.Duration;
import java.util.List;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Item;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Metadata;
import org.apache.hertzbeat.observability.ingestion.semantic.DatadogSketchOrigin;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class GreptimeMetricActivityTest {
    @Test
    void successfulEmptyReadsCountButFailedOrUnexecutedReadsDoNot() {
        var response = new OtlpMetricsConsoleDto();
        assertFalse(GreptimeMetricActivity.executed(response));
        var frame = new DatasourceQueryData();
        frame.setStatus(200);
        response.setResults(frame);
        response.setDatasource("Prometheus");
        assertFalse(GreptimeMetricActivity.executed(response));
        response.setDatasource("Greptime-promql");
        response.setEmptyStateReason("current_time_range_no_data");
        assertTrue(GreptimeMetricActivity.executed(response));
        response.setEmptyStateReason("load_failed");
        assertFalse(GreptimeMetricActivity.executed(response));
        response.setEmptyStateReason(null);
        response.setDatasource("greptime-sql");
        assertTrue(GreptimeMetricActivity.executed(response));
        frame.setStatus(500);
        assertFalse(GreptimeMetricActivity.executed(response));
    }

    @Test
    void activityUsesServerTimeAndOnlyArchivedLookbacks() {
        long now = Duration.ofDays(120).toMillis();
        assertNull(GreptimeMetricActivity.cutoff("all", now));
        for (int days : new int[]{30, 60, 90}) {
            long cutoff = GreptimeMetricActivity.cutoff(Integer.toString(days), now);
            assertEquals(now - Duration.ofDays(days).toMillis(), cutoff);
            String predicate = GreptimeMetricActivity.unqueried("a'b", cutoff);
            assertTrue(predicate.contains("workspace='a''b'"));
            assertTrue(predicate.contains("observed_at >= to_timestamp_millis(" + cutoff + ")"));
        }
        assertThrows(IllegalArgumentException.class, () -> GreptimeMetricActivity.cutoff("7", now));
    }

    @Test
    void declarationResolvesInstrumentAndDoesNotConflateUnits() {
        var metric = Metric.newBuilder().setName("activity.latency").setUnit("ms")
                .setGauge(Gauge.newBuilder().addDataPoints(NumberDataPoint.newBuilder().setAsInt(4)));
        var declared = new Metadata("available", "opentelemetry", "declared", "activity.latency", "gauge",
                "ms", null, null, "unknown", null);
        var key = MetricReceiptKeys.table(new Item("activity_latency_milliseconds", null, declared));
        assertEquals(key, MetricReceiptKeys.input(metric.build(), ""));
        assertNotEquals(key, MetricReceiptKeys.input(metric.setUnit("s").build(), ""));
        assertTrue(MetricReceiptKeys.input(metric.clearGauge().build(), "").isEmpty());
        assertTrue(MetricReceiptKeys.table(new Item("legacy", null)).isEmpty());
    }

    @Test
    void confirmsOnlyRecordedDeltaSketchesFromTheReceiver() {
        var point = ExponentialHistogramDataPoint.newBuilder().setCount(3)
                .addAttributes(KeyValue.newBuilder().setKey("hertzbeat_metric_submission")
                        .setValue(AnyValue.newBuilder().setStringValue(DatadogSketchOrigin.ADMITTED)));
        var histogram = ExponentialHistogram.newBuilder().setAggregationTemporality(AggregationTemporality.AGGREGATION_TEMPORALITY_DELTA)
                .addDataPoints(point);
        var metric = Metric.newBuilder().setName("wire.sizes").setUnit("byte").setExponentialHistogram(histogram);
        var ordinary = MetricReceiptKeys.key("wire.sizes", "byte", "exponential_histogram");
        var sketch = MetricReceiptKeys.key("wire.sizes", "byte", "datadog_distribution");
        assertEquals(List.of(ordinary, sketch), MetricReceiptKeys.input(metric.build(), DatadogSketchOrigin.TRANSLATOR));
        assertEquals(List.of(ordinary), MetricReceiptKeys.input(metric.build(), "direct"));
        histogram.setAggregationTemporality(AggregationTemporality.AGGREGATION_TEMPORALITY_CUMULATIVE);
        assertEquals(List.of(ordinary), MetricReceiptKeys.input(metric.setExponentialHistogram(histogram).build(), DatadogSketchOrigin.TRANSLATOR));
        histogram.setAggregationTemporality(AggregationTemporality.AGGREGATION_TEMPORALITY_DELTA);
        histogram.setDataPoints(0, point.setFlags(1));
        assertEquals(List.of(ordinary), MetricReceiptKeys.input(metric.setExponentialHistogram(histogram).build(), DatadogSketchOrigin.TRANSLATOR));
        histogram.setDataPoints(0, point.clearFlags().clearAttributes());
        assertEquals(List.of(ordinary), MetricReceiptKeys.input(metric.setExponentialHistogram(histogram).build(), DatadogSketchOrigin.TRANSLATOR));
    }
}
