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

package org.apache.hertzbeat.observability.logs.pipeline;

import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.ArrayValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.util.LinkedHashMap;
import java.util.function.BiFunction;
import java.util.function.UnaryOperator;

final class LogArrayProcessor {
    private LogArrayProcessor() { }

    static UnaryOperator<LogRecord> compile(LogPipelineProcessor p) {
        LogArrayAttributes.check(p.source());
        if (p.format() != null || p.expression() != null || p.template() != null || p.replaceMissing()
                || p.fallbackSources() != null && !p.fallbackSources().isEmpty()) {
            throw new IllegalArgumentException("Invalid array processor options");
        }
        if ("array_map".equals(p.type())) {
            return LogArrayMap.compile(p);
        }
        String operation = p.operation();
        boolean select = "select".equals(operation);
        boolean pairs = "key-value".equals(operation);
        boolean append = "append".equals(operation);
        if (operation == null || p.processors() != null || p.overrideTarget() && !pairs || p.preserveSource() && !append
                || select != (p.filter() != null) || pairs != (p.keyToExtract() != null)
                || (select || pairs) != (p.valueToExtract() != null)) {
            throw new IllegalArgumentException("Invalid array operation options");
        }
        if (p.target() != null || !pairs) {
            LogArrayAttributes.check(p.target());
        }
        if (pairs) {
            LogArrayAttributes.check(p.keyToExtract());
        }
        if (pairs || select) {
            LogArrayAttributes.check(p.valueToExtract());
        }
        BiFunction<AnyValue, AnyValue, AnyValue> transform = switch (operation) {
            case "select" -> select(p);
            case "length" -> (root, source) -> LogArrayAttributes.put(root, p.target(),
                    AnyValue.newBuilder().setIntValue(source.getArrayValue().getValuesCount()).build());
            case "append" -> (root, source) -> append(root, source, p);
            case "key-value" -> (root, source) -> pairs(root, source, p);
            default -> throw new IllegalArgumentException("Unknown array operation");
        };
        return record -> {
            var root = LogArrayAttributes.object(record.getAttributesList());
            var source = LogArrayAttributes.get(root, p.source());
            if (source == null || !append && !source.hasArrayValue()) {
                return record;
            }
            return LogArrayAttributes.record(record, root, transform.apply(root, source));
        };
    }

    private static BiFunction<AnyValue, AnyValue, AnyValue> select(LogPipelineProcessor p) {
        var condition = LogArrayElement.filter(p.filter(), true);
        return (root, source) -> {
            for (var item : source.getArrayValue().getValuesList()) {
                if (item.hasKvlistValue() && condition.test(new LogArrayElement(root, item, null))) {
                    var value = LogArrayAttributes.get(item, p.valueToExtract());
                    return value == null ? root : LogArrayAttributes.put(root, p.target(), value);
                }
            }
            return root;
        };
    }

    private static AnyValue append(AnyValue root, AnyValue source, LogPipelineProcessor p) {
        var old = LogArrayAttributes.get(root, p.target());
        if (old != null && !old.hasArrayValue()) {
            return root;
        }
        var values = old == null ? ArrayValue.newBuilder() : old.getArrayValue().toBuilder();
        var value = AnyValue.newBuilder().setArrayValue(values.addValues(source)).build();
        return LogArrayAttributes.move(root, p.source(), p.target(), value, p.preserveSource());
    }

    private static AnyValue pairs(AnyValue root, AnyValue array, LogPipelineProcessor p) {
        var target = p.target() == null ? root : LogArrayAttributes.get(root, p.target());
        if (target != null && !target.hasKvlistValue() && !p.overrideTarget()) {
            return root;
        }
        var indexed = new LinkedHashMap<String, KeyValue>();
        if (target != null) {
            target.getKvlistValue().getValuesList().forEach(entry -> indexed.put(entry.getKey(), entry));
        }
        boolean changed = false;
        for (var item : array.getArrayValue().getValuesList()) {
            var name = LogArrayAttributes.get(item, p.keyToExtract());
            var value = LogArrayAttributes.get(item, p.valueToExtract());
            if (name == null || !name.hasStringValue() || value == null) {
                continue;
            }
            String key = name.getStringValue();
            if (!p.overrideTarget() && indexed.containsKey(key)) {
                continue;
            }
            try {
                LogArrayAttributes.check(key);
                if (p.target() != null) {
                    LogArrayAttributes.check(p.target() + "." + key);
                }
            } catch (IllegalArgumentException invalidKey) {
                continue;
            }
            var entry = KeyValue.newBuilder().setKey(key).setValue(value).build();
            var previous = indexed.put(key, entry);
            changed |= !entry.equals(previous);
        }
        if (!changed) {
            return root;
        }
        var result = LogArrayAttributes.object(java.util.List.copyOf(indexed.values()));
        return p.target() == null ? result : LogArrayAttributes.put(root, p.target(), result);
    }
}
