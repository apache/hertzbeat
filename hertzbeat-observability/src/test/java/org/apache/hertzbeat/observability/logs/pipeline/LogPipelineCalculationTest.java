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
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.ArrayValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.common.v1.KeyValueList;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.ingestion.adapter.OtlpLogProtocolAdapter;
import org.junit.jupiter.api.Test;

class LogPipelineCalculationTest {
    private static final AnyValue OLD = text("old target");

    @Test
    void calculatesExactDifferencesAndRoundsOnceAtTheTarget() {
        var record = log(pair("end-ns", integer(9007199254740993L)), pair("start-ns", text("9007199254740992")));
        assertEquals(integer(3), run(record, arithmetic("(end-ns - start-ns) * (2 + 1)", false)));
        assertEquals(0.333333333d, run(record, arithmetic("1 / 3", false)).getDoubleValue());
        assertEquals(integer(9007199254740993L), run(record, arithmetic("end-ns + 0", false)));
        assertEquals(OLD, run(record, arithmetic("1 / 0", true)));
    }

    @Test
    void roundsTheFinalQuotientAfterIntegralTermsCancel() {
        var record = log(pair("n", integer(Long.MAX_VALUE)));
        assertEquals(integer(1), run(record, arithmetic("(n * n + 1) - n * n", false)));
        assertEquals(integer(1), run(record, arithmetic("((n * n + 1) / 3) * 3 - n * n", false)));
    }

    @Test
    void usesTheConfiguredMissingModeForAbsentUnusableAndNumericStringValues() {
        var record = log(pair("bad", text("unavailable")), pair("count", text("3.5")));
        assertEquals(OLD, run(record, arithmetic("absent + count", false)));
        assertEquals(OLD, run(record, arithmetic("bad + count", false)));
        assertEquals(3.5, run(record, arithmetic("absent + bad + count", true)).getDoubleValue());
        assertEquals(text("ref="), run(record, template("ref=%{absent}", true)));
        assertEquals(OLD, run(record, template("ref=%{absent}", false)));
    }

    @Test
    void rendersArraysAndProjectedObjectFieldsPreservingExactIntegers() {
        var record = log(pair("orders", array(map("id", integer(9007199254740992L)), map("id", integer(9007199254740993L)))),
                pair("tags", array(text("café"), text("tea"))), pair("http", map("code", integer(200))));
        assertEquals(text("200:9007199254740992,9007199254740993/café,tea"),
                run(record, template("%{http.code}:%{orders.id}/%{tags}", false)));
        assertEquals(OLD, run(record, template("IDs %{orders}", false)));
        assertEquals(text("IDs "), run(record, template("IDs %{orders}", true)));
    }

    @Test
    void countsUnicodeCharactersAndSkipsOversizeResults() {
        var record = log(pair("word", text("🎵".repeat(1024))));
        assertEquals(text("🎵".repeat(1024)), run(record, template("%{word}", false)));
        assertEquals(OLD, run(record, template("X%{word}", false)));
    }

    @Test
    void rejectsInvalidRulesDuringPolicyValidation() {
        for (var invalid : List.of(arithmetic("n +", false), arithmetic("n > 1", false),
                arithmetic("sqrt(n)", false), template("%{missing", false), template("%{log.record.uid}", false))) {
            assertThrows(IllegalArgumentException.class, () -> LogPipeline.compile(List.of(new LogPipeline("rule", "*", true, List.of(invalid)))));
        }
    }

    private static AnyValue run(LogRecord record, LogPipelineProcessor processor) {
        var batch = ExportLogsServiceRequest.newBuilder().addResourceLogs(ResourceLogs.newBuilder()
                .addScopeLogs(ScopeLogs.newBuilder().addLogRecords(record))).build();
        var rules = LogPipeline.compile(List.of(new LogPipeline("rule", "*", true, List.of(processor))));
        var result = LogPipeline.run(rules, batch, new OtlpLogProtocolAdapter(null, null, null))
                .output().getResourceLogs(0).getScopeLogs(0).getLogRecords(0);
        return result.getAttributesList().stream().filter(a -> a.getKey().equals("result")).findFirst().orElseThrow().getValue();
    }

    private static LogPipelineProcessor arithmetic(String source, boolean replaceMissing) {
        return JsonUtil.fromJson(JsonUtil.toJson(Map.of("type", "arithmetic", "expression", source, "target", "result",
                "replaceMissing", replaceMissing)), LogPipelineProcessor.class);
    }

    private static LogPipelineProcessor template(String source, boolean replaceMissing) {
        return JsonUtil.fromJson(JsonUtil.toJson(Map.of("type", "string_builder", "template", source, "target", "result",
                "replaceMissing", replaceMissing)), LogPipelineProcessor.class);
    }

    private static LogRecord log(KeyValue... attributes) {
        return LogRecord.newBuilder().addAllAttributes(List.of(attributes)).addAttributes(pair("result", OLD)).build();
    }

    private static KeyValue pair(String key, AnyValue value) {
        return KeyValue.newBuilder().setKey(key).setValue(value).build();
    }

    private static AnyValue text(String value) {
        return AnyValue.newBuilder().setStringValue(value).build();
    }

    private static AnyValue integer(long value) {
        return AnyValue.newBuilder().setIntValue(value).build();
    }

    private static AnyValue array(AnyValue... values) {
        return AnyValue.newBuilder().setArrayValue(ArrayValue.newBuilder().addAllValues(List.of(values))).build();
    }

    private static AnyValue map(String key, AnyValue value) {
        return AnyValue.newBuilder().setKvlistValue(KeyValueList.newBuilder().addValues(pair(key, value))).build();
    }
}
