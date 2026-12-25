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
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.common.v1.KeyValueList;
import io.opentelemetry.proto.logs.v1.LogRecord;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import org.junit.jupiter.api.Test;

class LogAttributeParserTest {

    @Test
    void parsesUnpaddedBase64TruncatedHexAndExactInteger() {
        var decimal = decode("hex_integer", "20000000000001");
        assertEquals(9007199254740993L, decimal.getAttributes(1).getValue().getIntValue());
        assertEquals("20000000000001", decimal.getAttributes(0).getValue().getStringValue());
        assertEquals("café", decode("base64", "Y2Fmw6k").getAttributes(1).getValue().getStringValue());
        assertEquals("abc", decode("base64", "YWJjZ").getAttributes(1).getValue().getStringValue());
        assertEquals("ab", decode("hex_utf8", "6162a").getAttributes(1).getValue().getStringValue());
        assertEquals(1, decode("hex_utf8", "6162g").getAttributesCount());
        assertEquals(1, decode("hex_utf8", "ff").getAttributesCount());
        assertEquals(1, decode("hex_integer", "8000000000000000").getAttributesCount());
        assertEquals(1, decode("base64", "YWJj!").getAttributesCount());
        assertEquals(1, decode("base64", "YWI=X").getAttributesCount());
    }

    @Test
    void retainsThePriorTargetOnFailureAndRedactsDerivedText() {
        var source = LogRecord.newBuilder().addAttributes(pair("in", text("invalid format")))
                .addAttributes(pair("out", text("retained"))).build();
        var parser = new LogPipelineProcessor("decoder", "in", "out", "base64", false, false);
        assertSame(source, parser.applyAttribute(source));
        String example = Base64.getEncoder().encodeToString("password=example".getBytes(StandardCharsets.UTF_8));
        var result = parser.applyAttribute(source.toBuilder().setAttributes(0, pair("in", text(example))).build());
        assertEquals("password=[REDACTED]", result.getAttributes(1).getValue().getStringValue());
        assertEquals(2, result.getAttributesCount());
    }

    @Test
    void parsesNestedAndFallbackUrlsWithRepeatedParameters() {
        var data = AnyValue.newBuilder().setKvlistValue(KeyValueList.newBuilder().addValues(pair("url",
                text("https://example.org/v1/a%2Fb?id=1&id=2&message=a+b&empty=&token=demo#totals")))).build();
        var source = LogRecord.newBuilder().addAttributes(pair("http", data)).addAttributes(pair("first", text("missing url"))).build();
        var parser = new LogPipelineProcessor("url", "first", "result", null, false, false, List.of("http.url"));
        parser.validate();
        var record = parser.applyAttribute(source);
        var result = record.getAttributes(2).getValue();
        assertEquals(443, field(result, "port").getIntValue());
        assertEquals("https", field(result, "scheme").getStringValue());
        assertEquals("example.org", field(result, "host").getStringValue());
        assertEquals("/v1/a%2Fb", field(result, "path").getStringValue());
        assertEquals("totals", field(result, "fragment").getStringValue());
        var query = field(result, "queryString");
        assertEquals(List.of(text("1"), text("2")), field(query, "id").getArrayValue().getValuesList());
        assertEquals("a b", field(query, "message").getStringValue());
        assertEquals("", field(query, "empty").getStringValue());
        assertEquals("[REDACTED]", field(query, "token").getStringValue());
        var literal = source.toBuilder().addAttributes(pair("http.url", text("/health"))).build();
        var relative = parser.applyAttribute(literal).getAttributes(3).getValue();
        assertEquals(List.of(pair("path", text("/health"))), relative.getKvlistValue().getValuesList());
    }

    @Test
    void rejectsUnknownEncodingsAndProtectedTargets() {
        assertThrows(IllegalArgumentException.class, () -> new LogPipelineProcessor("decoder", "in", "out", "unknown", false, false).validate());
        assertThrows(IllegalArgumentException.class, () -> new LogPipelineProcessor("url", "in", "log.record.uid", null, false, false).validate());
        assertThrows(IllegalArgumentException.class, () -> new LogPipelineProcessor("url", "in", "out", null, false, false, List.of("in")).validate());
    }

    private static LogRecord decode(String format, String input) {
        var processor = new LogPipelineProcessor("decoder", "in", "out", format, false, false);
        processor.validate();
        return processor.applyAttribute(LogRecord.newBuilder().addAttributes(pair("in", text(input))).build());
    }

    private static AnyValue field(AnyValue object, String name) {
        return object.getKvlistValue().getValuesList().stream().filter(kv -> name.equals(kv.getKey())).findFirst().orElseThrow().getValue();
    }

    private static AnyValue text(String value) {
        return AnyValue.newBuilder().setStringValue(value).build();
    }

    private static KeyValue pair(String key, AnyValue value) {
        return KeyValue.newBuilder().setKey(key).setValue(value).build();
    }
}
