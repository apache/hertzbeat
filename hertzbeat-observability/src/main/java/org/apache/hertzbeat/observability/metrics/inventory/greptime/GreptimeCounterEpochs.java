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

import java.math.BigInteger;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Metadata;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.metrics.rollup.MetricCounterHistory;
import org.apache.hertzbeat.observability.metrics.rollup.MetricCounterHistory.Instrument;
import org.apache.hertzbeat.observability.metrics.rollup.MetricCounterHistory.Origin;
import org.apache.hertzbeat.observability.metrics.rollup.MetricCounterHistory.Sample;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.springframework.web.client.HttpClientErrorException;

/** Matches producer epochs to the exact scalar samples visible in the authorized native read. */
public final class GreptimeCounterEpochs {
    public static final String TABLE = "hertzbeat_counter_epochs";
    /** Optional source integers for physical measurements with ambiguous binary64 rounding. */
    public static final String INTEGER_TABLE = "hertzbeat_counter_integer_values";

    private GreptimeCounterEpochs() { }

    public static MetricCounterHistory read(GreptimeSqlQueryExecutor db, String workspace, String metric, Metadata metadata,
            List<List<String>> matchers, List<SchemaData> frames, long start, long end) {
        var samples = new HashSet<Sample>();
        var streams = new HashSet<String>();
        for (var frame : frames) {
            String id = frame.getSchema().getMeta().get("metricStreamId");
            for (var row : frame.getData()) {
                if (row[1] instanceof Number number) {
                    streams.add(id);
                    samples.add(new Sample(id, ((Number) row[0]).longValue(), number.doubleValue()));
                }
            }
        }
        if (samples.isEmpty()) {
            return new MetricCounterHistory(Map.of(), Map.of(), false);
        }
        // The predecessor lookup also validates the native series fingerprints.
        var previous = GreptimeMetricRollups.predecessors(db, metric, matchers, start, streams);
        samples.addAll(previous.values());
        String ids = streams.stream().sorted().collect(Collectors.joining("','", "'", "'"));
        var time = new StringBuilder("(stream_id IN (").append(ids).append(") AND ").append(interval(start, end)).append(')');
        for (var sample : previous.values()) {
            time.append(" OR (stream_id='").append(sample.stream()).append("' AND ")
                    .append(interval(sample.millis(), sample.millis())).append(')');
        }
        String unit = Objects.requireNonNullElse(metadata.declaredUnit(), "");
        String scalar = MetricReceiptKeys.key(Objects.requireNonNullElse(metadata.originalName(), metric), unit, "counter");
        String component = histogramKey(metric, metadata.originalName(), unit);
        String instruments = component == null ? "'" + scalar + "'" : "'" + scalar + "','" + component + "'";
        // Bound the response even when conflicting or superseded observations share the same native millisecond.
        int limit = 2 * samples.size() + 32;
        String scope = " WHERE workspace='" + workspace.replace("'", "''") + "' AND instrument IN (" + instruments
                + ") AND (" + time + ") LIMIT " + (limit + 1);
        String fields = "SELECT instrument, stream_id, CAST(sample_time AS BIGINT) AS sample_ns, start_ns, ";
        String sql = fields + "measured FROM " + TABLE + scope;
        var origins = new HashMap<Sample, Origin>();
        String selectedInstrument = null;
        Instrument kind = Instrument.COUNTER;
        Map<Coordinate, BigInteger> integers = null;
        try {
            var rows = db.executeStrict(sql);
            if (rows.size() > limit) {
                throw new TelemetryStorageUnavailableException();
            }
            for (var row : rows) {
                if (!(row.get("stream_id") instanceof String id) || !(row.get("sample_ns") instanceof Number tick)
                        || !(row.get("start_ns") instanceof Number epoch) || !(row.get("measured") instanceof Number measured)) {
                    throw new TelemetryStorageUnavailableException();
                }
                long nanos = tick.longValue();
                var sample = new Sample(id, nanos / 1_000_000, measured.doubleValue());
                if (!samples.contains(sample)) {
                    continue;
                }
                if (!(row.get("instrument") instanceof String instrument) || selectedInstrument != null && !selectedInstrument.equals(instrument)) {
                    throw new TelemetryStorageUnavailableException();
                }
                selectedInstrument = instrument;
                long startNanos = epoch.longValue();
                if (nanos <= 0 || startNanos < 0 || startNanos > nanos) {
                    throw new TelemetryStorageUnavailableException();
                }
                if (instrument.equals(component)) {
                    kind = metric.endsWith("_count") ? Instrument.HISTOGRAM_COUNT : Instrument.HISTOGRAM_SUM;
                }
                BigInteger sourceInteger = null;
                if (kind.needsSourceInteger(sample.value())) {
                    if (integers == null) {
                        integers = readIntegers(db, fields + "source_integer FROM " + INTEGER_TABLE + scope, limit);
                    }
                    sourceInteger = integers.get(new Coordinate(instrument, id, nanos, startNanos));
                    if (sourceInteger != null && !matchesInteger(sourceInteger, sample.value(), kind == Instrument.HISTOGRAM_COUNT)) {
                        throw new TelemetryStorageUnavailableException();
                    }
                }
                var origin = new Origin(startNanos, startNanos == nanos, sourceInteger);
                var existing = origins.putIfAbsent(sample, origin);
                if (existing != null && !existing.equals(origin)) {
                    throw new TelemetryStorageUnavailableException();
                }
            }
        } catch (HttpClientErrorException failure) {
            throw new TelemetryStorageUnavailableException();
        }
        return new MetricCounterHistory(previous, origins, kind);
    }

    private static boolean matchesInteger(BigInteger value, double measured, boolean unsigned) {
        if (value.doubleValue() != measured) {
            return false;
        }
        // A scalar asDouble can equal +2^63. A count comes exclusively from a uint64.
        return unsigned ? value.signum() >= 0 && value.bitLength() <= 64
                : value.bitLength() <= 63 || value.equals(BigInteger.ONE.shiftLeft(63));
    }

    private record Coordinate(String instrument, String stream, long nanos, long start) { }

    private static Map<Coordinate, BigInteger> readIntegers(GreptimeSqlQueryExecutor db, String sql, int limit) {
        List<Map<String, Object>> rows;
        try {
            rows = db.executeStrict(sql);
        } catch (HttpClientErrorException failure) {
            if (isMissingTable(failure, INTEGER_TABLE)) {
                return Map.of();
            }
            throw failure;
        }
        if (rows.size() > limit) {
            throw new TelemetryStorageUnavailableException();
        }
        var values = new HashMap<Coordinate, BigInteger>();
        for (var row : rows) {
            if (!(row.get("instrument") instanceof String instrument) || !(row.get("stream_id") instanceof String id)
                    || !(row.get("sample_ns") instanceof Number time) || !(row.get("start_ns") instanceof Number start)
                    || !(row.get("source_integer") instanceof String text) || !text.matches("-?[0-9]{1,20}")) {
                throw new TelemetryStorageUnavailableException();
            }
            if (values.put(new Coordinate(instrument, id, time.longValue(), start.longValue()), new BigInteger(text)) != null) {
                throw new TelemetryStorageUnavailableException();
            }
        }
        return values;
    }

    /** Identifies the native missing-table response for a specific receipt table. */
    public static boolean isMissingTable(HttpClientErrorException failure, String table) {
        var reason = JsonUtil.fromJsonQuietly(failure.getResponseBodyAsString());
        return failure.getStatusCode().value() == 400 && reason != null && reason.path("code").asInt() == 4001
                && reason.path("error").asText("").endsWith("." + table);
    }

    // Greptime records the original instrument name only if translating its base name changed it.
    private static String histogramKey(String metric, String original, String unit) {
        if (!metric.endsWith("_sum") && !metric.endsWith("_count")) {
            return null;
        }
        int suffix = metric.lastIndexOf('_');
        String family = Objects.requireNonNullElse(original, metric.substring(0, suffix));
        return MetricReceiptKeys.key(family, unit, "histogram" + metric.substring(suffix));
    }

    private static String interval(long start, long end) {
        return "sample_time >= to_timestamp_millis(" + start + ") AND sample_time < to_timestamp_millis(" + (end + 1) + ")";
    }
}
