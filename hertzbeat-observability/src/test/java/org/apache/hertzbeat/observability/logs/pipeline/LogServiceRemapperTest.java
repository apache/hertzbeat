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

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import io.opentelemetry.proto.resource.v1.Resource;
import java.util.ArrayList;
import java.util.List;
import org.apache.hertzbeat.observability.ingestion.adapter.OtlpLogProtocolAdapter;
import org.junit.jupiter.api.Test;

class LogServiceRemapperTest {
    private static KeyValue text(String key, String value) {
        return KeyValue.newBuilder().setKey(key).setValue(AnyValue.newBuilder().setStringValue(value)).build();
    }

    private static LogRecord row(KeyValue... fields) {
        return LogRecord.newBuilder().addAllAttributes(List.of(fields)).build();
    }

    private static LogPipelineProcessor service(String source, String... fallbacks) {
        return new LogPipelineProcessor("service_remapper", source, null, null, false, false, List.of(fallbacks));
    }

    @Test
    void partitionsMixedServicesInInputOrderAndProjectsTheNewResourceForTheNextFilter() {
        var original = Resource.newBuilder().addAttributes(text("service.name", "collector"))
                .addAttributes(text("hertzbeat.workspace_id", "blue")).addAttributes(text("hertzbeat.entity_id", "71"));
        var number = KeyValue.newBuilder().setKey("app").setValue(AnyValue.newBuilder().setIntValue(42)).build();
        var scope = ScopeLogs.newBuilder().setSchemaUrl("scope-schema")
                .addLogRecords(row(text("app", "orders"), text("fallback", "inventory"), text("late", "other")))
                .addLogRecords(row(number, text("fallback", "inventory")))
                .addLogRecords(row(text("app", "orders")))
                .addLogRecords(row(text("app", "collector"), text("late", "ignored")))
                .addLogRecords(row(text("app", "  "), text("late", "inventory")))
                .addLogRecords(row(number));
        var input = ExportLogsServiceRequest.newBuilder().addResourceLogs(ResourceLogs.newBuilder()
                .setSchemaUrl("resource-schema").setResource(original).addScopeLogs(scope)
                .addScopeLogs(ScopeLogs.newBuilder().setSchemaUrl("empty-scope")))
                .addResourceLogs(ResourceLogs.newBuilder().setSchemaUrl("empty-resource")).build();
        var policies = List.of(new LogPipeline("choose", "*", true, List.of(service("app", "fallback"))),
                new LogPipeline("after", "service:orders", true, List.of(new LogPipelineProcessor(
                        "remapper", "app", "selected", null, true, false))),
                new LogPipeline("later", "*", true, List.of(service("late"))));
        var result = LogPipeline.run(LogPipeline.compile(policies), input, new OtlpLogProtocolAdapter(null, null, null));
        assertEquals(List.of(new LogPipeline.Step("choose", true, 6, 3), new LogPipeline.Step("after", true, 2, 2),
                new LogPipeline.Step("later", true, 6, 1)), result.steps());
        var names = new ArrayList<String>();
        for (var group : result.output().getResourceLogsList()) {
            for (var block : group.getScopeLogsList()) {
                for (var record : block.getLogRecordsList()) {
                    String name = group.getResource().getAttributesList().stream().filter(k -> k.getKey().equals("service.name"))
                            .findFirst().orElseThrow().getValue().getStringValue();
                    names.add(name);
                    assertEquals("orders".equals(name), record.getAttributesList().stream().anyMatch(k -> k.getKey().equals("selected")));
                    assertEquals("scope-schema", block.getSchemaUrl());
                    assertEquals("resource-schema", group.getSchemaUrl());
                    assertTrue(group.getResource().getAttributesList().contains(text("hertzbeat.workspace_id", "blue")));
                    if (!"collector".equals(name)) {
                        assertFalse(group.getResource().getAttributesList().contains(text("hertzbeat.entity_id", "71")));
                    }
                }
            }
        }
        assertEquals(List.of("orders", "inventory", "orders", "collector", "inventory", "collector"), names);
        assertEquals("empty-resource", result.output().getResourceLogsList().getLast().getSchemaUrl());
        assertEquals("empty-scope", result.output().getResourceLogsList().stream().flatMap(r -> r.getScopeLogsList().stream())
                .toList().getLast().getSchemaUrl());
        assertEquals(original.build(), input.getResourceLogs(0).getResource());
    }

    @Test
    void rejectsFormatAndManagedOrDuplicateFallbacks() {
        assertThrows(IllegalArgumentException.class, () -> service("first", "hertzbeat.workspace_id").validate());
        assertThrows(IllegalArgumentException.class, () -> service("first", "first").validate());
        assertThrows(IllegalArgumentException.class, () -> new LogPipelineProcessor(
                "service_remapper", "app", null, "hex", false, false).validate());
    }
}
