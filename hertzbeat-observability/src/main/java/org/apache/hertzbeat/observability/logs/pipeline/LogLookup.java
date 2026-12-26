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

import com.fasterxml.jackson.annotation.JsonInclude;
import io.opentelemetry.proto.common.v1.AnyValue;
import java.io.IOException;
import java.io.StringReader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Function;
import org.apache.commons.csv.CSVFormat;
import org.apache.hertzbeat.common.observability.query.MetricReferenceJoin;

/** Maps an exact scalar key to a string from inline CSV or the current workspace's reference table. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record LogLookup(String csv, Reference reference, String defaultValue) {
    static final int MAX_INLINE_BYTES = 100 * 1024;

    /** Selects one value column using the table's unique primary key. */
    public record Reference(String table, String column) {
        public Reference {
            if (!MetricReferenceJoin.validTable(table) || !MetricReferenceJoin.validTag(column)) {
                throw new IllegalArgumentException("Invalid lookup reference");
            }
        }
    }

    /** Supplies an immutable mapping from one workspace and table revision. */
    public interface Tables {
        void validate(String workspace, Reference reference);

        Map<String, String> column(String workspace, Reference reference);
    }

    int inlineBytes() {
        if (csv == null) {
            return 0;
        }
        return csv.length() > MAX_INLINE_BYTES ? MAX_INLINE_BYTES + 1 : csv.getBytes(StandardCharsets.UTF_8).length;
    }

    LogPipeline.Transform compile(LogPipelineProcessor processor, Function<Reference, Map<String, String>> tables) {
        LogArrayAttributes.check(processor.source());
        LogArrayAttributes.check(processor.target());
        if ((csv == null) == (reference == null) || (defaultValue != null && defaultValue.length() > 4096)) {
            throw new IllegalArgumentException("Expected one lookup mapping");
        }
        var inline = csv == null ? null : parse(csv);
        return (record, assigned, project) -> {
            var input = LogAttributeParser.find(record.getAttributesList(), processor.source());
            if (input == null) {
                return record;
            }
            var key = LogPipelineProcessor.convert(input, "string");
            if (!key.hasStringValue()) {
                return record;
            }
            var values = inline == null ? tables.apply(reference) : inline;
            String mapped = values.getOrDefault(key.getStringValue(), defaultValue);
            if (mapped == null) {
                return record;
            }
            var attributes = LogArrayAttributes.object(record.getAttributesList());
            var output = LogArrayAttributes.put(attributes, processor.target(), AnyValue.newBuilder().setStringValue(mapped).build());
            return LogArrayAttributes.record(record, attributes, output);
        };
    }

    private static Map<String, String> parse(String csv) {
        String text = csv.startsWith("\uFEFF") ? csv.substring(1) : csv;
        var values = new HashMap<String, String>();
        try (var rows = CSVFormat.RFC4180.parse(new StringReader(text))) {
            for (var row : rows) {
                if (row.size() != 2 || row.get(0).isEmpty() || values.putIfAbsent(row.get(0), row.get(1)) != null) {
                    throw new IllegalArgumentException("Expected two CSV columns and unique lookup keys");
                }
            }
        } catch (IOException | UncheckedIOException invalid) {
            throw new IllegalArgumentException("Invalid lookup CSV", invalid);
        }
        if (values.isEmpty()) {
            throw new IllegalArgumentException("Empty lookup table");
        }
        return Map.copyOf(values);
    }
}
