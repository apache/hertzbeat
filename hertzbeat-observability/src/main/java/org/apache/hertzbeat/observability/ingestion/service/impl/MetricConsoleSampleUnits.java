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

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricField;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Metadata;
import org.springframework.util.CollectionUtils;
import org.springframework.util.StringUtils;

/** Describes numeric samples returned by the single-metric OTLP console query. */
final class MetricConsoleSampleUnits {

    private static final Set<String> UNIT_PRESERVING_AGGREGATIONS = Set.of("sum", "avg", "min", "max");

    private MetricConsoleSampleUnits() {
    }

    static DatasourceQueryData resolve(String datasource, DatasourceQueryData results, String name,
                                       String aggregation, String temporal,
                                       Function<List<String>, Map<String, Metadata>> lookup) {
        if (!"Greptime-promql".equals(datasource) || !StringUtils.hasText(name)
                || !UNIT_PRESERVING_AGGREGATIONS.contains(aggregation)
                || results == null || !Integer.valueOf(200).equals(results.getStatus())
                || CollectionUtils.isEmpty(results.getFrames())
                || results.getFrames().stream().noneMatch(frame -> eligible(frame, name))) {
            return results;
        }
        // Only look up the selected metric after the scoped query returned samples.
        Metadata metric = lookup.apply(List.of(name)).get(name);
        if (metric == null || !"available".equals(metric.state()) || !"opentelemetry".equals(metric.source())
                || !"declared".equals(metric.quality())) {
            return results;
        }
        String operation = StringUtils.hasText(temporal) ? temporal.trim().toLowerCase(Locale.ROOT) : "raw";
        var sample = describe(name, metric, operation);
        if (sample == null || (sample.unit() == null && sample.meaning() == null)) {
            return results;
        }
        var frames = results.getFrames().stream().map(frame -> eligible(frame, name)
                ? withDescription(frame, name, sample) : frame).toList();
        return new DatasourceQueryData(results.getRefId(), results.getStatus(), results.getMsg(), frames);
    }

    private static boolean eligible(SchemaData frame, String name) {
        if (frame == null || CollectionUtils.isEmpty(frame.getData()) || frame.getSchema() == null
                || CollectionUtils.isEmpty(frame.getSchema().getFields())) {
            return false;
        }
        var labels = frame.getSchema().getLabels();
        String label = labels == null ? null : labels.get("__name__");
        // PromQL can remove the name when evaluating a temporal function.
        return (!StringUtils.hasText(label) || name.equals(label))
                && frame.getSchema().getFields().stream().anyMatch(MetricConsoleSampleUnits::numericValue);
    }

    private static boolean numericValue(MetricField field) {
        return field != null && "__value__".equals(field.getName()) && "number".equals(field.getType());
    }

    private static SchemaData withDescription(SchemaData frame, String name, Sample sample) {
        var schema = frame.getSchema();
        var fields = sample.unit() == null ? schema.getFields() : schema.getFields().stream()
                .map(field -> numericValue(field) && !StringUtils.hasText(field.getUnit())
                        ? new MetricField(field.getName(), field.getType(), sample.unit()) : field)
                .toList();
        var meta = schema.getMeta();
        if (sample.meaning() != null) {
            meta = meta == null ? new LinkedHashMap<>() : new LinkedHashMap<>(meta);
            meta.put("sampleSemantics", sample.meaning());
            meta.put("sampleMetric", name);
        }
        return new SchemaData(new MetricSchema(fields, schema.getLabels(), meta), frame.getData());
    }

    private static Sample describe(String name, Metadata metric, String operation) {
        String unit = StringUtils.hasText(metric.declaredUnit()) ? metric.declaredUnit() : null;
        boolean cumulative = "cumulative".equals(metric.temporality());
        if ("gauge".equals(metric.declaredType()) && !StringUtils.hasText(metric.temporality())
                && (operation.startsWith("rollup_") || operation.startsWith("nested_"))) {
            return new Sample(operation.contains("_count_") ? "1" : unit, null);
        }
        if ("gauge".equals(metric.declaredType()) || ("updown_counter".equals(metric.declaredType()) && cumulative)) {
            return switch (operation) {
                case "raw" -> new Sample(unit, null);
                case "delta" -> new Sample(unit, "delta");
                default -> null;
            };
        }
        boolean bucket = "histogram".equals(metric.declaredType()) && name.endsWith("_bucket");
        if (!bucket && !"counter".equals(metric.declaredType())) {
            return null;
        }
        // A histogram's count and buckets measure observations. Its sum retains the instrument unit.
        boolean component = bucket || distributionComponent(name, metric);
        if (bucket || (component && name.endsWith("_count"))) {
            unit = "1";
        } else if (name.endsWith("_count") && !name.equals(instrumentName(metric))) {
            unit = null;
        }
        if (component && "raw".equals(operation)) {
            return new Sample(unit, cumulative ? "cumulative" : null);
        }
        if (!cumulative) {
            return null;
        }
        return switch (operation) {
            case "raw" -> new Sample(unit, "cumulative");
            case "increase" -> new Sample(unit, "increase");
            case "rate" -> new Sample(unit == null ? null : unit + "/s", "rate");
            default -> null;
        };
    }

    private static boolean distributionComponent(String name, Metadata metric) {
        if (!name.endsWith("_count") && !name.endsWith("_sum")) {
            return false;
        }
        String instrument = instrumentName(metric);
        if (!StringUtils.hasText(instrument)) {
            return false;
        }
        String family = name.substring(0, name.lastIndexOf('_'));
        return family.equals(instrument) || (StringUtils.hasText(metric.declaredUnit()) && family.startsWith(instrument + "_"));
    }

    private static String instrumentName(Metadata metric) {
        return metric.originalName() == null ? null : metric.originalName().replace('.', '_').replace('-', '_');
    }

    private record Sample(String unit, String meaning) {
    }
}
