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
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.protobuf.InvalidProtocolBufferException;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.apache.hertzbeat.observability.ingestion.adapter.OtlpLogProtocolAdapter;
import org.junit.jupiter.api.Test;

class LogPipelineTest {
    private final OtlpLogProtocolAdapter projection = new OtlpLogProtocolAdapter(null, null, null);
    private final AnyValue order = AnyValue.newBuilder().setIntValue(9007199254740993L).build();

    @Test
    void laterFiltersSeeEarlierChangesWithoutModifyingTheInputOrDisabledRecords() {
        var input = batch(record("order.id", order), record("control", order));
        var copy = rule("copy", true, "@order.id:*", remap("order.id", "selected", "auto", true));
        var move = rule("move", true, "@selected:9007199254740993", remap("selected", "receipt", "string", false));
        var off = rule("off", false, "*", exclude("receipt"));
        var result = LogPipeline.run(LogPipeline.compile(List.of(copy, move, off)), input, projection);
        assertEquals(List.of(new LogPipeline.Step("copy", true, 1, 1), new LogPipeline.Step("move", true, 1, 1),
                new LogPipeline.Step("off", false, 0, 0)), result.steps());
        var records = result.output().getResourceLogs(0).getScopeLogs(0).getLogRecordsList();
        assertEquals(Map.of("order.id", order, "receipt", AnyValue.newBuilder().setStringValue("9007199254740993").build()), values(records.getFirst()));
        assertEquals(input.getResourceLogs(0).getScopeLogs(0).getLogRecords(1), records.get(1));
        assertEquals(Map.of("order.id", order), values(input.getResourceLogs(0).getScopeLogs(0).getLogRecords(0)));
        var reordered = LogPipeline.run(LogPipeline.compile(List.of(move, copy)), input, projection);
        assertFalse(values(reordered.output().getResourceLogs(0).getScopeLogs(0).getLogRecords(0)).containsKey("receipt"));
    }

    @Test
    void preservesFailedCastsAndExistingTargetsAndExcludesOnlyTheSelectedAttribute() {
        var raw = AnyValue.newBuilder().setStringValue("n/a").build();
        var initial = record("source", raw);
        var step = remap("source", "target", "integer", false);
        assertEquals(raw, values(step.applyAttribute(initial)).get("target"));
        var collision = initial.toBuilder().addAttributes(pair("target", order)).build();
        assertEquals(collision, step.applyAttribute(collision));
        var overwrite = new LogPipelineProcessor("remapper", "source", "target", "double", false, true);
        assertEquals(Map.of("target", raw), values(overwrite.applyAttribute(collision)));
        assertEquals(Map.of("target", order), values(exclude("source").applyAttribute(collision)));
        assertEquals(order, values(remap("source", "source", "integer", false)
                .applyAttribute(record("source", AnyValue.newBuilder().setStringValue("9007199254740993").build()))).get("source"));
        assertEquals(initial, exclude("absent").applyAttribute(initial));
    }

    @Test
    void refusesInvalidFiltersDuplicatesAndManagedDestinationsEvenWhenDisabled() {
        var valid = rule("name", true, "*", exclude("source"));
        assertThrows(IllegalArgumentException.class, () -> LogPipeline.compile(List.of(valid, valid)));
        assertThrows(IllegalArgumentException.class, () -> LogPipeline.compile(List.of(rule("off", false, "(", exclude("source")))));
        for (var target : List.of("log.record.uid", "hertzbeat_workspace_id", "password")) {
            assertThrows(IllegalArgumentException.class, () -> LogPipeline.compile(List.of(
                    rule("name", true, "*", remap("source", target, "auto", true)))));
        }
    }

    @Test
    void previewRoundTripsOtlpHexIdsNanosecondsAndTypedValues() throws Exception {
        var json = """
                {"resourceLogs":[{"scopeLogs":[{"logRecords":[{"timeUnixNano":"1796567334000000001",
                "traceId":"0123456789abcdef0123456789abcdef","spanId":"fedcba9876543210",
                "attributes":[{"key":"order.id","value":{"intValue":"9007199254740993"}}]}]}]}]}
                """;
        var input = LogPipelineSample.parse(json);
        var output = LogPipelineSample.print(input);
        assertTrue(output.contains("0123456789abcdef0123456789abcdef"));
        assertTrue(output.contains("9007199254740993"));
        assertEquals(input, LogPipelineSample.parse(output));
        assertThrows(InvalidProtocolBufferException.class, () -> LogPipelineSample.parse("{"));
        assertThrows(InvalidProtocolBufferException.class, () -> LogPipelineSample.parse("{}"));
    }

    private static LogPipeline rule(String name, boolean enabled, String query, LogPipelineProcessor processor) {
        return new LogPipeline(name, query, enabled, List.of(processor));
    }

    private static LogPipelineProcessor remap(String source, String target, String format, boolean keep) {
        return new LogPipelineProcessor("remapper", source, target, format, keep, false);
    }

    private static LogPipelineProcessor exclude(String source) {
        return new LogPipelineProcessor("exclude_attribute", source, null, null, false, false);
    }

    private static KeyValue pair(String key, AnyValue value) {
        return KeyValue.newBuilder().setKey(key).setValue(value).build();
    }

    private static LogRecord record(String key, AnyValue value) {
        return LogRecord.newBuilder().addAttributes(pair(key, value)).build();
    }

    private static Map<String, AnyValue> values(LogRecord record) {
        return record.getAttributesList().stream().collect(Collectors.toMap(KeyValue::getKey, KeyValue::getValue));
    }

    private static ExportLogsServiceRequest batch(LogRecord... records) {
        return ExportLogsServiceRequest.newBuilder().addResourceLogs(ResourceLogs.newBuilder()
                .addScopeLogs(ScopeLogs.newBuilder().addAllLogRecords(List.of(records)))).build();
    }
}
