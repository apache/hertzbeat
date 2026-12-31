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

package org.apache.hertzbeat.observability.logs.archive;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.google.protobuf.util.JsonFormat;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import java.io.ByteArrayInputStream;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPInputStream;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.junit.jupiter.api.Test;

class LogArchiveBatchTest {
    private static KeyValue string(String key, String value) {
        return KeyValue.newBuilder().setKey(key).setValue(AnyValue.newBuilder().setStringValue(value)).build();
    }

    private static LogRecord record(String attempt, long value) {
        return LogRecord.newBuilder().setBody(AnyValue.newBuilder().setIntValue(value))
                .addAttributes(string("hertzbeat.ingest_id", attempt)).build();
    }

    private static ExportLogsServiceRequest batch(LogRecord... records) {
        return ExportLogsServiceRequest.newBuilder().addResourceLogs(ResourceLogs.newBuilder().setSchemaUrl("resource-v1")
                .addScopeLogs(ScopeLogs.newBuilder().setSchemaUrl("scope-v1").addAllLogRecords(List.of(records)))).build();
    }

    @Test
    void routesByFirstMatchPreservesOccurrencesAndUsesUnknownTimeWithoutInventingIt() throws Exception {
        var rules = LogArchiveRule.compile(List.of(new LogArchiveRule("primary", "service:checkout"),
                new LogArchiveRule("second", "*")));
        var entry = LogEntry.builder().resource(Map.of("service.name", "checkout")).build();
        var other = LogEntry.builder().resource(Map.of("service.name", "worker")).build();
        var large = record("first", 9007199254740993L);
        var stamped = large.toBuilder().setObservedTimeUnixNano(3_600_000_000_000L).build();
        var selected = LogArchiveBatch.select(batch(large, large, stamped), List.of(entry, entry, other), rules);
        var untimed = selected.get(new LogArchiveBatch.Partition("primary", "dt=unknown/hour=unknown"));
        assertEquals(batch(large, large), untimed);
        assertEquals(batch(stamped), selected.get(new LogArchiveBatch.Partition("second", "dt=1970-01-01/hour=01")));
        var decoded = ExportLogsServiceRequest.newBuilder();
        try (var stream = new GZIPInputStream(new ByteArrayInputStream(LogArchiveBatch.gzip(untimed)))) {
            JsonFormat.parser().merge(new java.io.InputStreamReader(stream, java.nio.charset.StandardCharsets.UTF_8), decoded);
        }
        assertEquals(untimed, decoded.build());
    }

    @Test
    void retryIdentityIgnoresOnlyPerAttemptMetadataAndKeepsFullRecordAndMultiplicity() {
        var first = record("first", Long.MAX_VALUE);
        var retry = record("second", Long.MAX_VALUE);
        assertEquals(LogArchiveBatch.identity(batch(first)), LogArchiveBatch.identity(batch(retry)));
        assertNotEquals(LogArchiveBatch.identity(batch(first)), LogArchiveBatch.identity(batch(first, first)));
        assertNotEquals(LogArchiveBatch.identity(batch(first)), LogArchiveBatch.identity(batch(record("first", Long.MIN_VALUE))));
        assertNotEquals(LogArchiveBatch.identity(batch(first)), LogArchiveBatch.identity(batch(first.toBuilder().setFlags(1).build())));
    }

    @Test
    void rejectsAmbiguousOrUnsafeRulesBeforeAnyWrite() {
        var first = new LogArchiveRule("kept", "*");
        assertThrows(IllegalArgumentException.class, () -> LogArchiveRule.compile(List.of(first, first)));
        assertThrows(IllegalArgumentException.class, () -> LogArchiveRule.compile(List.of(new LogArchiveRule("../other", "*"))));
        assertThrows(IllegalArgumentException.class, () -> LogArchiveRule.compile(List.of(new LogArchiveRule("kept", " "))));
        assertThrows(IllegalArgumentException.class, () -> LogArchiveRule.compile(List.of(new LogArchiveRule("kept", "("))));
    }
}
