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

package org.apache.hertzbeat.observability.logs.catalog;

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.math.BigDecimal;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Applies one authenticated workspace snapshot to an entire OTLP batch before storage and live fan-out. */
@FunctionalInterface
public interface LogFacetAliases {
    List<LogFacetDefinition> aliases(String workspace);

    default ExportLogsServiceRequest apply(String workspace, ExportLogsServiceRequest request) {
        if (workspace == null || request.getResourceLogsCount() == 0) {
            return request;
        }
        List<LogFacetDefinition> rules = aliases(workspace);
        if (rules.isEmpty()) {
            return request;
        }
        var batch = request.toBuilder();
        for (var resource : batch.getResourceLogsBuilderList()) {
            var resourceFields = index(resource.getResource().getAttributesList(), "resource:");
            for (var scope : resource.getScopeLogsBuilderList()) {
                for (var record : scope.getLogRecordsBuilderList()) {
                    project(record, resourceFields, rules);
                }
            }
        }
        return batch.build();
    }

    private static Map<String, AnyValue> index(List<KeyValue> attributes, String prefix) {
        var values = new HashMap<String, AnyValue>();
        attributes.forEach(attribute -> values.put(prefix + attribute.getKey(), attribute.getValue()));
        return values;
    }

    private static void project(LogRecord.Builder record, Map<String, AnyValue> resource, List<LogFacetDefinition> rules) {
        var event = index(record.getAttributesList(), "attribute:");
        var replacements = new LinkedHashMap<String, AnyValue>();
        for (var rule : rules) {
            for (var source : rule.sources()) {
                var value = source.startsWith("resource:") ? resource.get(source) : event.get(source);
                var converted = convert(value, rule.type());
                if (converted != null) {
                    replacements.put(rule.field().substring("attribute:".length()), converted);
                    break;
                }
            }
        }
        if (!replacements.isEmpty()) {
            var retained = record.getAttributesList().stream().filter(kv -> !replacements.containsKey(kv.getKey())).toList();
            record.clearAttributes().addAllAttributes(retained);
            replacements.forEach((key, value) -> record.addAttributes(KeyValue.newBuilder().setKey(key).setValue(value)));
        }
    }

    private static AnyValue convert(AnyValue value, String type) {
        if (value == null) {
            return null;
        }
        String text = switch (value.getValueCase()) {
            case STRING_VALUE -> value.getStringValue();
            case INT_VALUE -> Long.toString(value.getIntValue());
            case DOUBLE_VALUE -> Double.isFinite(value.getDoubleValue()) ? Double.toString(value.getDoubleValue()) : null;
            case BOOL_VALUE -> Boolean.toString(value.getBoolValue());
            default -> null;
        };
        if (text == null) {
            return null;
        }
        try {
            return switch (type) {
                case "string" -> AnyValue.newBuilder().setStringValue(text).build();
                case "boolean" -> "true".equalsIgnoreCase(text) || "false".equalsIgnoreCase(text)
                        ? AnyValue.newBuilder().setBoolValue(Boolean.parseBoolean(text)).build() : null;
                case "integer" -> {
                    // A decimal display spelling can round away low integer bits of a binary64 source.
                    BigDecimal number = value.hasDoubleValue() ? new BigDecimal(value.getDoubleValue()) : new BigDecimal(text);
                    yield AnyValue.newBuilder().setIntValue(number.longValueExact()).build();
                }
                case "double" -> {
                    double numeric = Double.parseDouble(text);
                    yield Double.isFinite(numeric) ? AnyValue.newBuilder().setDoubleValue(numeric).build() : null;
                }
                default -> null;
            };
        } catch (NumberFormatException | ArithmeticException incompatible) {
            return null;
        }
    }
}
