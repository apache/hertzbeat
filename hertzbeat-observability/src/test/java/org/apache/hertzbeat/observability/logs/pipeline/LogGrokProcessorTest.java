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
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.util.EnumSet;
import java.util.Map;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.junit.jupiter.api.Test;

class LogGrokProcessorTest {
    private static final String ORDER = "9007199254740993";

    @Test
    void firstWholeMessageMatchWritesTypedFieldsAndReusesNamedHelpers() {
        var rule = compile("message", """
                order %{item} / receipt %{id}
                other %{item}
                """, "item %{notSpace:receipt.item:uppercase}\nid %{integer:receipt.id}");
        var input = message("cafe / receipt " + ORDER);
        var parsed = run(rule, input);
        assertEquals(input.getBody(), parsed.getBody());
        assertEquals("CAFE", field(parsed, "receipt.item").getStringValue());
        assertEquals(Long.parseLong(ORDER), field(parsed, "receipt.id").getIntValue());
        assertEquals("FALLBACK", field(run(rule, message("fallback")), "receipt.item").getStringValue());
        var miss = message("prefix cafe / receipt " + ORDER);
        assertEquals(miss, run(rule, miss));
    }

    @Test
    void selectedStringAttributeSupportsPriorRulesAndFilters() {
        var rule = compile("payload.text", "part %{word:kind:lowercase}\ncombined %{part}=%{integerStr:code:integer}", "");
        var input = message("ignored").toBuilder().addAttributes(KeyValue.newBuilder().setKey("payload.text")
                .setValue(AnyValue.newBuilder().setStringValue("HTTP=201"))).build();
        var parsed = run(rule, input);
        assertEquals("http", field(parsed, "kind").getStringValue());
        assertEquals(201L, field(parsed, "code").getIntValue());
        assertEquals(input.getAttributes(0), parsed.getAttributes(0));
        assertEquals(message("HTTP=201"), run(rule, message("HTTP=201")));
    }

    @Test
    void omitsEmptyCapturesAndDoesNotCoerceNonStringInputs() {
        var rule = compile("message", "quoted prefix%{data:empty}:%{notSpace:flag:boolean}", "");
        var parsed = run(rule, message("prefix:False"));
        assertNull(field(parsed, "empty"));
        assertEquals(AnyValue.newBuilder().setBoolValue(false).build(), field(parsed, "flag"));
        var numeric = message("").toBuilder().setBody(AnyValue.newBuilder().setIntValue(200)).build();
        assertEquals(numeric, run(rule, numeric));
    }

    @Test
    void rejectsUndefinedOrDuplicateNamesAndUnknownFiltersBeforeSaving() {
        for (String rules : new String[]{"first %{absent}", "first %{a}\na %{word}", "same %{word}\nsame %{data}",
                "rule %{word:field:unknown}", "rule %{word:log.record.uid}", "rule %{word:captured}\ninvalid ["}) {
            assertThrows(IllegalArgumentException.class, () -> compile("message", rules, ""));
        }
        assertThrows(IllegalArgumentException.class, () -> compile("message", "x %{loop}", "loop %{loop}"));
    }

    private static LogPipeline.Transform compile(String source, String rules, String helpers) {
        var spec = Map.of("type", "grok", "source", source, "grok", Map.of("matchRules", rules, "supportRules", helpers));
        var processor = JsonUtil.fromJson(JsonUtil.toJson(spec), LogPipelineProcessor.class);
        return processor.compile(reference -> Map.of());
    }

    private static LogRecord run(LogPipeline.Transform transform, LogRecord record) {
        return transform.apply(record, EnumSet.noneOf(LogFieldRemapper.class), ignored -> null);
    }

    private static LogRecord message(String text) {
        return LogRecord.newBuilder().setBody(AnyValue.newBuilder().setStringValue(text)).build();
    }

    private static AnyValue field(LogRecord record, String name) {
        return LogAttributeParser.find(record.getAttributesList(), name);
    }
}
