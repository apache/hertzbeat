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

package org.apache.hertzbeat.warehouse.store.history.tsdb.greptime;

import com.google.protobuf.ByteString;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.ArrayValue;
import io.opentelemetry.proto.common.v1.InstrumentationScope;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.common.v1.KeyValueList;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import io.opentelemetry.proto.resource.v1.Resource;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.apache.hertzbeat.common.entity.log.LogEntry;

/** Encode warehouse queue entries with the same OTLP data model as external log ingestion. */
final class GreptimeLogExport {
    private GreptimeLogExport() { }

    static byte[] encode(List<LogEntry> entries) {
        var request = ExportLogsServiceRequest.newBuilder();
        for (LogEntry entry : entries) {
            var record = LogRecord.newBuilder()
                    .setTimeUnixNano(Objects.requireNonNullElse(entry.getTimeUnixNano(), 0L))
                    .setObservedTimeUnixNano(Objects.requireNonNullElse(entry.getObservedTimeUnixNano(), 0L))
                    .setSeverityNumberValue(Objects.requireNonNullElse(entry.getSeverityNumber(), 0))
                    .setSeverityText(Objects.toString(entry.getSeverityText(), ""))
                    .setEventName(Objects.toString(entry.getEventName(), ""))
                    .setFlags(Objects.requireNonNullElse(entry.getTraceFlags(), 0))
                    .setDroppedAttributesCount(Objects.requireNonNullElse(entry.getDroppedAttributesCount(), 0))
                    .addAllAttributes(attributes(entry.getAttributes()));
            if (entry.getBody() != null) record.setBody(value(entry.getBody()));
            if (entry.getTraceId() != null) record.setTraceId(id(entry.getTraceId(), 16));
            if (entry.getSpanId() != null) record.setSpanId(id(entry.getSpanId(), 8));
            var scope = ScopeLogs.newBuilder().addLogRecords(record).setSchemaUrl(Objects.toString(entry.getScopeSchemaUrl(), ""));
            var source = entry.getInstrumentationScope();
            if (source != null) {
                scope.setScope(InstrumentationScope.newBuilder().setName(Objects.toString(source.getName(), ""))
                        .setVersion(Objects.toString(source.getVersion(), "")).addAllAttributes(attributes(source.getAttributes()))
                        .setDroppedAttributesCount(Objects.requireNonNullElse(source.getDroppedAttributesCount(), 0)));
            }
            request.addResourceLogs(ResourceLogs.newBuilder().addScopeLogs(scope)
                    .setResource(Resource.newBuilder().addAllAttributes(attributes(entry.getResource())))
                    .setSchemaUrl(Objects.toString(entry.getResourceSchemaUrl(), "")));
        }
        return request.build().toByteArray();
    }

    private static ByteString id(String hex, int bytes) {
        if (hex.isEmpty()) return ByteString.EMPTY;
        if (hex.length() != bytes * 2) throw new IllegalArgumentException("Invalid OTLP ID length");
        return ByteString.copyFrom(HexFormat.of().parseHex(hex));
    }

    private static List<KeyValue> attributes(Map<?, ?> map) {
        if (map == null) return List.of();
        return map.entrySet().stream().map(entry -> KeyValue.newBuilder().setKey((String) entry.getKey())
                .setValue(value(entry.getValue())).build()).toList();
    }

    private static AnyValue value(Object input) {
        var builder = AnyValue.newBuilder();
        switch (input) {
            case null -> { }
            case byte[] bytes -> builder.setBytesValue(ByteString.copyFrom(bytes));
            case Boolean flag -> builder.setBoolValue(flag);
            case Float number -> builder.setDoubleValue(number);
            case Double number -> builder.setDoubleValue(number);
            case Number number -> builder.setIntValue(new java.math.BigDecimal(number.toString()).longValueExact());
            case CharSequence string -> builder.setStringValue(string.toString());
            case Map<?, ?> map -> builder.setKvlistValue(KeyValueList.newBuilder().addAllValues(attributes(map)));
            case Iterable<?> items -> {
                var array = ArrayValue.newBuilder();
                items.forEach(item -> array.addValues(value(item)));
                builder.setArrayValue(array);
            }
            default -> throw new IllegalArgumentException("Unsupported OTLP value type " + input.getClass().getName());
        }
        return builder.build();
    }
}
