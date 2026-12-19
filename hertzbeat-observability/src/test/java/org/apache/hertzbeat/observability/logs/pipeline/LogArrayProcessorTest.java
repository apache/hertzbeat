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
import io.opentelemetry.proto.common.v1.ArrayValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.common.v1.KeyValueList;
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.util.List;
import java.util.stream.IntStream;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.junit.jupiter.api.Test;

class LogArrayProcessorTest {
    private static final AnyValue ID = number(9007199254740993L);
    private static final AnyValue FIRST = obj("name", str("paid"), "identity", obj("id", ID));
    private static final AnyValue SECOND = obj("name", str("paid"), "identity", obj("id", number(3)));
    private final LogRecord order = LogRecord.newBuilder().addAttributes(kv("receipt", obj("entries", array(FIRST, SECOND))))
            .addAttributes(kv("base", number(9007199254740992L))).build();

    @Test
    void selectsOnlyTheFirstMatchEvenWhenItsValueIsMissingAndCountsTypedArrays() {
        assertEquals(ID, field(run(order, "select", "receipt.entries", "first", ",\"filter\":\"name:paid\",\"valueToExtract\":\"identity.id\""), "first"));
        assertEquals(number(2), field(run(order, "length", "receipt.entries", "size", ""), "size"));
        var missing = order.toBuilder().setAttributes(0, kv("receipt", obj("entries", array(obj("name", str("paid")), FIRST)))).build();
        assertEquals(missing, run(missing, "select", "receipt.entries", "first", ",\"filter\":\"name:paid\",\"valueToExtract\":\"identity.id\""));
        assertEquals(order, run(order, "length", "absent", "size", ""));
        assertEquals(order, run(order, "length", "base", "size", ""));
    }

    @Test
    void selectsElementsWithSpacedFiltersAndDigitLeadingKeys() {
        var line = obj("2xx", AnyValue.newBuilder().setBoolValue(true).build(), "id", ID);
        var record = LogRecord.newBuilder().addAttributes(kv("lines", array(line))).build();
        var selected = apply(record, """
                {"type":"array","operation":"select","source":"lines","target":"matched",
                "filter":"2xx : true","valueToExtract":"id"}
                """);
        assertEquals(ID, field(selected, "matched"));
    }

    @Test
    void appendsOrCreatesAndRemovesOnlyTheSuccessfullyConsumedSource() {
        var original = order.toBuilder().addAttributes(kv("in", obj("id", ID))).build();
        var result = run(original, "append", "in.id", "receipt.entries", "");
        assertEquals(array(FIRST, SECOND, ID), field(result, "receipt.entries"));
        assertNull(field(result, "in.id"));
        assertEquals(original, run(original, "append", "in.id", "base", ""));
        var created = run(original, "append", "in.id", "new.ids", ",\"preserveSource\":true");
        assertEquals(array(ID), field(created, "new.ids"));
        assertEquals(ID, field(created, "in.id"));
    }

    @Test
    void keyValueMergesEntriesInOrderSkipsMissingAndProtectsGovernedKeys() {
        var input = order.toBuilder().addAttributes(kv("paid", str("old"))).addAttributes(kv("projections", array(FIRST, SECOND,
                obj("name", str("hertzbeat.workspace.id"), "identity", obj("id", ID)), obj("name", str("absent"))))).build();
        String keys = ",\"keyToExtract\":\"name\",\"valueToExtract\":\"identity.id\"";
        assertEquals(input, run(input, "key-value", "projections", null, keys));
        var updated = run(input, "key-value", "projections", null, keys + ",\"overrideTarget\":true");
        assertEquals(number(3), field(updated, "paid"));
        assertNull(field(updated, "hertzbeat.workspace.id"));
        assertNull(field(updated, "absent"));
        var grouped = run(input, "key-value", "projections", "receipt.index", keys);
        assertEquals(ID, field(grouped, "receipt.index.paid"));
    }

    @Test
    void mapsInOrderWithTypedParentAndElementInputsAndSupportsCategory() {
        var mapped = apply(order, """
                {"type":"array_map","source":"receipt.entries","target":"result","processors":[
                {"type":"remapper","source":"$sourceElem.identity.id","target":"$targetElem.id","preserveSource":true},
                {"type":"arithmetic","expression":"$sourceElem.identity.id - base","target":"$targetElem.delta"},
                {"type":"string_builder","template":"%{$sourceElem.name}/%{base}","target":"$targetElem.label"},
                {"type":"category","target":"$targetElem.state","categories":[
                {"name":"first","query":"@$sourceElem.identity.id:9007199254740993"},{"name":"rest","query":"*"}]}]}
                """);
        assertEquals(field(order, "receipt.entries"), field(mapped, "receipt.entries"));
        var elements = field(mapped, "result").getArrayValue();
        assertEquals(obj("id", ID, "delta", number(1), "label", str("paid/9007199254740992"), "state", str("first")), elements.getValues(0));
        assertEquals(str("rest"), LogAttributeParser.find(elements.getValues(1).getKvlistValue().getValuesList(), "state"));
    }

    @Test
    void boundsElementProcessingAndPreservesUntouchedTargetPositions() {
        var ids = IntStream.range(0, 52).mapToObj(i -> number(i)).toArray(AnyValue[]::new);
        var record = order.toBuilder().addAttributes(kv("ids", array(ids))).build();
        var mapped = apply(record, """
                {"type":"array_map","source":"ids","target":"ids","processors":[
                {"type":"arithmetic","expression":"$sourceElem + 1","target":"$targetElem"}]}
                """);
        var values = field(mapped, "ids").getArrayValue();
        assertEquals(52, values.getValuesCount());
        assertEquals(number(50), values.getValues(49));
        assertEquals(number(50), values.getValues(50));
        var separate = apply(record, """
                {"type":"array_map","source":"ids","target":"new","preserveSource":false,
                 "processors":[{"type":"remapper","source":"$sourceElem","target":"$targetElem"}]}
                """);
        assertNull(field(separate, "ids"));
        assertEquals(50, field(separate, "new").getArrayValue().getValuesCount());
    }

    @Test
    void validatesOperationSpecificOptionsAndMapTargetScopes() {
        assertThrows(IllegalArgumentException.class, () -> run(order, "unknown", "receipt.entries", "n", ""));
        assertThrows(IllegalArgumentException.class, () -> run(order, "length", "receipt.entries", "n", ",\"filter\":\"name:paid\""));
        assertThrows(IllegalArgumentException.class, () -> apply(order, """
                {"type":"array_map","source":"receipt.entries","target":"out","processors":[
                {"type":"remapper","source":"$sourceElem","target":"overwrite.parent"}]}
                """));
    }

    @Test
    void retainsSourceWhenNoElementStepCanWriteAnExistingTarget() {
        var input = order.toBuilder().addAttributes(kv("saved", array(str("unrelated")))).build();
        assertEquals(input, apply(input, """
                {"type":"array_map","source":"receipt.entries","target":"saved","preserveSource":false,
                 "processors":[{"type":"remapper","source":"$sourceElem.missing","target":"$targetElem.new"}]}
                """));
    }

    @Test
    void readsOrderedElementFallbacksAndMovesOnlyTheSelectedValueInPlace() {
        var result = apply(order, """
                {"type":"array_map","source":"receipt.entries","target":"receipt.entries","processors":[
                 {"type":"remapper","source":"$sourceElem.missing","fallbackSources":["$sourceElem.identity.id","base"],
                  "target":"$targetElem.chosen"}]}
                """);
        var first = field(result, "receipt.entries").getArrayValue().getValues(0);
        assertEquals(ID, LogArrayAttributes.get(first, "chosen"));
        assertNull(LogArrayAttributes.get(first, "identity.id"));
        assertEquals(number(9007199254740992L), field(result, "base"));
    }

    @Test
    void keepsParentNamesLiteralAndAcceptsFullLengthElementTemplates() {
        String prefix = "x".repeat(2042);
        var record = order.toBuilder().addAttributes(kv("v", str("!"))).build();
        var step = java.util.Map.of("type", "string_builder", "template", prefix + "%{v}", "target", "$targetElem");
        var config = java.util.Map.of("type", "array_map", "source", "receipt.entries", "target", "saved", "processors", List.of(step));
        // The template is legal. Its result exceeds the renderer limit, so it leaves the log intact.
        assertEquals(record, apply(record, JsonUtil.toJson(config)));
    }

    private static LogRecord run(LogRecord record, String op, String source, String target, String options) {
        return apply(record, "{\"type\":\"array\",\"operation\":\"" + op + "\",\"source\":\"" + source + "\""
                + (target == null ? "" : ",\"target\":\"" + target + "\"") + options + "}");
    }

    private static LogRecord apply(LogRecord record, String json) {
        var transform = JsonUtil.fromJson(json, LogPipelineProcessor.class).compile(reference -> {
            throw new AssertionError("Array operations do not read reference tables");
        });
        return transform.apply(record, java.util.EnumSet.noneOf(LogFieldRemapper.class),
                unused -> { throw new AssertionError("Array operations use typed OTLP attributes"); });
    }

    private static AnyValue field(LogRecord record, String name) { return LogAttributeParser.find(record.getAttributesList(), name); }

    private static KeyValue kv(String k, AnyValue v) { return KeyValue.newBuilder().setKey(k).setValue(v).build(); }

    private static AnyValue str(String v) { return AnyValue.newBuilder().setStringValue(v).build(); }

    private static AnyValue number(long n) { return AnyValue.newBuilder().setIntValue(n).build(); }

    private static AnyValue array(AnyValue... values) { return AnyValue.newBuilder().setArrayValue(ArrayValue.newBuilder().addAllValues(List.of(values))).build(); }

    private static AnyValue obj(Object... pairs) {
        var object = KeyValueList.newBuilder();
        for (int i = 0; i < pairs.length; i += 2) object.addValues(kv((String) pairs[i], (AnyValue) pairs[i + 1]));
        return AnyValue.newBuilder().setKvlistValue(object).build();
    }
}
