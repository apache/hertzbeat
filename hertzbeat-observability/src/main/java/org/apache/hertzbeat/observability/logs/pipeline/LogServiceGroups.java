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

import static org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes.SERVICE_NAME;

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import java.util.HashMap;
import java.util.Map;
import org.apache.hertzbeat.observability.ingestion.enricher.OtlpEntityIdentityResolver;

/** A log record's official service is an OTLP resource attribute. Split adjacent runs without reordering records. */
final class LogServiceGroups {
    private final ResourceLogs original;
    private final ExportLogsServiceRequest.Builder output;
    private final Map<String, ResourceLogs> services = new HashMap<>();
    private ResourceLogs previous;
    private ResourceLogs.Builder group;
    private ScopeLogs.Builder block;
    private int scopeIndex = -1;

    LogServiceGroups(ResourceLogs original, ExportLogsServiceRequest.Builder output) {
        this.original = original;
        this.output = output;
    }

    ResourceLogs original() {
        return original;
    }

    static String select(LogRecord log, LogPipelineProcessor processor) {
        String selected = serviceAttribute(log, processor.source());
        if (selected == null && processor.fallbackSources() != null) {
            for (String key : processor.fallbackSources()) {
                selected = serviceAttribute(log, key);
                if (selected != null) {
                    break;
                }
            }
        }
        return selected;
    }

    private static String serviceAttribute(LogRecord log, String key) {
        for (int i = log.getAttributesCount() - 1; i >= 0; i--) {
            var attr = log.getAttributes(i);
            if (attr.getKey().equals(key)) {
                String name = attr.getValue().getStringValue().strip();
                return name.isEmpty() || name.codePoints().anyMatch(Character::isISOControl) ? null : name;
            }
        }
        return null;
    }

    ResourceLogs forService(String name) {
        return services.computeIfAbsent(name, this::remap);
    }

    private ResourceLogs remap(String name) {
        var resource = original.getResource();
        var identifiers = resource.getAttributesList().stream().filter(a -> isServiceKey(a.getKey())).toList();
        if (identifiers.size() == 1 && SERVICE_NAME.equals(identifiers.getFirst().getKey())
                && name.equals(identifiers.getFirst().getValue().getStringValue())) {
            return original;
        }
        var clean = OtlpEntityIdentityResolver.withoutServerOwnedEntityAttributes(resource);
        var updated = clean.toBuilder().clearAttributes();
        clean.getAttributesList().stream().filter(a -> !isServiceKey(a.getKey())).forEach(updated::addAttributes);
        updated.addAttributes(KeyValue.newBuilder().setKey(SERVICE_NAME).setValue(AnyValue.newBuilder().setStringValue(name)));
        return original.toBuilder().clearScopeLogs().setResource(updated).build();
    }

    private static boolean isServiceKey(String key) {
        return SERVICE_NAME.equals(key) || "service_name".equals(key);
    }

    void append(ResourceLogs resource, int index, LogRecord record) {
        if (resource != previous) {
            output.addResourceLogs(resource.toBuilder().clearScopeLogs());
            group = output.getResourceLogsBuilder(output.getResourceLogsCount() - 1);
            scopeIndex = -1;
            previous = resource;
        }
        if (index != scopeIndex) {
            group.addScopeLogs(original.getScopeLogs(index).toBuilder().clearLogRecords());
            block = group.getScopeLogsBuilder(group.getScopeLogsCount() - 1);
            scopeIndex = index;
        }
        if (record != null) {
            block.addLogRecords(record);
        }
    }
}
