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

import io.opentelemetry.proto.metrics.v1.AggregationTemporality;
import io.opentelemetry.proto.metrics.v1.HistogramDataPoint;
import io.opentelemetry.proto.metrics.v1.Metric;
import java.util.List;
import java.util.Objects;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Item;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Metadata;
import org.apache.hertzbeat.observability.ingestion.semantic.DatadogSketchOrigin;

/** Match the admitted instrument to the provider's declared logical-table identity. */
public final class MetricReceiptKeys {
    static final String DATADOG_DISTRIBUTION = "datadog_distribution";

    private MetricReceiptKeys() { }

    static List<String> input(Metric metric, String scopeName) {
        String name = metric.getName();
        String unit = metric.getUnit();
        if (name.isBlank()) {
            return List.of();
        }
        String kind = switch (metric.getDataCase()) {
            case GAUGE -> metric.getGauge().getDataPointsCount() > 0 ? "gauge" : null;
            case SUM -> metric.getSum().getDataPointsCount() == 0 ? null : metric.getSum().getIsMonotonic() ? "counter" : "updowncounter";
            case EXPONENTIAL_HISTOGRAM -> metric.getExponentialHistogram().getDataPointsCount() > 0 ? "exponential_histogram" : null;
            case HISTOGRAM -> metric.getHistogram().getDataPointsCount() > 0 ? "histogram" : null;
            case SUMMARY -> metric.getSummary().getDataPointsCount() > 0 ? "summary" : null;
            default -> null;
        };
        if (kind == null) {
            return List.of();
        }
        if ("histogram".equals(kind) && metric.getHistogram().getDataPointsList().stream().anyMatch(HistogramDataPoint::hasSum)) {
            return List.of(key(name, unit, kind), key(name, unit, "histogram_sum"));
        }
        if (DatadogSketchOrigin.TRANSLATOR.equals(scopeName) && metric.hasExponentialHistogram()
                && metric.getExponentialHistogram().getAggregationTemporality() == AggregationTemporality.AGGREGATION_TEMPORALITY_DELTA
                && metric.getExponentialHistogram().getDataPointsList().stream().anyMatch(DatadogSketchOrigin::recorded)) {
            return List.of(key(name, unit, kind), key(name, unit, DATADOG_DISTRIBUTION));
        }
        return List.of(key(name, unit, kind));
    }

    static List<String> table(Item item) {
        var metadata = item.getMetadata();
        if (item.isOriginalNameAmbiguous() || metadata == null || !"opentelemetry".equals(metadata.source()) || metadata.declaredType() == null) {
            return List.of();
        }
        String table = item.getMetricName();
        String name = Objects.requireNonNullElse(metadata.originalName(), table);
        String unit = Objects.requireNonNullElse(metadata.declaredUnit(), "");
        String type = metadata.declaredType();
        String base = switch (type) {
            case "histogram" -> "exponential_histogram";
            case "updown_counter" -> "updowncounter";
            default -> type;
        };
        String direct = key(name, unit, base);
        boolean sum = "counter".equals(type) && table.endsWith("_sum");
        if (!sum && !("counter".equals(type) && table.endsWith("_count")) && !("histogram".equals(type) && table.endsWith("_bucket"))) {
            return List.of(direct);
        }
        String classic = Objects.requireNonNullElseGet(metadata.originalName(), () -> table.substring(0, table.lastIndexOf('_')));
        return List.of(direct, key(classic, unit, sum ? "histogram_sum" : "histogram"));
    }

    /** Catalog components of classic histograms must never be configured as scalar intake. */
    public static String historicalKey(String table, Metadata metadata) {
        String kind = switch (metadata.declaredType()) {
            case "gauge" -> "gauge";
            case "updown_counter", "updowncounter" -> "updowncounter";
            case "counter" -> table.endsWith("_sum") || table.endsWith("_count") ? null : "counter";
            case null, default -> null;
        };
        return kind == null ? null : key(Objects.requireNonNullElse(metadata.originalName(), table),
                Objects.requireNonNullElse(metadata.declaredUnit(), ""), kind);
    }

    /** Raw OTLP identity before provider suffixes and name normalization. */
    public static String historicalKey(Metric metric) {
        return switch (metric.getDataCase()) {
            case GAUGE -> key(metric.getName(), metric.getUnit(), "gauge");
            case SUM -> key(metric.getName(), metric.getUnit(), metric.getSum().getIsMonotonic() ? "counter" : "updowncounter");
            default -> null;
        };
    }

    /** Stable instrument identity shared by admission receipts and native measurement provenance. */
    public static String key(String name, String unit, String kind) {
        return DigestUtils.sha256Hex(kind + "/" + name.length() + "/" + name + unit);
    }
}
