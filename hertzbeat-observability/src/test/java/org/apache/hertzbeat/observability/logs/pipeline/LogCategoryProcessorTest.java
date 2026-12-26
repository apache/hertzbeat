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
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.ingestion.adapter.OtlpLogProtocolAdapter;
import org.junit.jupiter.api.Test;

class LogCategoryProcessorTest {
    @Test
    void usesTheFirstMatchingCategoryAfterServiceAndAttributeRemapping() {
        var service = new LogPipelineProcessor("service_remapper", "producer", null, null, false, false);
        var copy = new LogPipelineProcessor("remapper", "code", "copied", null, true, true);
        var selected = category(List.of(entry("checkout", "service:checkout AND @copied:200"), entry("other", "@code:*")));
        var fallbackFirst = category(List.of(entry("other", "@code:*"), entry("checkout", "service:checkout")));
        var input = record(true);
        assertEquals("checkout", apply(input, List.of(service, copy, selected)));
        assertEquals("other", apply(input, List.of(service, copy, fallbackFirst)));
        assertEquals("prior", apply(record(false), List.of(selected)));
        assertEquals("prior", LogAttributeParser.find(input.getAttributesList(), "result").getStringValue());
    }

    @Test
    void rejectsDuplicateNamesInvalidQueriesAndEmptyDefinitionsWhenCompiling() {
        var duplicates = List.of(entry("same", "*"), entry("same", "@code:200"));
        for (var categories : List.of(duplicates, List.of(entry("name", "@code:")), List.of(entry(" ", "*")), List.<Map<String, String>>of())) {
            assertThrows(IllegalArgumentException.class, () -> rules(List.of(category(categories))));
        }
    }

    private static Map<String, String> entry(String name, String query) {
        return Map.of("name", name, "query", query);
    }

    private static LogPipelineProcessor category(List<Map<String, String>> categories) {
        return JsonUtil.fromJson(JsonUtil.toJson(Map.of("type", "category", "target", "result", "categories", categories)), LogPipelineProcessor.class);
    }

    private static LogRecord record(boolean includeCode) {
        var builder = LogRecord.newBuilder().addAttributes(text("result", "prior")).addAttributes(text("producer", "checkout"));
        if (includeCode) {
            builder.addAttributes(KeyValue.newBuilder().setKey("code").setValue(AnyValue.newBuilder().setIntValue(200)));
        }
        return builder.build();
    }

    private static KeyValue text(String key, String value) {
        return KeyValue.newBuilder().setKey(key).setValue(AnyValue.newBuilder().setStringValue(value)).build();
    }

    private static List<LogPipeline.Rule> rules(List<LogPipelineProcessor> processors) {
        return LogPipeline.compile(List.of(new LogPipeline("classify", "*", true, processors)));
    }

    private static String apply(LogRecord input, List<LogPipelineProcessor> processors) {
        var batch = ExportLogsServiceRequest.newBuilder().addResourceLogs(ResourceLogs.newBuilder()
                .addScopeLogs(ScopeLogs.newBuilder().addLogRecords(input))).build();
        var output = LogPipeline.run(rules(processors), batch, new OtlpLogProtocolAdapter(null, null, null)).output();
        var log = output.getResourceLogs(0).getScopeLogs(0).getLogRecords(0);
        return LogAttributeParser.find(log.getAttributesList(), "result").getStringValue();
    }
}
