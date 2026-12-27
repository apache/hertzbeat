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
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.observability.ingestion.adapter.OtlpLogProtocolAdapter;
import org.junit.jupiter.api.Test;

class LogArchiveServiceTest {
    private final LogArchiveStore store = mock();
    private final OtlpLogProtocolAdapter projection = mock();
    private final LogArchiveDestination destination = mock();
    private final ExportLogsServiceRequest batch = ExportLogsServiceRequest.newBuilder()
            .addResourceLogs(ResourceLogs.newBuilder().addScopeLogs(ScopeLogs.newBuilder().addLogRecords(LogRecord.getDefaultInstance()))).build();

    private void rules(String query) {
        when(store.rules("west")).thenReturn(new LogArchiveStore.Rules(2, List.of(new LogArchiveRule("keep", query))));
        when(projection.searchEntries(batch)).thenReturn(List.of(LogEntry.builder().resource(Map.of("service.name", "worker")).build()));
    }

    @Test
    void rejectsUnacknowledgedMatchesAndRetainsTheirRevisionAndKey() {
        rules("*");
        when(destination.key(eq("west"), any(), any())).thenReturn("object");
        when(destination.put(eq("object"), any(), any())).thenThrow(new IllegalStateException("unavailable"));
        var service = new LogArchiveService(store, Optional.of(destination), projection);
        var ex = assertThrows(StatusRuntimeException.class, () -> service.archive("west", batch));
        assertEquals(Status.Code.UNAVAILABLE, ex.getStatus().getCode());
        verify(store).delivery("west", 2, "keep", "object", "failed", "delivery_unavailable");
    }

    @Test
    void missingDestinationOnlyRejectsMatchingRecords() {
        var service = new LogArchiveService(store, Optional.empty(), projection);
        rules("service:checkout");
        service.archive("west", batch);
        rules("*");
        assertThrows(StatusRuntimeException.class, () -> service.archive("west", batch));
        verify(store).delivery("west", 2, "keep", null, "failed", "destination_unconfigured");
    }

    @Test
    void absentWorkspaceAndEmptyBatchesPerformNoReadsOrWrites() {
        var service = new LogArchiveService(store, Optional.of(destination), projection);
        service.archive(null, batch);
        service.archive("west", ExportLogsServiceRequest.getDefaultInstance());
        verifyNoInteractions(store, destination, projection);
    }
}
