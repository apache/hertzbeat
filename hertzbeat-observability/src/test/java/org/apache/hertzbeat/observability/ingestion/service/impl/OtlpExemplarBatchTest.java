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

import com.google.protobuf.ByteString;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.metrics.v1.AggregationTemporality;
import io.opentelemetry.proto.metrics.v1.DataPointFlags;
import io.opentelemetry.proto.metrics.v1.Exemplar;
import io.opentelemetry.proto.metrics.v1.ExponentialHistogram;
import io.opentelemetry.proto.metrics.v1.ExponentialHistogramDataPoint;
import io.opentelemetry.proto.metrics.v1.Gauge;
import io.opentelemetry.proto.metrics.v1.Histogram;
import io.opentelemetry.proto.metrics.v1.HistogramDataPoint;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.NumberDataPoint;
import io.opentelemetry.proto.metrics.v1.ResourceMetrics;
import io.opentelemetry.proto.metrics.v1.ScopeMetrics;
import io.opentelemetry.proto.metrics.v1.Sum;
import io.opentelemetry.proto.resource.v1.Resource;
import java.util.List;
import org.junit.jupiter.api.Test;

class OtlpExemplarBatchTest {

    @Test
    void forwardsEveryMetricValueAndRetainsOnlyRecordedObservations() {
        var sample = Exemplar.newBuilder().setTimeUnixNano(201).setAsInt(7);
        var number = NumberDataPoint.newBuilder().setTimeUnixNano(211).setAsInt(42).addExemplars(sample)
                .addAttributes(attribute("hertzbeat_workspace_id", "forged")).addAttributes(attribute("http.route", "/orders"));
        var metric = Metric.newBuilder().setName("checkout").setUnit("ms");
        var classic = HistogramDataPoint.newBuilder().setTimeUnixNano(211).setCount(2).setSum(11)
                .addExplicitBounds(8).addBucketCounts(2).addBucketCounts(0).addExemplars(sample);
        var exp = ExponentialHistogramDataPoint.newBuilder().setTimeUnixNano(211).setCount(1).setSum(7)
                .setPositive(ExponentialHistogramDataPoint.Buckets.newBuilder().setOffset(2).addBucketCounts(1)).addExemplars(sample);
        var resource = Resource.newBuilder().addAttributes(attribute("service.name", "checkout"))
                .addAttributes(attribute("service.namespace", "store")).addAttributes(attribute("host.name", "east"))
                .addAttributes(attribute("other.resource.attribute", "private"));
        var scope = ScopeMetrics.newBuilder()
                .addMetrics(metric.setGauge(Gauge.newBuilder().addDataPoints(number)
                        .addDataPoints(number.clone().setFlags(DataPointFlags.DATA_POINT_FLAGS_NO_RECORDED_VALUE_MASK_VALUE))))
                .addMetrics(metric.setSum(Sum.newBuilder().setIsMonotonic(true).addDataPoints(number)
                        .setAggregationTemporality(AggregationTemporality.AGGREGATION_TEMPORALITY_DELTA)))
                .addMetrics(metric.setHistogram(Histogram.newBuilder().addDataPoints(classic)))
                .addMetrics(metric.setExponentialHistogram(ExponentialHistogram.newBuilder().addDataPoints(exp)));
        var request = ExportMetricsServiceRequest.newBuilder().addResourceMetrics(ResourceMetrics.newBuilder().setResource(resource).addScopeMetrics(scope)).build();
        var batch = OtlpExemplarBatch.separate(request);
        assertThat(batch.points()).extracting(OtlpExemplarBatch.Point::kind).containsExactly("gauge", "counter", "histogram", "exponential_histogram");
        assertThat(batch.points()).allMatch(p -> p.time() == 211 && p.observations().equals(List.of(sample.build())));
        assertThat(batch.points().getFirst().labels()).contains("store/checkout", "host_name", "http_route").doesNotContain("forged", "private");
        assertThat(batch.points().get(1).labels()).contains("otlp_aggregation_temporality", "delta");
        assertThat(batch.points().get(2).bounds()).containsExactly(8.0);
        var forwarded = batch.metrics().getResourceMetrics(0).getScopeMetrics(0);
        assertThat(forwarded.getMetrics(0).getGauge().getDataPoints(1).getExemplarsCount()).isZero();
        assertThat(forwarded.getMetrics(1).getSum().getDataPoints(0)).isEqualTo(number.clearExemplars().build());
        assertThat(forwarded.getMetrics(2).getHistogram().getDataPoints(0)).isEqualTo(classic.clearExemplars().build());
        assertThat(forwarded.getMetrics(3).getExponentialHistogram().getDataPoints(0)).isEqualTo(exp.clearExemplars().build());
        assertThat(OtlpExemplarBatch.separate(batch.metrics()).metrics()).isSameAs(batch.metrics());
    }

    @Test
    void preservesOnlyValidRecordedIds() {
        assertThat(OtlpExemplarBatch.id(ByteString.copyFrom(new byte[16]), 16)).isNull();
        assertThat(OtlpExemplarBatch.id(ByteString.copyFrom(new byte[]{1}), 16)).isNull();
        assertThat(OtlpExemplarBatch.id(ByteString.copyFromUtf8("12345678"), 8)).isEqualTo("3132333435363738");
    }

    private static KeyValue attribute(String key, String text) {
        return KeyValue.newBuilder().setKey(key).setValue(AnyValue.newBuilder().setStringValue(text)).build();
    }
}
