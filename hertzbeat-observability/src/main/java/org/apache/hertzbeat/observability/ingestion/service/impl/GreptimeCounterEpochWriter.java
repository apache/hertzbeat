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

import static org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeCounterEpochs.INTEGER_TABLE;
import static org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeCounterEpochs.TABLE;
import static org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeCounterEpochs.isMissingTable;

import io.grpc.Status;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.metrics.v1.AggregationTemporality;
import io.opentelemetry.proto.metrics.v1.DataPointFlags;
import io.opentelemetry.proto.metrics.v1.Metric;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.StringJoiner;
import java.util.TreeMap;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpMetricSemanticLabels;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.MetricReceiptKeys;
import org.apache.hertzbeat.observability.metrics.rollup.MetricCounterHistory;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;

/** Records the producer's start and measurement for acknowledged cumulative counters and classic histogram count/sum series. */
@Component
final class GreptimeCounterEpochWriter {
    private static final int MAX_ROWS = 100;
    private static final int MAX_CHARS = 262_144;
    private final ObjectProvider<GreptimeSqlQueryExecutor> executors;

    GreptimeCounterEpochWriter(ObjectProvider<GreptimeSqlQueryExecutor> executors) {
        this.executors = executors;
    }

    void store(String workspace, ExportMetricsServiceRequest request) {
        var epochs = new Batch(TABLE, "measured", "DOUBLE");
        var integers = new Batch(INTEGER_TABLE, "source_integer", "STRING");
        for (var resource : request.getResourceMetricsList()) {
            Map<String, String> promoted = null;
            for (var scope : resource.getScopeMetricsList()) {
                for (var metric : scope.getMetricsList()) {
                    boolean counter = metric.getSum().getIsMonotonic() && cumulative(metric.getSum().getAggregationTemporality());
                    if (!counter && !cumulative(metric.getHistogram().getAggregationTemporality())) {
                        continue;
                    }
                    if (promoted == null) {
                        promoted = OtlpExemplarBatch.resourceLabels(resource.getResource().getAttributesList());
                    }
                    if (counter) {
                        addCounter(epochs, integers, workspace, promoted, metric);
                    } else {
                        addHistogram(epochs, integers, workspace, promoted, metric);
                    }
                }
            }
        }
        integers.flush();
        epochs.flush();
    }

    void storeHistogramReports(String workspace, ExportMetricsServiceRequest request) {
        var batch = new Batch(CumulativeHistogramReceipts.TABLE, CumulativeHistogramReceipts.DDL, CumulativeHistogramReceipts.COLUMNS, 32);
        CumulativeHistogramReceipts.capture(workspace, request, batch::add);
        batch.flush();
    }

    private static boolean cumulative(AggregationTemporality temporality) {
        return temporality == AggregationTemporality.AGGREGATION_TEMPORALITY_CUMULATIVE;
    }

    private static boolean recorded(int flags) {
        return (flags & DataPointFlags.DATA_POINT_FLAGS_NO_RECORDED_VALUE_MASK_VALUE) == 0;
    }

    private static void addCounter(Batch epochs, Batch integers, String workspace, Map<String, String> promoted, Metric metric) {
        String instrument = MetricReceiptKeys.key(metric.getName(), metric.getUnit().strip(), "counter");
        for (var point : metric.getSum().getDataPointsList()) {
            if (recorded(point.getFlags()) && (point.hasAsInt() || (point.hasAsDouble() && Double.isFinite(point.getAsDouble())))) {
                double value = point.hasAsInt() ? point.getAsInt() : point.getAsDouble();
                String stream = streamId(workspace, promoted, point.getAttributesList());
                String key = rowKey(workspace, instrument, stream, point.getTimeUnixNano(), point.getStartTimeUnixNano());
                if (MetricCounterHistory.needsIntegerPrecision(value, false)) {
                    String exact = point.hasAsInt() ? Long.toString(point.getAsInt()) : new BigDecimal(value).toBigIntegerExact().toString();
                    integers.add(key + "'" + exact + "')");
                }
                epochs.add(binary64Row(key, value));
            }
        }
    }

    private static void addHistogram(Batch epochs, Batch integers, String workspace, Map<String, String> promoted, Metric metric) {
        String unit = metric.getUnit().strip();
        String count = MetricReceiptKeys.key(metric.getName(), unit, "histogram_count");
        String sum = MetricReceiptKeys.key(metric.getName(), unit, "histogram_sum");
        for (var point : metric.getHistogram().getDataPointsList()) {
            if (recorded(point.getFlags())) {
                String stream = streamId(workspace, promoted, point.getAttributesList());
                long rawCount = point.getCount();
                double measured = rawCount >= 0 ? rawCount : Double.parseDouble(Long.toUnsignedString(rawCount));
                String key = rowKey(workspace, count, stream, point.getTimeUnixNano(), point.getStartTimeUnixNano());
                if (MetricCounterHistory.needsIntegerPrecision(measured, true)) {
                    integers.add(key + "'" + Long.toUnsignedString(rawCount) + "')");
                }
                epochs.add(binary64Row(key, measured));
                if (point.hasSum() && Double.isFinite(point.getSum())) {
                    epochs.add(binary64Row(rowKey(workspace, sum, stream, point.getTimeUnixNano(), point.getStartTimeUnixNano()), point.getSum()));
                }
            }
        }
    }

    private static String rowKey(String workspace, String instrument, String stream, long time, long start) {
        if (time < 0 || start < 0) {
            throw Status.OUT_OF_RANGE.withDescription("Counter origin nanoseconds exceed the native signed 64-bit range.").asRuntimeException();
        }
        return "(to_timestamp_nanos(" + time + "),'" + workspace.replace("'", "''") + "','"
                + instrument + "','" + stream + "'," + start + ",";
    }

    private static String binary64Row(String key, double value) {
        return key + "CAST('" + Double.toString(value) + "' AS DOUBLE))";
    }

    static String streamId(String workspace, Map<String, String> promoted, List<KeyValue> attributes) {
        if (workspace == null || workspace.isBlank()) {
            throw Status.UNAUTHENTICATED.withDescription("Counter origins require an authenticated workspace.").asRuntimeException();
        }
        var labels = new TreeMap<>(promoted);
        attributes.forEach(kv -> OtlpExemplarBatch.addNativeLabel(labels, kv));
        labels.put(OtlpMetricSemanticLabels.HERTZBEAT_WORKSPACE_ID, workspace);
        var identity = new StringJoiner(";");
        labels.forEach((key, value) -> identity.add(hex(key) + "=" + hex(value)));
        return DigestUtils.sha256Hex(identity.toString());
    }

    private static String hex(String value) {
        return HexFormat.of().formatHex(value.getBytes(StandardCharsets.UTF_8));
    }

    private final class Batch {
        private final String table;
        private final String ddl;
        private final int rowLimit;
        private final String prefix;
        private final StringBuilder sql;
        private int count;

        Batch(String table, String field, String fieldType) {
            this(table, "sample_time TIMESTAMP(9) TIME INDEX, workspace STRING, instrument STRING,"
                    + " stream_id STRING, start_ns BIGINT, " + field + " " + fieldType + ", PRIMARY KEY(workspace,instrument,stream_id,start_ns)",
                    "sample_time,workspace,instrument,stream_id,start_ns," + field, MAX_ROWS);
        }

        Batch(String table, String definition, String columns, int rowLimit) {
            this.table = table;
            this.rowLimit = rowLimit;
            this.ddl = "CREATE TABLE IF NOT EXISTS " + table + " (" + definition + ")";
            this.prefix = "INSERT INTO " + table + " (" + columns + ") VALUES ";
            this.sql = new StringBuilder(prefix);
        }

        void add(String row) {
            if (prefix.length() + row.length() > MAX_CHARS) {
                throw Status.RESOURCE_EXHAUSTED.withDescription("Counter origin exceeds the write limit.").asRuntimeException();
            }
            if (count == rowLimit || sql.length() + row.length() + 1 > MAX_CHARS) {
                flush();
            }
            if (count != 0) {
                sql.append(',');
            }
            sql.append(row);
            count++;
        }

        void flush() {
            if (count == 0) {
                return;
            }
            try {
                // Native OTLP forwarding always uses the configured external database.
                long written = TelemetrySourceContext.call(null, () -> insert(executors.getObject(), sql.toString(), table, ddl));
                if (written != count) {
                    throw new IllegalStateException("Incomplete counter origin acknowledgement");
                }
            } catch (Exception error) {
                throw Status.UNAVAILABLE.withDescription("Counter origin storage is unavailable.").withCause(error).asRuntimeException();
            }
            count = 0;
            sql.setLength(prefix.length());
        }
    }

    private static long insert(GreptimeSqlQueryExecutor executor, String statement, String table, String ddl) {
        try {
            return executor.executeMutationStrict(statement);
        } catch (HttpClientErrorException error) {
            if (!isMissingTable(error, table)) {
                throw error;
            }
            executor.executeMutationStrict(ddl);
            return executor.executeMutationStrict(statement);
        }
    }
}
