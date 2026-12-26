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

import com.google.protobuf.InvalidProtocolBufferException;
import com.google.protobuf.util.JsonFormat;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.function.Predicate;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.observability.ingestion.adapter.OtlpLogProtocolAdapter;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Reads the governed OTLP envelope directly from the deployment's archive. Time intervals are half-open. */
@Service
class LogArchiveSearch {
    static final int MAX_OBJECTS = 256;
    static final long MAX_COMPRESSED = 32 * 1024 * 1024L;
    private static final int MAX_INFLATED = 32 * 1024 * 1024;
    private static final int MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024;
    private static final int MAX_MATCHES = 1000;
    private static final JsonFormat.Printer JSON = JsonFormat.printer().omittingInsignificantWhitespace();
    private final Optional<LogArchiveDestination> destination;
    private final OtlpLogProtocolAdapter projection;

    LogArchiveSearch(Optional<LogArchiveDestination> destination, OtlpLogProtocolAdapter projection) {
        this.destination = destination;
        this.projection = projection;
    }

    record Query(String archive, String query, long start, long end) {
        Predicate<LogEntry> predicate() {
            // OTLP's unsigned nanoseconds can represent part of the year 2554.
            if (start < 0 || start >= end || end > Long.divideUnsigned(-1L, 1_000_000L) + 1) {
                throw new IllegalArgumentException("Invalid archive time range");
            }
            return LogArchiveRule.compile(List.of(new LogArchiveRule(archive, query))).getFirst().matches();
        }
    }

    record Estimate(int objects, long compressedBytes) { }

    record Match(String objectKey, String uid, String timeNs, String observedNs, String service, String severity, String snapshot) { }

    record Result(Estimate scan, List<Match> records) { }

    Estimate estimate(String workspace, Query query) {
        query.predicate();
        return estimate(list(workspace, query));
    }

    Result search(String workspace, Query query) {
        Predicate<LogEntry> predicate = query.predicate();
        var objects = list(workspace, query);
        var matches = new ArrayList<Match>();
        int remaining = MAX_INFLATED;
        int snapshotBytes = 0;
        try {
            for (var object : objects) {
                byte[] bytes = reader().read(object, remaining);
                remaining -= bytes.length;
                var request = ExportLogsServiceRequest.newBuilder();
                JsonFormat.parser().merge(new String(bytes, StandardCharsets.UTF_8), request);
                var batch = request.build();
                batch.getResourceLogsList().forEach(resource -> requireWorkspace(resource, workspace));
                var entries = projection.archivedEntries(batch).iterator();
                for (var resource : batch.getResourceLogsList()) {
                    for (var scope : resource.getScopeLogsList()) {
                        for (var record : scope.getLogRecordsList()) {
                            var entry = entries.next();
                            if (inWindow(record, query) && predicate.test(entry)) {
                                var match = match(object.key(), resource, scope, record);
                                snapshotBytes += match.snapshot().getBytes(StandardCharsets.UTF_8).length;
                                if (matches.size() == MAX_MATCHES || snapshotBytes > MAX_SNAPSHOT_BYTES) {
                                    throw limit();
                                }
                                matches.add(match);
                            }
                        }
                    }
                }
            }
        } catch (ResponseStatusException ex) {
            throw ex;
        } catch (InvalidProtocolBufferException | RuntimeException ex) {
            throw unavailable(ex);
        }
        return new Result(estimate(objects), List.copyOf(matches));
    }

    private List<LogArchiveDestination.ArchiveObject> list(String workspace, Query query) {
        try {
            return reader().partitions(workspace, query.archive(), query.start(), query.end());
        } catch (ResponseStatusException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            throw unavailable(ex);
        }
    }

    private LogArchiveDestination reader() {
        return destination.orElseThrow(() -> new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "archive_destination_unconfigured"));
    }

    private static Estimate estimate(List<LogArchiveDestination.ArchiveObject> objects) {
        return new Estimate(objects.size(), objects.stream().mapToLong(LogArchiveDestination.ArchiveObject::bytes).sum());
    }

    private static boolean inWindow(LogRecord record, Query query) {
        long timestamp = record.getTimeUnixNano() == 0 ? record.getObservedTimeUnixNano() : record.getTimeUnixNano();
        long millis = Long.divideUnsigned(timestamp, 1_000_000L);
        return timestamp != 0 && millis >= query.start() && millis < query.end();
    }

    private static void requireWorkspace(ResourceLogs resource, String workspace) {
        var claims = resource.getResource().getAttributesList().stream().filter(a -> "hertzbeat.workspace_id".equals(a.getKey())).toList();
        if (claims.size() != 1 || !workspace.equals(claims.getFirst().getValue().getStringValue())) {
            throw new IllegalStateException("Unexpected workspace in log archive");
        }
    }

    private static Match match(String key, ResourceLogs resource, ScopeLogs scope, LogRecord record) throws InvalidProtocolBufferException {
        var selected = scope.toBuilder().clearLogRecords().addLogRecords(record);
        var envelope = ExportLogsServiceRequest.newBuilder().addResourceLogs(resource.toBuilder().clearScopeLogs().addScopeLogs(selected));
        var uid = record.getAttributesList().stream().filter(a -> "log.record.uid".equals(a.getKey()))
                .map(a -> a.getValue().getStringValue()).findFirst().orElse("");
        var service = resource.getResource().getAttributesList().stream().filter(a -> "service.name".equals(a.getKey()))
                .map(a -> a.getValue().getStringValue()).findFirst().orElse("");
        return new Match(key, uid, Long.toUnsignedString(record.getTimeUnixNano()), Long.toUnsignedString(record.getObservedTimeUnixNano()),
                service, record.getSeverityText(), JSON.print(envelope.build()));
    }

    static ResponseStatusException limit() {
        return new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, "archive_search_limit");
    }

    private static ResponseStatusException unavailable(Exception cause) {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "archive_read_unavailable", cause);
    }
}
