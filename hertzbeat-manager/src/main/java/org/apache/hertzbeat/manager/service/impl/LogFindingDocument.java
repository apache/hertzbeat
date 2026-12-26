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

import static org.apache.hertzbeat.manager.service.impl.ExploreEvidenceDocument.require;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.apache.hertzbeat.common.observability.dto.log.LogFacets;
import org.apache.hertzbeat.common.observability.dto.log.LogSeverityCategory;
import org.apache.hertzbeat.common.observability.dto.log.LogTransactions;
import org.apache.hertzbeat.observability.logs.query.LogAttributeFilterParser;
import org.apache.hertzbeat.observability.logs.query.LogCalculatedParser;
import org.apache.hertzbeat.observability.logs.query.LogGroupSelectionParser;
import org.apache.hertzbeat.observability.logs.query.LogNumericRangeParser;
import org.apache.hertzbeat.observability.logs.query.LogSearchParser;
import org.apache.hertzbeat.observability.logs.query.LogSortParser;
import org.apache.hertzbeat.observability.logs.query.LogSubqueryParser;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** A fixed Log Explorer query and the optional record displayed when the operator captured it. */
final class LogFindingDocument {
    private static final PersesDashboardDocumentValidator DISPLAY = new PersesDashboardDocumentValidator();
    // Intl also retains these five named aliases outside the JDK time-zone catalog.
    private static final Set<String> TIME_ZONES = Stream.concat(Arrays.stream(TimeZone.getAvailableIDs()),
            Stream.of("Canada/East-Saskatchewan", "GMT+0", "GMT-0", "ROC", "US/Pacific-New"))
            .map(zone -> zone.toLowerCase(Locale.ROOT)).collect(Collectors.toUnmodifiableSet());
    private static final Set<String> CELL = Set.of("kind", "title", "query", "record", "excerpt", "note");
    private static final Set<String> QUERY = Set.of("signal", "timeRange", "start", "end", "timeZone", "source", "query",
            "entityId", "monitorId", "intakeProfileId", "collectorId", "serviceName", "serviceNamespace", "environment",
            "instance", "endpoint", "traceId", "spanId", "resourceFilter", "attributeFilter", "hideInternal", "hideNoise",
            "logView", "logAnalysis", "logAggregation", "logTransactions", "logCalculated", "logCalculatedV2", "logSubquery",
            "logGroupSelection", "logNumericRange", "sort", "logSort", "searchSyntax", "severityText", "severityCategory");
    private static final Set<String> RECORD = Set.of("logRecordUid", "timeUnixNano", "observedTimeUnixNano", "severityNumber",
            "severityText", "body", "attributes", "droppedAttributesCount", "traceId", "spanId", "traceFlags", "resource",
            "resourceSchemaUrl", "instrumentationScope", "scopeSchemaUrl");

    private LogFindingDocument() {
    }

    static JsonNode readSnapshot(JsonNode cell) {
        var snapshot = cell.path("snapshot");
        require(cell.propertyNames().equals(Set.of("kind", "snapshot")) && snapshot.isString()
                && snapshot.stringValue().getBytes(StandardCharsets.UTF_8).length <= 65533);
        return ExploreEvidenceDocument.readStoredJson(snapshot.stringValue());
    }

    static String encode(JsonNode cell) {
        validate(cell);
        String json = cell.toString();
        require(json.getBytes(StandardCharsets.UTF_8).length <= 65533);
        return json;
    }

    static void validate(JsonNode cell) {
        require(cell != null && cell.isObject() && CELL.containsAll(cell.propertyNames())
                && "log".equals(cell.path("kind").asString("")) && readableText(cell.path("title"), 120));
        query(cell.path("query"));
        if (cell.has("record")) {
            record(cell.get("record"));
        }
        if (cell.has("excerpt")) {
            require(cell.has("record") && cell.get("excerpt").isString() && !cell.get("excerpt").asString().isEmpty());
        }
        require(!cell.has("note") || cell.get("note").isString() && cell.get("note").asString().length() <= 8000);
    }

    private static void query(JsonNode query) {
        require(query.isObject() && QUERY.containsAll(query.propertyNames()) && "logs".equals(query.path("signal").asString(""))
                && ExploreEvidenceDocument.RANGES.contains(query.path("timeRange").asString("")));
        long start = ExploreEvidenceDocument.timestamp(query.path("start"));
        long end = ExploreEvidenceDocument.timestamp(query.path("end"));
        require(start < end && end - start <= 86400000L);
        for (String name : query.propertyNames()) {
            switch (name) {
                case "start", "end" -> { /* Checked together above. */ }
                case "hideInternal", "hideNoise" -> require(query.get(name).isBoolean());
                case "source" -> require(Set.of("self", "external").contains(query.get(name).asString("")));
                case "sort" -> require(Set.of("newest", "oldest").contains(query.get(name).asString("")));
                case "searchSyntax" -> require(Set.of("structured-v1", "structured-v2").contains(query.get(name).asString("")));
                case "logAggregation" -> require(Set.of("fields", "patterns", "transactions", "calculated")
                        .contains(query.get(name).asString("")));
                default -> require(readableText(query.get(name), 65533));
            }
        }
        require(!"self".equals(query.path("source").asString("")) || !query.path("hideInternal").asBoolean(false));
        if (query.has("monitorId")) {
            require(query.has("entityId") && query.has("serviceName"));
        } else if (!query.has("entityId") && (query.has("collectorId") || query.has("intakeProfileId"))) {
            require(query.has("serviceName") && query.has("serviceNamespace") && query.has("environment"));
        }
        try {
            String zone = query.path("timeZone").asString("");
            require(TIME_ZONES.contains(zone.toLowerCase(Locale.ROOT)) || zone.matches("[+\u2212-](?:[01][0-9]|2[0-3])(?::?[0-5][0-9])?"));
            if (query.has("entityId")) { require(Long.parseLong(query.get("entityId").stringValue()) > 0); }
            LogSeverityCategory.parse(query.path("severityCategory").asString(null));
            LogAttributeFilterParser.parse(query.path("resourceFilter").asString(null));
            LogAttributeFilterParser.parse(query.path("attributeFilter").asString(null));
            LogGroupSelectionParser.parse(query.path("logGroupSelection").asString(null));
            LogNumericRangeParser.parse(query.path("logNumericRange").asString(null));
            if (query.has("logView")) {
                String raw = query.get("logView").stringValue();
                require(StandardCharsets.UTF_8.newEncoder().canEncode(raw) && ExploreEvidenceDocument.componentLength(raw) <= 6000);
                DISPLAY.findingView(object(raw));
            }
            queryModes(query, start, end);
        } catch (IllegalArgumentException | JacksonException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid finding query", invalid);
        }
    }

    private static boolean readableText(JsonNode value, int max) {
        return value.isString() && value.stringValue().length() <= max
                && !PersesDashboardDocumentValidator.trimMetricText(value.stringValue()).isEmpty();
    }

    private static void queryModes(JsonNode query, long start, long end) {
        String aggregation = query.path("logAggregation").asString("fields");
        String syntax = query.path("searchSyntax").asString(null);
        String search = query.path("query").asString(null);
        boolean calculated = query.has("logCalculatedV2");
        boolean subquery = query.has("logSubquery");
        require(calculated == "structured-v2".equals(syntax));
        require(!"transactions".equals(aggregation) || query.has("logTransactions"));
        require(!"calculated".equals(aggregation) || query.has("logCalculated"));
        if (calculated || subquery) {
            require("fields".equals(aggregation) && !query.has("logCalculated"));
        }
        if (subquery) {
            require(LogSearchParser.SYNTAX.equals(syntax) && !query.has("logTransactions"));
            String raw = query.get("logSubquery").stringValue();
            require(raw.getBytes(StandardCharsets.UTF_8).length <= 32768);
            var descriptor = object(raw);
            if (descriptor.path("version").asInt(0) == 1) { require(descriptor.at("/rank/measure").isObject()); }
            LogSubqueryParser.descriptor(descriptor);
        }
        if (query.has("logTransactions")) { transactions(query.get("logTransactions").stringValue()); }
        if (query.has("logCalculated")) { legacyCalculated(query.get("logCalculated").stringValue()); }
        var sort = fieldSort(query, calculated);
        ObjectNode calculatedRequest = null;
        if (calculated) {
            String raw = query.get("logCalculatedV2").stringValue();
            require(raw.length() <= 16384);
            calculatedRequest = DISPLAY.calculatedPageRequest(raw, search, sort, query.path("sort").asString(null), start, end);
            LogCalculatedParser.query(calculatedRequest.toString());
        } else {
            LogSearchParser.validateQuery(syntax, search);
        }
        if (query.has("logAnalysis")) { analysis(query.get("logAnalysis").stringValue(), subquery, calculatedRequest); }
    }

    private static void analysis(String raw, boolean subquery, ObjectNode calculatedRequest) {
        require(raw.length() <= 20000);
        var state = object(raw);
        if (subquery || calculatedRequest != null) {
            require(!state.has("comparison") && !state.has("querySet") && !state.has("additionalMeasures") && !state.has("transform"));
        }
        if (state.has("querySet")) {
            require("timeseries".equals(state.path("representation").asString(""))
                    && state.at("/querySet/nextSourceOrdinal").asInt(0) <= 26);
        }
        PersesLogAnalysisValidator.analysis(state, calculatedRequest);
    }

    private static ObjectNode fieldSort(JsonNode query, boolean calculated) {
        if (!query.has("logSort")) { return null; }
        String raw = query.get("logSort").stringValue();
        require(raw.length() <= 1024 && "newest".equals(query.path("sort").asString("newest")));
        var sort = object(raw);
        if (calculated && sort.path("field").asString("").startsWith("calculated:")) {
            require(sort.propertyNames().equals(Set.of("version", "field", "direction", "type"))
                    && sort.path("version").isNumber() && sort.get("version").decimalValue().compareTo(java.math.BigDecimal.ONE) == 0
                    && Set.of("text", "number").contains(sort.path("type").asString("")));
        } else {
            LogSortParser.parse(raw);
        }
        return sort;
    }

    private static void transactions(String raw) {
        require(raw.length() <= 8192);
        var state = object(raw);
        require(Set.of("version", "field", "limit", "order", "startQuery", "endQuery").containsAll(state.propertyNames()));
        new LogTransactions.Request(integer(state.path("version")), LogFacets.Field.parse(state.path("field").asString(null)),
                integer(state.path("limit")), state.path("order").asString(null), condition(state.get("startQuery")), condition(state.get("endQuery")));
    }

    private static LogTransactions.Condition condition(JsonNode value) {
        if (value == null) { return null; }
        require(readableText(value, 512));
        return new LogTransactions.Condition(value.stringValue(), LogSearchParser.parse(value.stringValue()));
    }

    private static void legacyCalculated(String raw) {
        require(raw.length() <= 2048);
        var state = object(raw);
        require(integer(state.path("version")) == 1 && state.path("name").isString()
                && state.get("name").stringValue().matches("[A-Za-z][A-Za-z0-9_]{0,63}"));
        if ("formula".equals(state.path("kind").asString(""))) {
            require(state.propertyNames().equals(Set.of("version", "kind", "name", "left", "operator", "right"))
                    && Set.of("+", "-", "*", "/").contains(state.path("operator").asString("")));
            attributeField(state.get("left"));
            attributeField(state.get("right"));
        } else {
            require("extract".equals(state.path("kind").asString(""))
                    && state.propertyNames().equals(Set.of("version", "kind", "name", "source", "before", "after")));
            if (!"body".equals(state.get("source").asString(""))) { attributeField(state.get("source")); }
            JsonNode before = state.get("before");
            JsonNode after = state.get("after");
            require(before.isString() && after.isString() && before.stringValue().length() <= 128 && after.stringValue().length() <= 128
                    && !(before.stringValue().isEmpty() && after.stringValue().isEmpty()));
        }
    }

    private static void attributeField(JsonNode value) {
        require(value.isString() && !"builtin".equals(LogFacets.Field.parse(value.stringValue()).source()));
    }

    private static ObjectNode object(String raw) {
        var value = ExploreEvidenceDocument.JSON.readTree(raw);
        require(value instanceof ObjectNode);
        return (ObjectNode) value;
    }

    private static int integer(JsonNode value) {
        require(value.isIntegralNumber() && value.canConvertToInt());
        return value.intValue();
    }

    private static void record(JsonNode record) {
        require(record.isObject() && record.propertyNames().containsAll(RECORD)
                && record.size() == RECORD.size() + (record.has("eventName") ? 1 : 0)
                && record.path("logRecordUid").asString("").matches("[A-Za-z0-9][A-Za-z0-9._:-]{0,127}")
                && finiteNumbers(record));
        for (String key : record.propertyNames()) {
            JsonNode value = record.get(key);
            if (value.isNull()) {
                continue;
            }
            switch (key) {
                case "timeUnixNano", "observedTimeUnixNano" -> require(nanos(value));
                case "severityNumber", "traceFlags", "droppedAttributesCount" -> require(nonnegativeInteger(value));
                case "attributes", "resource" -> require(value.isObject());
                case "body" -> { /* The OTLP body accepts any JSON value. */ }
                case "instrumentationScope" -> instrumentation(value);
                default -> require(value.isString());
            }
        }
    }

    private static boolean finiteNumbers(JsonNode value) {
        if (value.isNumber()) { return Double.isFinite(value.doubleValue()); }
        for (JsonNode child : value) {
            if (!finiteNumbers(child)) { return false; }
        }
        return true;
    }

    private static void instrumentation(JsonNode scope) {
        require(scope.isObject() && scope.propertyNames().equals(Set.of("name", "version", "attributes", "droppedAttributesCount")));
        for (String key : Set.of("name", "version")) {
            require(scope.get(key).isNull() || scope.get(key).isString());
        }
        require(scope.get("attributes").isNull() || scope.get("attributes").isObject());
        require(scope.get("droppedAttributesCount").isNull() || nonnegativeInteger(scope.get("droppedAttributesCount")));
    }

    private static boolean nonnegativeInteger(JsonNode value) {
        return value.isIntegralNumber() && value.canConvertToLong() && value.longValue() >= 0 && value.longValue() <= 9007199254740991L;
    }

    private static boolean nanos(JsonNode value) {
        String stamp = value.asString("");
        return value.isString() && stamp.matches("[1-9][0-9]{0,18}")
                && (stamp.length() < 19 || stamp.compareTo(Long.toString(Long.MAX_VALUE)) <= 0);
    }
}
