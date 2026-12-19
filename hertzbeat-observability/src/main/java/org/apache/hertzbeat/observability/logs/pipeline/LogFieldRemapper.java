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

import com.google.protobuf.ByteString;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.math.BigInteger;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/** Remaps record fields while retaining the typed producer attributes for investigation. */
enum LogFieldRemapper {
    MESSAGE, DATE, STATUS, TRACE, SPAN;

    static LogFieldRemapper forType(String type) {
        if (type == null) {
            return null;
        }
        return switch (type) {
            case "log_message_remapper" -> MESSAGE;
            case "log_date_remapper" -> DATE;
            case "log_status_remapper" -> STATUS;
            case "trace_remapper" -> TRACE;
            case "span_remapper" -> SPAN;
            default -> null;
        };
    }

    LogRecord apply(LogRecord record, String source, List<String> fallbacks, String format, Set<LogFieldRemapper> assigned) {
        if (assigned.contains(this)) {
            return record;
        }
        var updated = fromAttribute(record, source, format);
        if (updated == null && fallbacks != null) {
            for (String alternative : fallbacks) {
                updated = fromAttribute(record, alternative, format);
                if (updated != null) {
                    break;
                }
            }
        }
        if (updated == null) {
            return record;
        }
        if (this == MESSAGE || this == STATUS) {
            assigned.add(this);
        }
        return updated;
    }

    private LogRecord fromAttribute(LogRecord record, String key, String format) {
        for (int i = record.getAttributesCount() - 1; i >= 0; i--) {
            var attribute = record.getAttributes(i);
            if (attribute.getKey().equals(key)) {
                var value = attribute.getValue();
                return switch (this) {
                    case MESSAGE -> value.hasStringValue() && !value.getStringValue().isEmpty()
                            ? record.toBuilder().setBody(value).build() : null;
                    case DATE -> {
                        Long instant = LogEventTime.nanos(value, record);
                        yield instant == null ? null : record.toBuilder().setTimeUnixNano(instant).build();
                    }
                    case STATUS -> Severity.remap(record, value);
                    case TRACE, SPAN -> {
                        var bytes = id(value, this == TRACE ? 16 : 8, format);
                        if (bytes == null) {
                            yield null;
                        }
                        yield this == TRACE ? record.toBuilder().setTraceId(bytes).build() : record.toBuilder().setSpanId(bytes).build();
                    }
                };
            }
        }
        return null;
    }

    private static ByteString id(AnyValue value, int size, String format) {
        if (value.hasBytesValue()) {
            var bytes = value.getBytesValue();
            return bytes.size() == size && !bytes.equals(ByteString.copyFrom(new byte[size])) ? bytes : null;
        }
        String text = switch (value.getValueCase()) {
            case STRING_VALUE -> value.getStringValue().strip();
            case INT_VALUE -> Long.toString(value.getIntValue());
            default -> "";
        };
        if (text.isEmpty() || text.length() > 40) {
            return null;
        }
        BigInteger number;
        try {
            boolean auto = format == null || "auto".equals(format);
            boolean hexText = value.hasStringValue() && ("hex".equals(format) || (auto && (text.length() == size * 2 || text.startsWith("0x"))));
            if (hexText) {
                String hex = text.startsWith("0x") ? text.substring(2) : text;
                if (hex.isEmpty() || !hex.chars().allMatch(HexFormat::isHexDigit)) {
                    return null;
                }
                number = new BigInteger(hex, 16);
            } else {
                if (!text.chars().allMatch(c -> c >= '0' && c <= '9')) {
                    return null;
                }
                number = new BigInteger(text);
            }
        } catch (NumberFormatException invalid) {
            return null;
        }
        if (number.signum() <= 0 || number.bitLength() > size * 8) {
            return null;
        }
        var hex = number.toString(16);
        return ByteString.copyFrom(HexFormat.of().parseHex("0".repeat(size * 2 - hex.length()) + hex));
    }

    private enum Severity {
        EMERG(24), ALERT(23), CRITICAL(22), ERROR(17), WARN(13), NOTICE(10), INFO(9), DEBUG(5), OK(9);

        private final int number;

        Severity(int number) {
            this.number = number;
        }

        static LogRecord remap(LogRecord record, AnyValue value) {
            Severity level;
            if (value.hasIntValue()) {
                long raw = value.getIntValue();
                level = raw >= 0 && raw <= 7 ? values()[(int) raw] : INFO;
            } else if (value.hasStringValue() && !value.getStringValue().isBlank()) {
                String raw = value.getStringValue().strip().toLowerCase(Locale.ROOT);
                level = raw.startsWith("emerg") || raw.startsWith("f") ? EMERG : raw.startsWith("err") ? ERROR : switch (raw.charAt(0)) {
                    case 'a' -> ALERT;
                    case 'c' -> CRITICAL;
                    case 'w' -> WARN;
                    case 'n' -> NOTICE;
                    case 'd', 't', 'v' -> DEBUG;
                    case 'o', 's' -> OK;
                    default -> INFO;
                };
            } else {
                return null;
            }
            return record.toBuilder().setSeverityNumberValue(level.number).setSeverityText(level.name()).build();
        }
    }
}
