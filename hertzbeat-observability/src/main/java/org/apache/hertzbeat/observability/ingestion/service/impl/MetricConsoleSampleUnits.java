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

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricField;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Metadata;
import org.apache.hertzbeat.observability.metrics.governance.MetricGovernance;
import org.apache.hertzbeat.observability.metrics.interpolation.MetricInterpolationReader;
import org.apache.hertzbeat.observability.metrics.rollup.MetricRollupPlan;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.springframework.util.StringUtils;

/** Units and temporal meaning of samples produced by the scoped console query builder. */
final class MetricConsoleSampleUnits {
    private static final Set<String> UNIT_PRESERVING_AGGREGATIONS = Set.of("sum", "avg", "min", "max");
    private static final Set<String> SIMPLE_TEMPORAL_OPERATIONS = Set.of("raw", "rate", "increase", "delta");
    private static final String ROLLUP_STAGE = "(?:avg|sum|min|max|count)_[1-9][0-9]{0,4}";
    private static final Pattern LEGACY_ROLLUP = Pattern.compile("(?:rollup_|nested_" + ROLLUP_STAGE + "_after_)" + ROLLUP_STAGE);

    private MetricConsoleSampleUnits() {
    }

    static DatasourceQueryData resolve(String datasource, DatasourceQueryData results, String metricName,
                                       String aggregation, String temporal, Function<List<String>, Map<String, Metadata>> metadataForVisibleNames) {
        return resolve(datasource, results, metricName, aggregation, temporal, metadataForVisibleNames, ignored -> "");
    }

    static DatasourceQueryData resolve(String datasource, DatasourceQueryData results, String metricName,
                                       String aggregation, String temporal, Function<List<String>, Map<String, Metadata>> metadataForVisibleNames,
                                       Function<String, String> allowedWindowPercentiles) {
        String operation = StringUtils.hasText(temporal) ? temporal.trim().toLowerCase(Locale.ROOT) : "raw";
        boolean percentile = aggregation != null && MetricGovernance.QUANTILES.containsKey(aggregation);
        if (!WarehouseConstants.GREPTIME_PROMQL.equals(datasource)
                || (!percentile && !UNIT_PRESERVING_AGGREGATIONS.contains(aggregation))
                || (!SIMPLE_TEMPORAL_OPERATIONS.contains(operation) && !LEGACY_ROLLUP.matcher(operation).matches())) {
            return results;
        }
        var names = results.getFrames().stream().map(frame -> visibleMetric(frame, metricName))
                .filter(Objects::nonNull).distinct().toList();
        if (names.isEmpty()) {
            return results;
        }
        var metadata = metadataForVisibleNames.apply(names);
        if (metadata.isEmpty()) {
            return results;
        }
        String choices = StringUtils.hasText(metricName) && "raw".equals(operation) && (percentile || "sum".equals(aggregation))
                && (deltaHistogram(metadata.get(metricName)) || cumulativeHistogram(metadata.get(metricName)))
                ? allowedWindowPercentiles.apply(metricName) : "";
        var frames = results.getFrames().stream()
                .map(frame -> describe(frame, metricName, metadata, operation, percentile, choices)).toList();
        return new DatasourceQueryData(results.getRefId(), results.getStatus(), results.getMsg(), frames);
    }

    static DatasourceQueryData nativeScalar(DatasourceQueryData read, String name, MetricRollupPlan plan, String space,
                                            boolean observations, Function<List<String>, Map<String, Metadata>> metadata) {
        if (read.getFrames().isEmpty()) { return read; }
        boolean count = "count".equals(plan.aggregation()) || !observations && ("count".equals(space)
                || plan.layers().stream().anyMatch(layer -> "count".equals(layer.aggregation())));
        var description = count ? new SampleDescription("1", null)
                : describe(name, metadata.apply(List.of(name)).get(name), "raw", false, false);
        if (description == null || description.unit() == null) { return read; }
        var frames = read.getFrames().stream().map(frame -> {
            var schema = frame.getSchema();
            var fields = schema.getFields().stream().map(field -> "number".equals(field.getType()) && name.equals(field.getName())
                    ? new MetricField(field.getName(), field.getType(), description.unit()) : field).toList();
            return new SchemaData(new MetricSchema(fields, schema.getLabels(), schema.getMeta()), frame.getData());
        }).toList();
        return new DatasourceQueryData(read.getRefId(), read.getStatus(), read.getMsg(), frames);
    }

    static boolean deltaHistogram(Metadata metric) {
        return declared(metric) && "histogram".equals(metric.declaredType()) && "delta".equals(metric.temporality());
    }

    static boolean cumulativeHistogram(Metadata metric) {
        return declared(metric) && "histogram".equals(metric.declaredType()) && "cumulative".equals(metric.temporality());
    }

    private static String visibleMetric(SchemaData frame, String metricName) {
        if (frame == null || frame.getData() == null || frame.getData().isEmpty() || frame.getSchema() == null
                || frame.getSchema().getFields() == null) {
            return null;
        }
        var labels = frame.getSchema().getLabels();
        String name = labels == null ? null : labels.get("__name__");
        if (StringUtils.hasText(metricName) && StringUtils.hasText(name) && !metricName.equals(name)) {
            return null;
        }
        boolean measured = frame.getSchema().getFields().stream().anyMatch(field -> field != null
                && "__value__".equals(field.getName()) && ("number".equals(field.getType()) || "histogram".equals(field.getType())));
        if (!measured) {
            return null;
        }
        // PromQL temporal functions can remove the name of the one selected input metric.
        return StringUtils.hasText(name) ? name : metricName;
    }

    private static SchemaData describe(SchemaData frame, String metricName, Map<String, Metadata> metadata,
                                       String operation, boolean percentile, String choices) {
        String name = visibleMetric(frame, metricName);
        if (name == null) {
            return frame;
        }
        var schema = frame.getSchema();
        SampleDescription description = describe(name, metadata.get(name), operation, percentile, isNativeHistogram(frame));
        if (description == null) {
            return frame;
        }
        var fields = description.unit() == null ? schema.getFields()
                : schema.getFields().stream().map(field -> withUnit(field, description.unit())).toList();
        Map<String, String> meta = schema.getMeta();
        if (description.unitMetadata() != null && !fields.equals(schema.getFields())) {
            meta = meta == null ? new LinkedHashMap<>() : new LinkedHashMap<>(meta);
            meta.put(description.unitMetadata(), description.unit());
        }
        if (description.semantics() != null) {
            meta = meta == null ? new LinkedHashMap<>() : new LinkedHashMap<>(meta);
            meta.put("sampleSemantics", description.semantics());
            meta.put("sampleMetric", name);
        }
        if (!choices.isEmpty() && name.equals(metricName) && (percentile || isNativeHistogram(frame) || name.endsWith("_bucket"))) {
            meta = meta == null ? new LinkedHashMap<>() : new LinkedHashMap<>(meta);
            meta.put("distributionMetric", name);
            meta.put("windowPercentiles", choices);
            String unit = metadata.get(name).declaredUnit();
            if (StringUtils.hasText(unit)) {
                meta.put("distributionUnit", unit);
            }
        }
        return new SchemaData(new MetricSchema(fields, schema.getLabels(), meta), frame.getData());
    }

    private static boolean isNativeHistogram(SchemaData frame) {
        return frame != null && frame.getSchema() != null && frame.getSchema().getFields() != null
                && frame.getSchema().getFields().stream().anyMatch(field -> field != null
                && "__value__".equals(field.getName()) && "histogram".equals(field.getType()));
    }

    private static MetricField withUnit(MetricField field, String unit) {
        return field != null && ("number".equals(field.getType()) || "histogram".equals(field.getType()))
                && "__value__".equals(field.getName()) && !StringUtils.hasText(field.getUnit())
                ? new MetricField(field.getName(), field.getType(), unit) : field;
    }

    static MetricInterpolationReader.Measurement interpolationMeasurement(String name, Metadata metric) {
        var raw = describe(name, metric, "raw", false, false);
        return new MetricInterpolationReader.Measurement(declared(metric) ? metric.declaredType() : null, raw == null ? null : raw.unit());
    }

    static String typeModifierUnit(String name, Metadata metric) {
        if (!declared(metric)) {
            return null;
        }
        // A classic histogram count measures observations even if its family declares a different unit.
        String unit = metric.declaredUnit();
        return "counter".equals(metric.declaredType()) && name.endsWith("_count")
                && isDistributionComponent(name, originalInstrument(metric), unit) ? "1" : unit;
    }

    static boolean declared(Metadata metric) {
        return metric != null && "available".equals(metric.state()) && "opentelemetry".equals(metric.source()) && "declared".equals(metric.quality());
    }

    private static SampleDescription describe(String name, Metadata metric, String operation, boolean percentile, boolean nativeHistogram) {
        if (!declared(metric)) {
            return null;
        }
        String unit = StringUtils.hasText(metric.declaredUnit()) ? metric.declaredUnit() : null;
        boolean intervalSum = operation.startsWith("rollup_sum_");
        if (operation.startsWith("rollup_") || operation.startsWith("nested_")) {
            if (percentile && !nativeHistogram && "histogram".equals(metric.declaredType())) {
                // The outer stage reduces scalar percentile readings, so only its count changes their unit.
                String measuredUnit = operation.startsWith("nested_count_") ? "1" : unit;
                String addedUnit = intervalSum && "delta".equals(metric.temporality()) ? null : OtlpMetricsConsoleDto.PERCENTILE_ROLLUP_UNIT;
                return new SampleDescription(measuredUnit, null, addedUnit);
            }
            if ("gauge".equals(metric.declaredType()) && !nativeHistogram && !percentile && !StringUtils.hasText(metric.temporality())) {
                return new SampleDescription(operation.contains("_count_") ? "1" : unit, null, OtlpMetricsConsoleDto.GAUGE_ROLLUP_UNIT);
            }
            if (!intervalSum || !"delta".equals(metric.temporality())) {
                return null;
            }
        }
        if (percentile || nativeHistogram) {
            return "histogram".equals(metric.declaredType()) ? new SampleDescription(unit, null) : null;
        }
        boolean classicBucket = "histogram".equals(metric.declaredType()) && name.endsWith("_bucket");
        boolean projectedCounter = "counter".equals(metric.declaredType()) && (name.endsWith("_count") || name.endsWith("_sum"));
        String instrument = originalInstrument(metric);
        if (classicBucket || (projectedCounter && isDistributionComponent(name, instrument, unit))) {
            unit = name.endsWith("_sum") ? unit : "1";
            if (intervalSum) {
                return new SampleDescription(unit, null);
            }
            if ("raw".equals(operation)) {
                return new SampleDescription(unit, "cumulative".equals(metric.temporality()) ? "cumulative" : null);
            }
        } else if (projectedCounter && name.endsWith("_count") && !name.equals(instrument)) {
            // The table alone cannot distinguish a count of observations from a scalar instrument named *_count.
            unit = null;
        }
        if ("gauge".equals(metric.declaredType())
                || ("updown_counter".equals(metric.declaredType()) && "cumulative".equals(metric.temporality()))) {
            return switch (operation) {
                case "raw" -> new SampleDescription(unit, null);
                case "delta" -> new SampleDescription(unit, "delta");
                default -> null;
            };
        }
        if ((classicBucket || "counter".equals(metric.declaredType())) && "cumulative".equals(metric.temporality())) {
            return switch (operation) {
                case "raw" -> new SampleDescription(unit, "cumulative");
                case "increase" -> new SampleDescription(unit, "increase");
                case "rate" -> new SampleDescription(unit == null ? null : unit + "/s", "rate");
                default -> null;
            };
        }
        return null;
    }

    private static String originalInstrument(Metadata metric) {
        return metric.originalName() == null ? null : metric.originalName().replace('.', '_').replace('-', '_');
    }

    private static boolean isDistributionComponent(String table, String instrument, String unit) {
        if (!StringUtils.hasText(instrument)) {
            return false;
        }
        // Greptime emits scalar OTLP counters as the instrument name or with _total. Distribution components
        // append _count or _sum to the translated instrument name, which may include a translated unit.
        String family = table.substring(0, table.lastIndexOf('_'));
        return family.equals(instrument) || (unit != null && family.startsWith(instrument + "_"));
    }

    private record SampleDescription(String unit, String semantics, String unitMetadata) {
        private SampleDescription(String unit, String semantics) {
            this(unit, semantics, null);
        }
    }
}
