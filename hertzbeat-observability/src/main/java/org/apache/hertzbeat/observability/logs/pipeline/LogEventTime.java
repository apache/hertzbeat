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
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.time.DateTimeException;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.time.format.ResolverStyle;
import java.time.temporal.ChronoField;
import java.util.Locale;
import java.util.regex.Pattern;

/** Date attributes accept epoch milliseconds, ISO-8601, and a UTC RFC 3164 time near the observed event. */
final class LogEventTime {
    private static final Pattern MILLIS = Pattern.compile("[0-9]{1,14}");
    private static final Pattern COMPACT_OFFSET = Pattern.compile("([+-][0-9]{2})([0-9]{2})$");
    private static final DateTimeFormatter BASIC_TIMESTAMP = new DateTimeFormatterBuilder().parseCaseInsensitive()
            .appendPattern("uuuuMMdd'T'HHmm[ss]").appendFraction(ChronoField.NANO_OF_SECOND, 0, 9, true)
            .optionalStart().appendOffsetId().optionalEnd().toFormatter(Locale.ROOT).withResolverStyle(ResolverStyle.STRICT);
    private static final DateTimeFormatter SYSLOG = new DateTimeFormatterBuilder().parseCaseInsensitive()
            .appendPattern("MMM d HH:mm:ss").toFormatter(Locale.ENGLISH);
    private static final long NANOS = 1_000_000_000;

    private LogEventTime() { }

    static Long nanos(AnyValue value, LogRecord record) {
        try {
            Instant instant;
            if (value.hasIntValue()) {
                instant = Instant.ofEpochMilli(value.getIntValue());
            } else if (value.hasStringValue()) {
                String source = value.getStringValue().strip();
                if (source.length() > 80 || source.isEmpty()) {
                    return null;
                }
                instant = MILLIS.matcher(source).matches() ? Instant.ofEpochMilli(Long.parseLong(source)) : parse(source, record);
            } else {
                return null;
            }
            long result = Math.addExact(Math.multiplyExact(instant.getEpochSecond(), NANOS), instant.getNano());
            return result > 0 ? result : null;
        } catch (DateTimeException | ArithmeticException | NumberFormatException invalid) {
            return null;
        }
    }

    private static Instant parse(String source, LogRecord record) {
        if (Character.isDigit(source.charAt(0))) {
            var format = source.length() > 4 && source.charAt(4) == '-' ? DateTimeFormatter.ISO_DATE_TIME : BASIC_TIMESTAMP;
            String normalized = COMPACT_OFFSET.matcher(source.replace(',', '.')).replaceFirst("$1:$2");
            var timestamp = format.parseBest(normalized, OffsetDateTime::from, LocalDateTime::from);
            return timestamp instanceof OffsetDateTime offset ? offset.toInstant() : ((LocalDateTime) timestamp).toInstant(ZoneOffset.UTC);
        }
        long reference = record.getObservedTimeUnixNano() > 0 ? record.getObservedTimeUnixNano() : record.getTimeUnixNano();
        if (reference <= 0) {
            throw new DateTimeException("A yearless timestamp needs an observed or event time");
        }
        var observed = Instant.ofEpochSecond(reference / NANOS, reference % NANOS).atOffset(ZoneOffset.UTC);
        var parsed = SYSLOG.parse(source.replace("  ", " "));
        int month = parsed.get(ChronoField.MONTH_OF_YEAR);
        int year = observed.getYear();
        if (month - observed.getMonthValue() > 6) {
            year--;
        } else if (observed.getMonthValue() - month > 6) {
            year++;
        }
        return LocalDateTime.of(year, month, parsed.get(ChronoField.DAY_OF_MONTH), parsed.get(ChronoField.HOUR_OF_DAY),
                parsed.get(ChronoField.MINUTE_OF_HOUR), parsed.get(ChronoField.SECOND_OF_MINUTE)).toInstant(ZoneOffset.UTC);
    }
}
