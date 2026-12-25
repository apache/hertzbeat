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

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.google.protobuf.InvalidProtocolBufferException;
import com.google.protobuf.util.JsonFormat;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import java.io.IOException;
import java.util.HexFormat;
import java.util.Set;
import org.apache.hertzbeat.observability.ingestion.util.OtlpJsonIdNormalizer;

/** OTLP JSON uses hexadecimal trace/span IDs and decimal strings for 64-bit integers. */
final class LogPipelineSample {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Set<String> IDS = Set.of("traceId", "spanId");

    private LogPipelineSample() { }

    static ExportLogsServiceRequest parse(String sample) throws InvalidProtocolBufferException {
        if (sample == null || sample.isBlank() || sample.length() > 262144) {
            throw new InvalidProtocolBufferException("Invalid log sample size");
        }
        var batch = ExportLogsServiceRequest.newBuilder();
        try {
            var json = JSON.readTree(sample);
            OtlpJsonIdNormalizer.normalize(json, IDS);
            JsonFormat.parser().merge(JSON.writeValueAsString(json), batch);
        } catch (IOException invalid) {
            throw new InvalidProtocolBufferException(invalid);
        }
        long count = batch.getResourceLogsList().stream().flatMap(resource -> resource.getScopeLogsList().stream())
                .mapToLong(scope -> scope.getLogRecordsCount()).sum();
        if (count < 1 || count > 32) {
            throw new InvalidProtocolBufferException("Expected one to 32 sample logs");
        }
        return batch.build();
    }

    static String print(ExportLogsServiceRequest output) {
        try {
            var root = JSON.readTree(JsonFormat.printer().print(output));
            for (var resource : root.path("resourceLogs")) {
                for (var scope : resource.path("scopeLogs")) {
                    for (var record : scope.path("logRecords")) {
                        for (var id : IDS) {
                            if (record.has(id)) {
                                ((ObjectNode) record).put(id, HexFormat.of().formatHex(record.get(id).binaryValue()));
                            }
                        }
                    }
                }
            }
            return JSON.writerWithDefaultPrettyPrinter().writeValueAsString(root);
        } catch (IOException failed) {
            throw new IllegalStateException("Could not encode typed sample", failed);
        }
    }
}
