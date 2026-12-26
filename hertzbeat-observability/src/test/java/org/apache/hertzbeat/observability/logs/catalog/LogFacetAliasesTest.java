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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import io.opentelemetry.proto.resource.v1.Resource;
import java.util.List;
import org.junit.jupiter.api.Test;

class LogFacetAliasesTest {
    @Test
    void keepsBothSourcesAndUsesFirstCompatibleValue() {
        var rule = measure("attribute:out", "attribute:raw", "resource:raw");
        var logs = List.of(event("23.0"), event("bad"), event("23.5"));
        var resource = Resource.newBuilder().addAttributes(text("raw", "17"));
        var batch = ExportLogsServiceRequest.newBuilder().addResourceLogs(ResourceLogs.newBuilder()
                .setResource(resource).addScopeLogs(ScopeLogs.newBuilder().addAllLogRecords(logs))).build();
        LogFacetAliases aliases = workspace -> "one".equals(workspace) ? List.of(rule) : List.of();
        var output = aliases.apply("one", batch).getResourceLogs(0);
        assertEquals(resource.build(), output.getResource());
        var records = output.getScopeLogs(0).getLogRecordsList();
        assertEquals(List.of(23L, 17L, 17L), records.stream().map(record -> record.getAttributes(1).getValue().getIntValue()).toList());
        assertEquals(logs.getFirst().getAttributes(0), records.getFirst().getAttributes(0));
        assertSame(batch, aliases.apply("two", batch));
        assertSame(batch, aliases.apply(null, batch));
    }

    @Test
    void leavesReportedDestinationWhenNoSourceConverts() {
        var batch = ExportLogsServiceRequest.newBuilder().addResourceLogs(ResourceLogs.newBuilder()
                .addScopeLogs(ScopeLogs.newBuilder().addLogRecords(event("9223372036854775808")))).build();
        LogFacetAliases aliases = workspace -> List.of(measure("attribute:out", "attribute:raw"));
        assertEquals(batch, aliases.apply("one", batch));
    }

    @Test
    void preservesExactlyRepresentableIntegersFromDoubleSources() {
        long expected = 1L << 62;
        var raw = KeyValue.newBuilder().setKey("raw").setValue(AnyValue.newBuilder().setDoubleValue((double) expected));
        var batch = ExportLogsServiceRequest.newBuilder().addResourceLogs(ResourceLogs.newBuilder()
                .addScopeLogs(ScopeLogs.newBuilder().addLogRecords(LogRecord.newBuilder().addAttributes(raw)))).build();
        LogFacetAliases aliases = workspace -> List.of(measure("attribute:out", "attribute:raw"));
        var projected = aliases.apply("one", batch).getResourceLogs(0).getScopeLogs(0).getLogRecords(0);
        assertEquals(expected, projected.getAttributes(1).getValue().getIntValue());
    }

    @Test
    void rejectsAmbiguousMappingsAndReservedOrSensitiveKeys() {
        var first = measure("attribute:out", "attribute:raw");
        for (var other : List.of(measure("attribute:raw", "attribute:next"), measure("attribute:out.part", "attribute:else"),
                measure("attribute:other", "attribute:raw"), first)) {
            assertThrows(IllegalArgumentException.class, () -> LogFacetDefinition.validate(List.of(first, other)));
        }
        for (String key : List.of("attribute:log.record.uid", "resource:out", "attribute:hertzbeat.event_id", "attribute:password")) {
            assertThrows(IllegalArgumentException.class, () -> measure(key, "attribute:raw"));
        }
        assertThrows(IllegalArgumentException.class, () -> measure("attribute:out", "resource:workspace.id"));
        assertThrows(IllegalArgumentException.class, () -> measure("attribute:out", "attribute:http.authorization"));
        assertThrows(IllegalArgumentException.class, () -> new LogFacetDefinition("attribute:raw", "Raw", "Web", "measure", "string", List.of()));
    }

    private static LogFacetDefinition measure(String field, String... sources) {
        return new LogFacetDefinition(field, "Duration", "Web", "measure", "integer", List.of(sources));
    }

    private static LogRecord event(String raw) {
        return LogRecord.newBuilder().addAttributes(text("raw", raw)).addAttributes(text("out", "reported")).build();
    }

    private static KeyValue text(String key, String value) {
        return KeyValue.newBuilder().setKey(key).setValue(AnyValue.newBuilder().setStringValue(value)).build();
    }
}
