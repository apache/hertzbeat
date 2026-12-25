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
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;

/** Renders literal text and scalar attribute paths, including paths projected over arrays of objects. */
final class LogStringTemplate {
    private static final int LIMIT = 1024;

    private record Part(String text, boolean field) { }

    private LogStringTemplate() { }

    static Function<LogRecord, AnyValue> compile(String template, boolean replaceMissing) {
        if (template == null || template.isEmpty() || template.length() > 2 * LIMIT) {
            throw new IllegalArgumentException("Invalid log template");
        }
        var parts = new ArrayList<Part>();
        int position = 0;
        while (position < template.length()) {
            int start = template.indexOf("%{", position);
            if (start < 0) {
                parts.add(new Part(template.substring(position), false));
                break;
            }
            if (start > position) {
                parts.add(new Part(template.substring(position, start), false));
            }
            int end = template.indexOf('}', start + 2);
            if (end < 0) {
                throw new IllegalArgumentException("Unclosed template attribute");
            }
            String path = template.substring(start + 2, end);
            LogPipelineProcessor.checkKey(path);
            parts.add(new Part(path, true));
            position = end + 1;
        }
        return record -> render(parts, record, replaceMissing);
    }

    private static AnyValue render(List<Part> parts, LogRecord record, boolean replaceMissing) {
        var result = new Text();
        for (var part : parts) {
            if (part.field()) {
                var field = new Text();
                boolean found = read(record.getAttributesList(), part.text(), field);
                if (field.overflow || !found && !replaceMissing) {
                    return null;
                }
                if (found) {
                    result.append(field.value.toString());
                }
            } else {
                result.append(part.text());
            }
            if (result.overflow) {
                return null;
            }
        }
        return LogAttributeParser.text(result.value.toString());
    }

    private static boolean read(List<KeyValue> attributes, String path, Text text) {
        var match = LogAttributeParser.closest(attributes, path, true);
        if (match == null) {
            return false;
        }
        String key = match.getKey();
        return append(match.getValue(), path.equals(key) ? null : path.substring(key.length() + 1), text);
    }

    private static boolean append(AnyValue value, String rest, Text text) {
        if (value.hasArrayValue()) {
            for (var item : value.getArrayValue().getValuesList()) {
                if (!append(item, rest, text) || text.overflow) {
                    return false;
                }
            }
            return true;
        }
        if (rest != null) {
            return value.hasKvlistValue() && read(value.getKvlistValue().getValuesList(), rest, text);
        }
        String scalar = switch (value.getValueCase()) {
            case STRING_VALUE -> value.getStringValue();
            case INT_VALUE -> Long.toString(value.getIntValue());
            case DOUBLE_VALUE -> Double.isFinite(value.getDoubleValue()) ? Double.toString(value.getDoubleValue()) : null;
            case BOOL_VALUE -> Boolean.toString(value.getBoolValue());
            default -> null;
        };
        if (scalar == null) {
            return false;
        }
        if (text.hasScalar) {
            text.append(",");
        }
        text.append(scalar);
        text.hasScalar = true;
        return true;
    }

    private static final class Text {
        final StringBuilder value = new StringBuilder();
        int remaining = LIMIT;
        boolean hasScalar;
        boolean overflow;

        void append(String s) {
            if (overflow || s.length() > 2 * remaining) {
                overflow = true;
                return;
            }
            remaining -= s.codePointCount(0, s.length());
            if (remaining < 0) {
                overflow = true;
            } else {
                value.append(s);
            }
        }
    }
}
