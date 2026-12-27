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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.google.protobuf.ByteString;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.time.Instant;
import java.util.EnumSet;
import java.util.HexFormat;
import java.util.List;
import org.junit.jupiter.api.Test;

class LogFieldRemapperTest {
    private final EnumSet<LogFieldRemapper> assigned = EnumSet.noneOf(LogFieldRemapper.class);

    @Test
    void firstSuccessfulMessageAndStatusWinAcrossRules() {
        var record = LogRecord.newBuilder().setBody(text("raw"))
                .addAttributes(pair("first", text("ERROR on commit")))
                .addAttributes(pair("second", text("done")))
                .addAttributes(pair("not.scalar", AnyValue.newBuilder().setBoolValue(true).build())).build();
        record = LogFieldRemapper.MESSAGE.apply(record, "missing", List.of("not.scalar", "first"), null, assigned);
        record = LogFieldRemapper.MESSAGE.apply(record, "second", List.of(), null, assigned);
        record = LogFieldRemapper.STATUS.apply(record, "first", null, null, assigned);
        record = LogFieldRemapper.STATUS.apply(record, "second", null, null, assigned);
        assertEquals("ERROR on commit", record.getBody().getStringValue());
        assertEquals(17, record.getSeverityNumberValue());
        assertEquals("ERROR", record.getSeverityText());
        assertEquals("done", record.getAttributes(1).getValue().getStringValue());
    }

    @Test
    void mapsSyslogLevelsAndPreservesNonscalarSeverity() {
        int[] expected = {24, 23, 22, 17, 13, 10, 9, 5};
        for (int i = 0; i < expected.length; i++) {
            assertEquals(expected[i], status(AnyValue.newBuilder().setIntValue(i).build()).getSeverityNumberValue());
        }
        assertEquals("EMERG", status(text("FaTaL")).getSeverityText());
        assertEquals("NOTICE", status(text("notice")).getSeverityText());
        assertEquals("DEBUG", status(text("verbose")).getSeverityText());
        assertEquals("OK", status(text("success")).getSeverityText());
        assertEquals("INFO", status(text("unknown")).getSeverityText());
        assertEquals("WARN", status(AnyValue.newBuilder().setBoolValue(true).build()).getSeverityText());
    }

    @Test
    void lastValidDateWinsAndObservationKeepsItsNanoseconds() {
        long observed = Instant.parse("2026-01-01T00:01:00Z").getEpochSecond() * 1_000_000_000L + 3;
        var record = LogRecord.newBuilder().setObservedTimeUnixNano(observed).setTimeUnixNano(100)
                .addAttributes(pair("iso", text("2026-01-01T01:00:00.000000007+01:00")))
                .addAttributes(pair("syslog", text("Dec 31 23:59:01")))
                .addAttributes(pair("overflow", text("3000-01-01T00:00:00Z")))
                .addAttributes(pair("epoch", AnyValue.newBuilder().setIntValue(1234).build())).build();
        record = LogFieldRemapper.DATE.apply(record, "overflow", List.of("iso"), null, assigned);
        assertEquals(observed - 60_000_000_000L + 4, record.getTimeUnixNano());
        record = LogFieldRemapper.DATE.apply(record, "syslog", null, null, assigned);
        assertEquals(Instant.parse("2025-12-31T23:59:01Z").getEpochSecond() * 1_000_000_000L, record.getTimeUnixNano());
        record = LogFieldRemapper.DATE.apply(record, "epoch", null, null, assigned);
        assertEquals(1_234_000_000L, record.getTimeUnixNano());
        assertEquals(observed, record.getObservedTimeUnixNano());
        assertSame(record, LogFieldRemapper.DATE.apply(record, "overflow", null, null, assigned));
    }

    @Test
    void basicAndExtendedIsoDatesKeepTheSameEventNanosecond() {
        long expected = Instant.parse("2026-12-06T16:35:15Z").getEpochSecond() * 1_000_000_000L + 43_692_007;
        var record = LogRecord.getDefaultInstance();
        for (String date : List.of("20261207T003515,043692007+0800", "20261206T163515.043692007Z",
                "2026-12-07T00:35:15.043692007+0800", "2026-12-06T16:35:15,043692007Z")) {
            assertEquals(expected, LogEventTime.nanos(text(date), record));
        }
        assertNull(LogEventTime.nanos(text("20260230T000000Z"), record));
    }

    @Test
    void decodesUnsignedDecimalTypedIntegerBinaryAndHexWithExactWidths() {
        var record = LogRecord.newBuilder()
                .addAttributes(pair("decimal", text("18446744073709551615")))
                .addAttributes(pair("wide", text("00000000000000000000000000000010")))
                .addAttributes(pair("typed", AnyValue.newBuilder().setIntValue(9007199254740993L).build()))
                .addAttributes(pair("bytes", AnyValue.newBuilder().setBytesValue(ByteString.copyFrom(HexFormat.of().parseHex("0011223344556677"))).build()))
                .addAttributes(pair("zero", text("0000000000000000")))
                .addAttributes(pair("negative", text("-1")))
                .addAttributes(pair("overflow", text("18446744073709551616"))).build();
        var span = LogFieldRemapper.SPAN.apply(record, "zero", List.of("negative", "overflow", "decimal"), null, assigned);
        assertEquals("ffffffffffffffff", HexFormat.of().formatHex(span.getSpanId().toByteArray()));
        var trace = LogFieldRemapper.TRACE.apply(record, "wide", null, null, assigned);
        assertEquals("00000000000000000000000000000010", HexFormat.of().formatHex(trace.getTraceId().toByteArray()));
        var typed = LogFieldRemapper.SPAN.apply(record, "typed", null, null, assigned);
        assertEquals("0020000000000001", HexFormat.of().formatHex(typed.getSpanId().toByteArray()));
        var binary = LogFieldRemapper.SPAN.apply(record, "bytes", null, null, assigned);
        assertEquals("0011223344556677", HexFormat.of().formatHex(binary.getSpanId().toByteArray()));
        assertFalse(record.hasBody());
    }

    @Test
    void resolvesDigitOnlyIdentifiersAccordingToTheSelectedTextEncoding() {
        var input = LogRecord.newBuilder().addAttributes(pair("source", text("9007199254740993"))).build();
        assertEquals("0020000000000001", HexFormat.of().formatHex(
                LogFieldRemapper.SPAN.apply(input, "source", null, "decimal", assigned).getSpanId().toByteArray()));
        assertEquals("9007199254740993", HexFormat.of().formatHex(
                LogFieldRemapper.SPAN.apply(input, "source", null, "hex", assigned).getSpanId().toByteArray()));
    }

    @Test
    void validatesFallbackNamesAndRejectsAttributeOptionsOnFieldRemappers() {
        assertThrows(IllegalArgumentException.class, () ->
                new LogPipelineProcessor("log_message_remapper", "msg", null, null, false, false, List.of("password")).validate());
        assertThrows(IllegalArgumentException.class, () ->
                new LogPipelineProcessor("log_message_remapper", "msg", "body", null, false, false, null).validate());
        assertThrows(IllegalArgumentException.class, () ->
                new LogPipelineProcessor("exclude_attribute", "msg", null, null, false, false, List.of("a")).validate());
    }

    private LogRecord status(AnyValue value) {
        return LogFieldRemapper.STATUS.apply(LogRecord.newBuilder().setSeverityText("WARN").addAttributes(pair("priority", value)).build(),
                "priority", null, null, EnumSet.noneOf(LogFieldRemapper.class));
    }

    private static KeyValue pair(String key, AnyValue value) {
        return KeyValue.newBuilder().setKey(key).setValue(value).build();
    }

    private static AnyValue text(String value) {
        return AnyValue.newBuilder().setStringValue(value).build();
    }
}
