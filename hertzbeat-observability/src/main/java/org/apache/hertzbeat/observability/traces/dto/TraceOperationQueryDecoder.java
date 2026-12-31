/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.traces.dto;

import org.apache.hertzbeat.common.observability.dto.trace.TraceAnalytics;
import org.apache.hertzbeat.common.observability.dto.trace.TraceOperationSet;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;

import tools.jackson.core.StreamReadConstraints;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Set;

/** Endpoint-local strict decoding. No global Jackson configuration or scalar coercion. */
public final class TraceOperationQueryDecoder {
    public static final int MAX_BODY_BYTES = 65536;
    private static final JsonMapper JSON =
            JsonMapper.builder(
                            JsonFactory.builder()
                                    .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                                    .streamReadConstraints(
                                            StreamReadConstraints.builder()
                                                    .maxNestingDepth(8)
                                                    .maxStringLength(MAX_BODY_BYTES)
                                                    .maxNumberLength(20)
                                                    .build())
                                    .build())
                    .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .build();
    private static final Set<String> SCOPE_KEYS =
            Set.of(
                    "entityId",
                    "entityType",
                    "traceId",
                    "spanId",
                    "errorOnly",
                    "serviceName",
                    "serviceNamespace",
                    "environment",
                    "collectorId",
                    "instance",
                    "endpoint",
                    "resourceFilter",
                    "attributeFilter",
                    "operationName",
                    "minDurationMs",
                    "maxDurationMs",
                    "spanScope",
                    "hideInternal");

    private TraceOperationQueryDecoder() {}

    public static TraceOperationQuery decode(InputStream input) throws IOException {
        return decode(input.readNBytes(MAX_BODY_BYTES + 1));
    }

    public static TraceOperationQuery decode(byte[] bytes) {
        try {
            if (bytes == null || bytes.length == 0 || bytes.length > MAX_BODY_BYTES) {
                throw new ObservabilityQueryRequestException();
            }
            String wire = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();
            JsonNode root = JSON.readTree(wire);
            object(
                    root,
                    Set.of(
                            "contract",
                            "requestId",
                            "shape",
                            "population",
                            "window",
                            "scope",
                            "operationSet",
                            "options"));
            String shape = text(root, "shape", true);
            var window = root.get("window");
            object(window, Set.of("start", "end", "endExclusive"));
            var s = root.get("scope");
            object(s, SCOPE_KEYS);
            var scope =
                    new TraceOperationQuery.Scope(
                            number(s, "entityId", false),
                            text(s, "entityType", false),
                            text(s, "traceId", false),
                            text(s, "spanId", false),
                            bool(s, "errorOnly", false),
                            text(s, "serviceName", false),
                            text(s, "serviceNamespace", false),
                            text(s, "environment", false),
                            text(s, "collectorId", false),
                            text(s, "instance", false),
                            text(s, "endpoint", false),
                            text(s, "resourceFilter", false),
                            text(s, "attributeFilter", false),
                            text(s, "operationName", false),
                            number(s, "minDurationMs", false),
                            number(s, "maxDurationMs", false),
                            text(s, "spanScope", false),
                            bool(s, "hideInternal", false));
            TraceOperationSet set = null;
            if (root.has("operationSet")) {
                var n = root.get("operationSet");
                object(n, Set.of("match", "values"));
                var values = n.get("values");
                if (values == null || !values.isArray()) {
                    throw new ObservabilityQueryRequestException();
                }
                var literals = new ArrayList<String>();
                for (var value : values) {
                    if (!value.isString()) {
                        throw new ObservabilityQueryRequestException();
                    }
                    literals.add(value.stringValue());
                }
                set = new TraceOperationSet(text(n, "match", true), literals);
            }
            var o = root.get("options");
            Set<String> allowed = switch (shape) {
                case "list", "spans" -> Set.of("pageIndex", "pageSize", "sort");
                case "facets" -> Set.of("field", "limit");
                case "groups" -> Set.of("field", "limit", "orderBy");
                case "histogram" -> Set.of("bucketCount");
                default -> throw new ObservabilityQueryRequestException();
            };
            object(o, allowed);
            String sort = text(o, "groups".equals(shape) ? "orderBy" : "sort", false);
            var options =
                    new TraceOperationQuery.Options(
                            text(o, "field", false),
                            integer(o, "limit", 20),
                            integer(o, "bucketCount", 30),
                            integer(o, "pageIndex", 0),
                            integer(o, "pageSize", 20),
                            sort == null
                                    ? ("groups".equals(shape) ? "count-desc" : "newest")
                                    : sort);
            return new TraceOperationQuery(
                    text(root, "contract", true),
                    text(root, "requestId", true),
                    shape,
                    text(root, "population", true),
                    new TraceAnalytics.Window(
                            number(window, "start", true),
                            number(window, "end", true),
                            bool(window, "endExclusive", false)),
                    scope,
                    set,
                    options);
        } catch (RuntimeException | CharacterCodingException invalid) {
            throw new ObservabilityQueryRequestException();
        }
    }

    private static void object(JsonNode value, Set<String> allowed) {
        if (value == null || !value.isObject() || !allowed.containsAll(value.propertyNames())) {
            throw new ObservabilityQueryRequestException();
        }
    }

    private static String text(JsonNode object, String key, boolean required) {
        JsonNode n = object.get(key);
        if (n == null && !required) {
            return null;
        }
        if (n == null || !n.isString()) {
            throw new ObservabilityQueryRequestException();
        }
        String value = n.stringValue();
        TraceOperationSet.validateUnicode(value);
        return value;
    }

    private static Long number(JsonNode object, String key, boolean required) {
        JsonNode n = object.get(key);
        if (n == null && !required) {
            return null;
        }
        if (n == null || !n.isIntegralNumber() || !n.canConvertToLong()) {
            throw new ObservabilityQueryRequestException();
        }
        return n.longValue();
    }

    private static int integer(JsonNode object, String key, int fallback) {
        Long value = number(object, key, false);
        if (value == null) {
            return fallback;
        }
        if (value < Integer.MIN_VALUE || value > Integer.MAX_VALUE) {
            throw new ObservabilityQueryRequestException();
        }
        return value.intValue();
    }

    private static boolean bool(JsonNode object, String key, boolean fallback) {
        JsonNode n = object.get(key);
        if (n == null) {
            return fallback;
        }
        if (!n.isBoolean()) {
            throw new ObservabilityQueryRequestException();
        }
        return n.booleanValue();
    }
}
