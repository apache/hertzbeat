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

package org.apache.hertzbeat.manager.service.impl;

import java.nio.charset.StandardCharsets;
import java.time.DateTimeException;
import java.time.ZoneId;
import java.util.Set;
import org.apache.hertzbeat.observability.metrics.governance.MetricGovernance;
import org.apache.hertzbeat.observability.metrics.rollup.MetricRollupPlan;
import org.apache.hertzbeat.common.observability.query.MetricCalendarZone;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectReader;
import tools.jackson.databind.cfg.JsonNodeFeature;
import tools.jackson.databind.json.JsonMapper;

/** Shared read and validation rules for saved Explore evidence. */
final class ExploreEvidenceDocument {
    static final JsonMapper JSON = JsonMapper.builder().enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();
    private static final ObjectReader STORED_JSON = JSON.reader().with(JsonNodeFeature.USE_BIG_DECIMAL_FOR_FLOATS)
            .without(JsonNodeFeature.STRIP_TRAILING_BIGDECIMAL_ZEROES);
    private static final Set<String> QUERY_FIELDS = Set.of("signal", "timeRange", "start", "end", "timeZone", "query",
            "source", "serviceName", "serviceNamespace", "environment", "entityId", "monitorId", "intakeProfileId",
            "collectorId", "instance", "endpoint", "operationName", "metricPlan", "metricView", "metricFilter",
            "groupBy", "aggregation", "temporalAggregation", "step");
    static final Set<String> RANGES = Set.of("last-15m", "last-30m", "last-1h", "last-6h", "last-24h");

    private ExploreEvidenceDocument() {
    }

    static JsonNode readStoredJson(String raw) {
        try {
            return STORED_JSON.readTree(raw);
        } catch (JacksonException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid stored document", invalid);
        }
    }

    static void validateMetricQuery(JsonNode query, PersesDashboardDocumentValidator metrics) {
        require(query.isObject() && QUERY_FIELDS.containsAll(query.propertyNames())
                && "metrics".equals(query.path("signal").asString("")) && RANGES.contains(query.path("timeRange").asString(""))
                && (query.has("metricPlan") || text(query.path("query"), 256)));
        for (String name : query.propertyNames()) {
            if (!Set.of("start", "end").contains(name)) {
                require(text(query.get(name), "metricPlan".equals(name) ? 6000 : 2048));
            }
        }
        require(!query.has("source") || Set.of("self", "external").contains(query.get("source").asString()));
        require(!query.has("aggregation") || MetricGovernance.AGGREGATIONS
                .contains(query.get("aggregation").asString()));
        require(!query.has("temporalAggregation") || Set.of("raw", "rate", "increase", "delta")
                .contains(query.get("temporalAggregation").asString()));
        if (query.has("step")) {
            String step = query.get("step").asString();
            require(step.matches("[1-9][0-9]{0,4}") && Integer.parseInt(step) <= 86400);
        }
        if (query.has("monitorId")) {
            require(query.has("entityId") && query.has("serviceName"));
        } else if (!query.has("entityId") && (query.has("collectorId") || query.has("intakeProfileId"))) {
            require(query.has("serviceName") && query.has("serviceNamespace") && query.has("environment"));
        }
        long maximumWindow;
        try {
            String zone = query.path("timeZone").asString("");
            if (zone.contains("/")) {
                MetricCalendarZone.resolve(zone);
            } else {
                ZoneId.of(zone, ZoneId.SHORT_IDS);
            }
            if (query.has("metricView")) {
                metrics.metricView(JSON.readTree(query.get("metricView").asString()));
            }
            maximumWindow = maximumWindowMillis(query, metrics);
        } catch (IllegalArgumentException | DateTimeException | JacksonException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid incident metric query", invalid);
        }
        long start = timestamp(query.path("start"));
        long end = timestamp(query.path("end"));
        require(start < end && end - start <= maximumWindow);
    }

    private static long maximumWindowMillis(JsonNode query, PersesDashboardDocumentValidator metrics) {
        if (!query.has("metricPlan")) {
            return MetricRollupPlan.DEFAULT_RANGE_MS;
        }
        String encoded = query.get("metricPlan").asString();
        require(componentLength(encoded) <= 6000);
        JsonNode plan = JSON.readTree(encoded);
        metrics.metricPlan(plan);
        return plan.path("queries").valueStream().mapToLong(ExploreEvidenceDocument::sourceWindowMillis)
                .min().orElse(MetricRollupPlan.DEFAULT_RANGE_MS);
    }

    private static long sourceWindowMillis(JsonNode row) {
        if (!row.has("rollupPlan")) { return MetricRollupPlan.DEFAULT_RANGE_MS; }
        return automaticWeight(row) ? MetricRollupPlan.DEFAULT_RANGE_MS
                : MetricRollupPlan.parse(MetricRollupPlan.PREFIX + row.get("rollupPlan")).maximumWindowMillis();
    }

    /** Match the automatic gauge control emitted by Metrics Explore for a validated metric plan row. */
    static boolean automaticWeight(JsonNode row) {
        String aggregate = PersesDashboardDocumentValidator.trimMetricText(row.path("aggregation").asString(""));
        if (!row.path("autoWeight").asBoolean(false) || "combined".equals(row.path("semantic_mode").asString(""))
                || !aggregate.isEmpty() && !"sum".equalsIgnoreCase(aggregate)) {
            return false;
        }
        if (row.has("rollupPlan")) {
            var plan = row.get("rollupPlan");
            return "fixed".equals(plan.path("mode").asString("")) && "avg".equals(plan.path("aggregation").asString(""))
                    && plan.path("layers").isEmpty();
        }
        if (row.has("rollup")) {
            return !row.has("nestedRollup") && "avg".equals(row.path("rollup").path("aggregation").asString(""));
        }
        return "raw".equals(row.path("temporalAggregation").asString("raw"));
    }

    // The Metrics Explore reader bounds plans by their encodeURIComponent length.
    static int componentLength(String value) {
        int length = 0;
        for (byte octet : value.getBytes(StandardCharsets.UTF_8)) {
            int ch = Byte.toUnsignedInt(octet);
            boolean unescaped = ch >= 'a' && ch <= 'z' || ch >= 'A' && ch <= 'Z' || ch >= '0' && ch <= '9'
                    || "-_.!~*'()".indexOf(ch) >= 0;
            length += unescaped ? 1 : 3;
        }
        return length;
    }

    static long timestamp(JsonNode value) {
        require(value.isIntegralNumber() && value.canConvertToLong() && value.longValue() > 0
                && value.longValue() <= 8640000000000000L);
        return value.longValue();
    }

    private static boolean text(JsonNode value, int max) {
        return value.isString() && !value.asString().isBlank() && value.asString().length() <= max;
    }

    static void require(boolean valid) {
        if (!valid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid Explore evidence");
        }
    }
}
