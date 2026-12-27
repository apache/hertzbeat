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

package org.apache.hertzbeat.observability.logs.archive;

import com.google.protobuf.util.JsonFormat;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.zip.GZIPOutputStream;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.observability.ingestion.enricher.OtlpCorrelationEnricher;

/** Partitions typed OTLP envelopes while preserving resource and scope boundaries and repeated records. */
final class LogArchiveBatch {
    private static final DateTimeFormatter HOUR = DateTimeFormatter.ofPattern("'dt='uuuu-MM-dd'/hour='HH", Locale.ROOT)
            .withZone(ZoneOffset.UTC);
    private static final JsonFormat.Printer JSON = JsonFormat.printer().omittingInsignificantWhitespace();

    record Partition(String rule, String hour) { }

    private LogArchiveBatch() { }

    static Map<Partition, ExportLogsServiceRequest> select(ExportLogsServiceRequest request, List<LogEntry> entries,
                                                          List<LogArchiveRule.Compiled> rules) {
        var views = entries.iterator();
        var batches = new LinkedHashMap<Partition, ExportLogsServiceRequest.Builder>();
        for (var resource : request.getResourceLogsList()) {
            var resources = new LinkedHashMap<Partition, ResourceLogs.Builder>();
            for (var scope : resource.getScopeLogsList()) {
                var scopes = new LinkedHashMap<Partition, ScopeLogs.Builder>();
                for (var record : scope.getLogRecordsList()) {
                    var entry = views.next();
                    for (var rule : rules) {
                        if (rule.matches().test(entry)) {
                            var key = new Partition(rule.name(), hour(record));
                            scopes.computeIfAbsent(key, k -> scope.toBuilder().clearLogRecords()).addLogRecords(record);
                            break;
                        }
                    }
                }
                scopes.forEach((key, group) -> resources.computeIfAbsent(key, k -> resource.toBuilder().clearScopeLogs())
                        .addScopeLogs(group));
            }
            resources.forEach((key, group) -> batches.computeIfAbsent(key, k -> request.toBuilder().clearResourceLogs())
                    .addResourceLogs(group));
        }
        var result = new LinkedHashMap<Partition, ExportLogsServiceRequest>();
        batches.forEach((key, value) -> result.put(key, value.build()));
        return result;
    }

    private static String hour(LogRecord record) {
        long timestamp = record.getTimeUnixNano() == 0 ? record.getObservedTimeUnixNano() : record.getTimeUnixNano();
        return timestamp == 0 ? "dt=unknown/hour=unknown"
                : hour(Instant.ofEpochSecond(Long.divideUnsigned(timestamp, 1_000_000_000L)));
    }

    static String hour(Instant timestamp) {
        return HOUR.format(timestamp);
    }

    /** The first successful write retains its ingest ID. A receiver mints a new one on each transport attempt. */
    static String identity(ExportLogsServiceRequest batch) {
        var stable = batch.toBuilder();
        for (var resource : stable.getResourceLogsBuilderList()) {
            for (var scope : resource.getScopeLogsBuilderList()) {
                for (var record : scope.getLogRecordsBuilderList()) {
                    var attributes = record.getAttributesList().stream()
                            .filter(a -> !a.getKey().equals(OtlpCorrelationEnricher.INGEST_ID_ATTRIBUTE)).toList();
                    record.clearAttributes().addAllAttributes(attributes);
                }
            }
        }
        return DigestUtils.sha256Hex(stable.build().toByteArray());
    }

    static byte[] gzip(ExportLogsServiceRequest batch) {
        var bytes = new ByteArrayOutputStream();
        try (var gzip = new GZIPOutputStream(bytes);
             var writer = new OutputStreamWriter(gzip, StandardCharsets.UTF_8)) {
            JSON.appendTo(batch, writer);
        } catch (IOException ex) {
            throw new UncheckedIOException(ex);
        }
        return bytes.toByteArray();
    }
}
