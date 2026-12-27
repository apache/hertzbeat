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
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.ingestion.adapter.OtlpLogProtocolAdapter;
import org.junit.jupiter.api.Test;

class LogLookupProcessorTest {

    @Test
    void mapsExactIntegersAndQuotedCsvAndOnlyDefaultsPresentScalars() {
        String csv = "\uFEFF9007199254740992,coffee\r\n9007199254740993,\"blue, white\"";
        var settings = Map.of("csv", csv, "defaultValue", "unknown");
        var missing = LogRecord.getDefaultInstance();
        var compound = value(AnyValue.newBuilder().setArrayValue(io.opentelemetry.proto.common.v1.ArrayValue.getDefaultInstance()).build());
        var input = List.of(number(9007199254740992L), number(9007199254740993L), number(9007199254740994L), missing, compound);
        var rows = apply(settings, input);
        assertEquals("coffee", label(rows.get(0)).getStringValue());
        assertEquals("blue, white", label(rows.get(1)).getStringValue());
        assertEquals(9007199254740993L, rows.get(1).getAttributes(0).getValue().getIntValue());
        assertEquals("unknown", label(rows.get(2)).getStringValue());
        assertNull(label(rows.get(3)));
        assertNull(label(rows.get(4)));
        assertEquals(input.get(2), apply(Map.of("csv", csv), List.of(input.get(2))).getFirst());
    }

    @Test
    void rejectsDuplicateMappingKeysAndIncompleteCsvRows() {
        for (String csv : List.of("a,b\na,c", "no-value", "a,b,c", ",orphan", "")) {
            assertThrows(IllegalArgumentException.class, () -> LogPipeline.compile(List.of(policy(Map.of("csv", csv)))));
        }
    }

    @Test
    void budgetsUtf8BytesAcrossInlineTablesAndRequiresOneMappingSource() {
        var left = policy(Map.of("csv", "x," + "\u00e9".repeat(25599)));
        var right = new LogPipeline("second", "*", true, left.processors());
        assertDoesNotThrow(() -> LogPipeline.compile(List.of(left, right)));
        var over = policy(Map.of("csv", "x,a" + "\u00e9".repeat(25599)));
        assertThrows(IllegalArgumentException.class, () -> LogPipeline.compile(List.of(over, right)));
        var ref = Map.of("table", "orders", "column", "item");
        assertThrows(IllegalArgumentException.class, () -> LogPipeline.compile(List.of(policy(Map.of("csv", "x,y", "reference", ref)))));
        assertThrows(IllegalArgumentException.class, () -> LogPipeline.compile(List.of(policy(Map.of()))));
    }

    private static LogPipeline policy(Map<String, ?> settings) {
        var processor = JsonUtil.fromJson(JsonUtil.toJson(Map.of("type", "lookup", "source", "order.id", "target", "product", "lookup", settings)),
                LogPipelineProcessor.class);
        return new LogPipeline("orders", "*", true, List.of(processor));
    }

    private static List<LogRecord> apply(Map<String, ?> settings, List<LogRecord> records) {
        var input = ExportLogsServiceRequest.newBuilder().addResourceLogs(ResourceLogs.newBuilder()
                .addScopeLogs(ScopeLogs.newBuilder().addAllLogRecords(records))).build();
        return LogPipeline.run(LogPipeline.compile(List.of(policy(settings))), input, new OtlpLogProtocolAdapter(null, null, null))
                .output().getResourceLogs(0).getScopeLogs(0).getLogRecordsList();
    }

    private static LogRecord number(long id) {
        return value(AnyValue.newBuilder().setIntValue(id).build());
    }

    private static LogRecord value(AnyValue input) {
        return LogRecord.newBuilder().addAttributes(KeyValue.newBuilder().setKey("order.id").setValue(input)).build();
    }

    private static AnyValue label(LogRecord record) {
        return LogAttributeParser.find(record.getAttributesList(), "product");
    }
}
