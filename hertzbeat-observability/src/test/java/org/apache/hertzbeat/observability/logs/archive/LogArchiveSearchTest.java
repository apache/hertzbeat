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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.google.protobuf.util.JsonFormat;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import io.opentelemetry.proto.resource.v1.Resource;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.observability.ingestion.adapter.OtlpLogProtocolAdapter;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class LogArchiveSearchTest {
    private final LogArchiveDestination destination = mock();
    private final OtlpLogProtocolAdapter projection = mock();
    private final LogArchiveSearch search = new LogArchiveSearch(Optional.of(destination), projection);
    private final LogArchiveSearch.Query query = new LogArchiveSearch.Query("files", "@kind:selected", 2, 3);

    @Test
    void selectsFullOtlpRecordWithExclusiveEndAndObservedFallback() throws Exception {
        var match = LogRecord.newBuilder().setObservedTimeUnixNano(2999999).setBody(AnyValue.newBuilder().setIntValue(9007199254740993L))
                .addAttributes(text("log.record.uid", "second-order")).build();
        var end = match.toBuilder().setTimeUnixNano(3000000).build();
        var noMatch = match.toBuilder().setTimeUnixNano(2000000).build();
        var batch = packet("w", List.of(end, noMatch, match));
        source(batch);
        var selected = LogEntry.builder().attributes(Map.of("kind", "selected")).build();
        when(projection.archivedEntries(any())).thenReturn(List.of(selected, LogEntry.builder().attributes(Map.of("kind", "other")).build(), selected));
        var view = search.search("w", query);
        assertEquals(1, view.records().size());
        var row = view.records().getFirst();
        assertEquals("second-order", row.uid());
        assertEquals("2999999", row.observedNs());
        var raw = ExportLogsServiceRequest.newBuilder();
        JsonFormat.parser().merge(row.snapshot(), raw);
        assertEquals(packet("w", List.of(match)), raw.build());
        assertEquals(new LogArchiveSearch.Estimate(1, 77), view.scan());
    }

    @Test
    void emptyPartitionListIsDistinctFromAnUnreadableSource() {
        when(destination.partitions("w", "files", 2, 3)).thenReturn(List.of()).thenThrow(new IllegalStateException("offline"));
        assertEquals(List.of(), search.search("w", query).records());
        assertEquals("archive_read_unavailable", assertThrows(ResponseStatusException.class, () -> search.search("w", query)).getReason());
    }

    @Test
    void rejectsAnInconsistentWorkspaceBeforeReturningAnyRecord() throws Exception {
        source(packet("peer", List.of(LogRecord.getDefaultInstance())));
        assertEquals("archive_read_unavailable", assertThrows(ResponseStatusException.class, () -> search.search("w", query)).getReason());
    }

    @Test
    void invalidArchiveAndTimeBoundsNeverReadTheBucket() {
        for (var bad : List.of(new LogArchiveSearch.Query("files", "*", 2, 2), new LogArchiveSearch.Query("Files!", "*", 2, 4))) {
            assertThrows(IllegalArgumentException.class, () -> search.estimate("w", bad));
        }
        verifyNoInteractions(destination);
    }

    private void source(ExportLogsServiceRequest batch) throws Exception {
        var object = new LogArchiveDestination.ArchiveObject("owner/object.json.gz", 77, "version");
        when(destination.partitions("w", "files", 2, 3)).thenReturn(List.of(object));
        when(destination.read(eq(object), anyInt())).thenReturn(JsonFormat.printer().print(batch).getBytes(StandardCharsets.UTF_8));
    }

    private static ExportLogsServiceRequest packet(String workspace, List<LogRecord> records) {
        return ExportLogsServiceRequest.newBuilder().addResourceLogs(ResourceLogs.newBuilder().setSchemaUrl("resource-v1")
                .setResource(Resource.newBuilder().addAttributes(text("hertzbeat.workspace_id", workspace)).addAttributes(text("service.name", "files")))
                .addScopeLogs(ScopeLogs.newBuilder().setSchemaUrl("scope-v1").addAllLogRecords(records))).build();
    }

    private static KeyValue text(String key, String value) {
        return KeyValue.newBuilder().setKey(key).setValue(AnyValue.newBuilder().setStringValue(value)).build();
    }
}
