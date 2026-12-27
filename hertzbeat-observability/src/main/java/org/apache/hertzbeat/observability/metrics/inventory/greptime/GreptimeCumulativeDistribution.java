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

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricField;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Metadata;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.metrics.governance.MetricGovernance;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;

/** Reads acknowledged cumulative snapshots at the scoped physical report times, including each stream's predecessor. */
public final class GreptimeCumulativeDistribution {
    /** Durable per-report provenance in the external metric store. */
    public static final String TABLE = "hertzbeat_histogram_reports";
    /** Source reports exceeding this payload budget retain a marker and remain usable for ordinary plotting. */
    public static final int MAX_REPORT_BYTES = 24_576;
    static final int MAX_BUCKETS = 38_400;
    static final int MAX_REPORTS = 4_096;

    private GreptimeCumulativeDistribution() { }

    /** Computes one percentile at the right edge for each group with observed increments. */
    public static DatasourceQueryData read(GreptimeSqlQueryExecutor db, String workspace, String metric, Metadata metadata, List<List<String>> matchers,
                                           String groupBy, long start, long end, int limit, double quantile) {
        if (!metric.matches("[a-zA-Z_:][a-zA-Z0-9_:]*") || !GreptimeMetricLabels.hasWorkspace(matchers)
                || GreptimeMetricLabels.matcherColumns(matchers).contains("le") || start <= 0 || end <= start
                || !MetricGovernance.validDistributionWindowMillis(end - start) || limit < 1 || limit > 32) {
            throw new ObservabilityQueryRequestException();
        }
        try {
            var shape = CumulativeHistogramTable.read(db, metric);
            var groups = Arrays.stream(groupBy.split(",")).map(String::trim).filter(shape.tags()::contains).distinct().toList();
            String family = Objects.requireNonNullElseGet(metadata.originalName(), () -> shape.classic() ? metric.substring(0, metric.length() - 7) : metric);
            String instrument = MetricReceiptKeys.key(family, Objects.requireNonNullElse(metadata.declaredUnit(), ""),
                    shape.classic() ? "histogram" : "exponential_histogram");
            var rows = shape.reports(db, workspace, metric, instrument, matchers, groups, start, end);
            return frames(rows, groups, shape.classic(), metric, metadata.declaredUnit(), start, end, limit, quantile);
        } catch (RuntimeException failure) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    static DatasourceQueryData frames(List<Map<String, Object>> rows, List<String> groups, boolean classic, String metric, String unit,
                                      long start, long end, int limit, double quantile) {
        if (rows.size() > MAX_REPORTS) {
            throw new TelemetryStorageUnavailableException();
        }
        var groupsSeen = new LinkedHashMap<Map<String, String>, CumulativeHistogramPopulation>();
        CumulativeHistogramPopulation.Report previous = null;
        String lastId = null;
        String producer = null;
        long nativeTime = -1;
        long budget = 0;
        long first = Math.multiplyExact(start, 1_000_000L);
        long last = Math.multiplyExact(end, 1_000_000L);
        for (var row : rows) {
            if (!(row.get("payload") instanceof String payload) || !(row.get("id") instanceof String id) || !(row.get("producer") instanceof String owner)
                    || !"cumulative".equals(row.get("form")) || !(row.get("mass") instanceof Number mass) || number(row, "measured") != 1) {
                throw new TelemetryStorageUnavailableException();
            }
            var current = CumulativeHistogramPopulation.Report.decode(payload, classic);
            long tick = number(row, "native_ns");
            if (current.tick() != number(row, "source_ns") || current.start() <= 0 || current.start() > current.tick()
                    || !current.matchesPhysical(row, mass) || number(row, "parts") != (classic ? current.bounds().size() : 1)) {
                throw new TelemetryStorageUnavailableException();
            }
            boolean same = id.equals(lastId);
            if (same && (tick <= nativeTime || !owner.equals(producer))) {
                throw new TelemetryStorageUnavailableException();
            }
            budget += current.buckets();
            if (budget > MAX_BUCKETS) {
                throw new TelemetryStorageUnavailableException();
            }
            if (current.tick() > first && current.tick() <= last) {
                var labels = new HashMap<String, String>();
                for (int i = 0; i < groups.size(); i++) {
                    if (row.get("g" + i) instanceof String value && !value.isEmpty()) {
                        labels.put(groups.get(i), value);
                    }
                }
                var population = groupsSeen.computeIfAbsent(labels, ignored -> new CumulativeHistogramPopulation());
                population.difference(id, same ? previous : null, current);
                if (groupsSeen.size() > limit) {
                    throw new TelemetryStorageUnavailableException();
                }
            }
            previous = current;
            producer = owner;
            lastId = id;
            nativeTime = tick;
        }
        var frames = new ArrayList<SchemaData>();
        var fields = List.of(new MetricField("__ts__", "time", null), new MetricField(metric, "number", unit == null || unit.isBlank() ? null : unit));
        groupsSeen.forEach((labels, population) -> {
            Double value = population.percentile(classic, quantile);
            if (value != null) {
                if (!Double.isFinite(value)) {
                    throw new TelemetryStorageUnavailableException();
                }
                frames.add(new SchemaData(new MetricSchema(fields, labels, null), List.<Object[]>of(new Object[]{end, value})));
            }
        });
        return new DatasourceQueryData("otlp-metrics-console", 200, null, frames);
    }

    private static long number(Map<String, Object> row, String key) {
        if (row.get(key) instanceof Number value) {
            return value.longValue();
        }
        throw new TelemetryStorageUnavailableException();
    }
}
