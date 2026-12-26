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

package org.apache.hertzbeat.observability.metrics.rollup;

import java.time.Duration;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Explicit time buckets and successive aggregations for a single scalar metric. */
public record MetricRollupPlan(String mode, String aggregation, int intervalSeconds,
                               MetricCalendarWindow calendar, List<Layer> layers) {
    public static final String PREFIX = "rollup_v2:";
    public static final String OBSERVATIONS = "rollup_samples:";
    public static final long DEFAULT_RANGE_MS = Duration.ofDays(1).toMillis();
    public static final int MAX_BUCKETS = 1200;
    public static final long CALENDAR_RANGE_MS = Duration.ofDays(366).toMillis();
    private static final Pattern BASIC = Pattern.compile("avg|sum|min|max|count");
    private static final Pattern PERCENTILE = Pattern.compile("p(?:100|(?:0|[1-9][0-9]?)(?:\\.[0-9]{1,2})?)");
    private static final JsonMapper JSON = JsonMapper.builder().enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();

    /** A time layer changes the bucket width. A space layer reduces the preceding label set. */
    public record Layer(String kind, String aggregation, int intervalSeconds, List<String> groupBy) {
    }

    /** Parses native read controls. Observation frames retain physical streams for metric formulas. */
    public static MetricRollupPlan forRead(String control) {
        if (control == null) { return null; }
        if (control.startsWith(OBSERVATIONS)) {
            String rollup = control.substring(OBSERVATIONS.length());
            return "raw".equals(rollup) ? new MetricRollupPlan("raw", "avg", 0, null, List.of()) : parse(rollup);
        }
        return control.startsWith(PREFIX) ? parse(control) : null;
    }

    /** Parses the control on both dashboard save and public console execution. */
    public static MetricRollupPlan parse(String control) {
        if (control == null || !control.startsWith(PREFIX) || control.length() > 2048) {
            throw invalid();
        }
        try {
            JsonNode node = JSON.readTree(control.substring(PREFIX.length()));
            String mode = field(node, "mode");
            String agg = field(node, "aggregation");
            if (!BASIC.matcher(agg).matches()) { throw invalid(); }
            MetricCalendarWindow calendar = null;
            int seconds = 0;
            if ("calendar".equals(mode)) {
                fields(node, "mode", "aggregation", "unit", "alignment", "timeZone", "layers");
                calendar = new MetricCalendarWindow(field(node, "unit"), field(node, "alignment"), field(node, "timeZone"));
            } else {
                if (!Set.of("fixed", "moving").contains(mode)) { throw invalid(); }
                fields(node, "mode", "aggregation", "intervalSeconds", "layers");
                seconds = seconds(node);
            }
            JsonNode rawLayers = node.get("layers");
            if (rawLayers != null && (!rawLayers.isArray() || rawLayers.size() > 3)) { throw invalid(); }
            List<Layer> layers = rawLayers == null ? List.of() : rawLayers.valueStream().map(MetricRollupPlan::layer).toList();
            int previous = seconds;
            for (Layer layer : layers) {
                if ("time".equals(layer.kind())) {
                    if (!"fixed".equals(mode) || layer.intervalSeconds() <= previous) { throw invalid(); }
                    previous = layer.intervalSeconds();
                }
            }
            return new MetricRollupPlan(mode, agg, seconds, calendar, layers);
        } catch (RuntimeException malformed) {
            throw invalid();
        }
    }

    private static Layer layer(JsonNode node) {
        String kind = field(node, "kind");
        String agg = field(node, "aggregation");
        if (!BASIC.matcher(agg).matches() && !"stddev".equals(agg) && !PERCENTILE.matcher(agg).matches()) { throw invalid(); }
        if ("time".equals(kind)) {
            fields(node, "kind", "aggregation", "intervalSeconds");
            return new Layer(kind, agg, seconds(node), List.of());
        }
        if (!"space".equals(kind)) { throw invalid(); }
        fields(node, "kind", "aggregation", "groupBy");
        String labels = field(node, "groupBy");
        if (!labels.matches("[A-Za-z_][A-Za-z0-9_]*(?:\\s*,\\s*[A-Za-z_][A-Za-z0-9_]*){0,7}")) { throw invalid(); }
        List<String> keys = Arrays.stream(labels.split(",")).map(String::trim).toList();
        if (new HashSet<>(keys).size() != keys.size()) { throw invalid(); }
        return new Layer(kind, agg, 0, keys);
    }

    /** Checks the spatial lineage and the authored step without silently coarsening a window. */
    public void validate(String spaceAggregation, String groupBy, String requestedStep) {
        if (spaceAggregation != null && !spaceAggregation.isBlank()
                && !BASIC.matcher(spaceAggregation.trim().toLowerCase(java.util.Locale.ROOT)).matches()) { throw invalid(); }
        List<String> groups = groupBy == null || groupBy.isBlank() ? List.of()
                : Arrays.stream(groupBy.split(",", -1)).map(String::trim).toList();
        if (groups.contains("") || new HashSet<>(groups).size() != groups.size()) { throw invalid(); }
        for (Layer layer : layers) {
            if ("space".equals(layer.kind())) {
                if (!groups.containsAll(layer.groupBy()) || layer.groupBy().size() >= groups.size()) { throw invalid(); }
                groups = layer.groupBy();
            }
        }
        if (requestedStep != null && !requestedStep.isBlank()) {
            String text = requestedStep.trim();
            if (!text.matches("[1-9][0-9]{0,4}")) { throw invalid(); }
            int step = Integer.parseInt(text);
            if ("raw".equals(mode)) {
                if (step > 86400) { throw invalid(); }
                return;
            }
            if ("calendar".equals(mode) || ("moving".equals(mode)
                    ? step > 86400 || Math.ceilDiv(intervalSeconds, step) > 1200
                    : step != outputSeconds())) { throw invalid(); }
        } else if ("moving".equals(mode)) {
            throw invalid();
        }
    }

    /** A multi-day fixed query bounds the number of base buckets before any nested reduction. */
    public long maximumWindowMillis() {
        if (calendar != null) { return CALENDAR_RANGE_MS; }
        if (!"fixed".equals(mode)) { return DEFAULT_RANGE_MS; }
        return Math.max(DEFAULT_RANGE_MS, Math.min(CALENDAR_RANGE_MS, (MAX_BUCKETS - 1L) * intervalSeconds * 1000));
    }

    /** Width of the final fixed layer. */
    public int outputSeconds() {
        return layers.stream().filter(layer -> "time".equals(layer.kind())).mapToInt(Layer::intervalSeconds)
                .max().orElse(intervalSeconds);
    }

    private static int seconds(JsonNode node) {
        JsonNode value = node.path("intervalSeconds");
        if (!value.isIntegralNumber() || !value.canConvertToInt() || value.intValue() < 1 || value.intValue() > 86400) { throw invalid(); }
        return value.intValue();
    }

    private static String field(JsonNode node, String key) {
        if (node == null || !node.path(key).isString()) { throw invalid(); }
        return node.path(key).stringValue();
    }

    private static void fields(JsonNode node, String... keys) {
        if (!node.isObject() || !Set.of(keys).containsAll(node.propertyNames())) { throw invalid(); }
    }

    private static ObservabilityQueryRequestException invalid() {
        return new ObservabilityQueryRequestException();
    }
}
