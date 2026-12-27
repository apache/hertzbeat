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

package org.apache.hertzbeat.observability.ingestion.service.impl;

import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.common.v1.KeyValueList;
import io.opentelemetry.proto.metrics.v1.AggregationTemporality;
import io.opentelemetry.proto.metrics.v1.DataPointFlags;
import io.opentelemetry.proto.metrics.v1.ResourceMetrics;
import io.opentelemetry.proto.metrics.v1.ScopeMetrics;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeCumulativeDistribution;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.MetricReceiptKeys;

/** Captures exact bucket counts and producer epochs lost in the native plotting representation. */
final class CumulativeHistogramReceipts {
    static final String TABLE = GreptimeCumulativeDistribution.TABLE;
    static final String COLUMNS = "sample_time,workspace,instrument,stream_id,producer,report_id,payload";
    static final String DDL = "sample_time TIMESTAMP(9) TIME INDEX, workspace STRING, instrument STRING, stream_id STRING,"
            + " producer STRING, report_id STRING, payload STRING, PRIMARY KEY(workspace,instrument,stream_id,producer,report_id)";

    private CumulativeHistogramReceipts() { }

    static void capture(String workspace, ExportMetricsServiceRequest request, Consumer<String> rows) {
        for (var resource : request.getResourceMetricsList()) {
            for (var scope : resource.getScopeMetricsList()) {
                captureScope(workspace, resource, scope, rows);
            }
        }
    }

    private static void captureScope(String workspace, ResourceMetrics resource, ScopeMetrics scope, Consumer<String> rows) {
        Map<String, String> labels = null;
        String owner = null;
        for (var metric : scope.getMetricsList()) {
            boolean classic = metric.getHistogram().getAggregationTemporality() == AggregationTemporality.AGGREGATION_TEMPORALITY_CUMULATIVE;
            if (!classic && metric.getExponentialHistogram().getAggregationTemporality() != AggregationTemporality.AGGREGATION_TEMPORALITY_CUMULATIVE) {
                continue;
            }
            if (labels == null) {
                labels = OtlpExemplarBatch.resourceLabels(resource.getResource().getAttributesList());
                owner = producer(resource, scope);
            }
            String instrument = MetricReceiptKeys.key(metric.getName(), metric.getUnit().strip(), classic ? "histogram" : "exponential_histogram");
            if (classic) {
                for (var p : metric.getHistogram().getDataPointsList()) {
                    if (recorded(p.getFlags())) {
                        var point = p.toBuilder().clearAttributes().clearExemplars().clearSum().clearMin().clearMax().build();
                        add(rows, workspace, instrument, owner, labels, p.getAttributesList(), p.getTimeUnixNano(), point);
                    }
                }
            } else {
                for (var p : metric.getExponentialHistogram().getDataPointsList()) {
                    if (recorded(p.getFlags())) {
                        var point = p.toBuilder().clearAttributes().clearExemplars().clearSum().clearMin().clearMax().build();
                        add(rows, workspace, instrument, owner, labels, p.getAttributesList(), p.getTimeUnixNano(), point);
                    }
                }
            }
        }
    }

    private static boolean recorded(int flags) {
        return (flags & DataPointFlags.DATA_POINT_FLAGS_NO_RECORDED_VALUE_MASK_VALUE) == 0;
    }

    private static String producer(ResourceMetrics resource, ScopeMetrics scope) {
        var instrumentation = scope.getScope();
        return digest(resource.getSchemaUrl()) + attributes(resource.getResource().getAttributesList()) + digest(scope.getSchemaUrl())
                + digest(instrumentation.getName()) + digest(instrumentation.getVersion()) + attributes(instrumentation.getAttributesList());
    }

    private static String digest(String value) {
        return DigestUtils.sha256Hex(value.getBytes(StandardCharsets.UTF_8));
    }

    private static String attributes(List<KeyValue> labels) {
        return DigestUtils.sha256Hex(KeyValueList.newBuilder().addAllValues(labels.stream().sorted(Comparator.comparing(KeyValue::getKey)).toList())
                .build().toByteArray());
    }

    private static void add(Consumer<String> rows, String workspace, String instrument, String owner, Map<String, String> labels,
                            List<KeyValue> attributes, long tick, com.google.protobuf.MessageLite point) {
        String stream = GreptimeCounterEpochWriter.streamId(workspace, labels, attributes);
        if (tick <= 0) {
            return;
        }
        String producer = digest(owner + attributes(attributes));
        // Oversized reports remain usable for ordinary plots. A marker prevents a partial pooled percentile.
        String payload = point.getSerializedSize() <= GreptimeCumulativeDistribution.MAX_REPORT_BYTES
                ? Base64.getEncoder().encodeToString(point.toByteArray()) : "";
        rows.accept("(to_timestamp_nanos(" + tick + "),'" + workspace.replace("'", "''") + "','" + instrument + "','" + stream + "','"
                + producer + "','" + digest(payload) + "','" + payload + "')");
    }
}
