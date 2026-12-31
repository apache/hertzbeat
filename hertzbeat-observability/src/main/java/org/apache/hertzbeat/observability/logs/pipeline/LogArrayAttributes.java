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
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.common.v1.KeyValueList;
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.util.List;
import java.util.Locale;

/** Path access honors literal dotted OTLP keys before descending into structured attributes. */
final class LogArrayAttributes {
    static final AnyValue EMPTY = object(List.of());

    private LogArrayAttributes() { }

    static void check(String path) {
        LogPipelineProcessor.checkKey(path);
        if (path.endsWith(".") || path.contains("..")) {
            throw new IllegalArgumentException("Empty array attribute path segment");
        }
        String normalized = path.toLowerCase(Locale.ROOT).replace('-', '.').replace('_', '.');
        if ("hertzbeat".equals(normalized) || "log.record.uid".startsWith(normalized + ".")) {
            throw new IllegalArgumentException("Governed array attribute");
        }
        for (String key : path.split("\\.")) {
            LogPipelineProcessor.checkKey(key);
        }
    }

    static AnyValue object(List<KeyValue> fields) {
        return AnyValue.newBuilder().setKvlistValue(KeyValueList.newBuilder().addAllValues(fields)).build();
    }

    static AnyValue get(AnyValue root, String path) {
        AnyValue value = root;
        if (!path.isEmpty() && root != null) {
            value = LogAttributeParser.find(root.getKvlistValue().getValuesList(), path);
        }
        return value == null || value.getValueCase() == AnyValue.ValueCase.VALUE_NOT_SET ? null : value;
    }

    static AnyValue put(AnyValue root, String path, AnyValue value) {
        if (path.isEmpty()) {
            return value;
        }
        if (root != null && !root.hasKvlistValue()) {
            return root;
        }
        var fields = root == null ? List.<KeyValue>of() : root.getKvlistValue().getValuesList();
        var match = LogAttributeParser.closest(fields, path, false);
        String key = match == null ? path.split("\\.", 2)[0] : match.getKey();
        AnyValue old = LogAttributeParser.find(fields, key);
        AnyValue next = path.equals(key) ? value : put(old, path.substring(key.length() + 1), value);
        if (java.util.Objects.equals(old, next)) {
            return root;
        }
        var changed = KeyValueList.newBuilder();
        boolean placed = false;
        for (var entry : fields) {
            if (!entry.getKey().equals(key)) {
                changed.addValues(entry);
            } else if (!placed && next != null) {
                changed.addValues(entry.toBuilder().setValue(next));
                placed = true;
            }
        }
        if (!placed && next != null) {
            changed.addValues(KeyValue.newBuilder().setKey(key).setValue(next));
        }
        return AnyValue.newBuilder().setKvlistValue(changed).build();
    }

    static LogRecord record(LogRecord original, AnyValue old, AnyValue changed) {
        return old.equals(changed) ? original : original.toBuilder().clearAttributes()
                .addAllAttributes(changed.getKvlistValue().getValuesList()).build();
    }

    static AnyValue move(AnyValue root, String source, String target, AnyValue value, boolean keep) {
        AnyValue written = put(root, target, value);
        if (keep || source.equals(target) || !value.equals(get(written, target))) {
            return written;
        }
        if (target.startsWith(source + ".")) {
            return written;
        }
        return source.startsWith(target + ".") ? written : put(written, source, null);
    }
}
