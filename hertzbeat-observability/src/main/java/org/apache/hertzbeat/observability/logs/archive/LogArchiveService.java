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

import io.grpc.Status;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import java.util.Optional;
import org.apache.hertzbeat.observability.ingestion.adapter.OtlpLogProtocolAdapter;
import org.springframework.stereotype.Service;

/** Delivers selected OTLP partitions before the receiver acknowledges the batch. */
@Service
public class LogArchiveService {
    private final LogArchiveStore store;
    private final Optional<LogArchiveDestination> destination;
    private final OtlpLogProtocolAdapter projection;

    LogArchiveService(LogArchiveStore store, Optional<LogArchiveDestination> destination, OtlpLogProtocolAdapter projection) {
        this.store = store;
        this.destination = destination;
        this.projection = projection;
    }

    /** Both admitted transports call this before forwarding to the online warehouse. */
    public void archive(String workspace, ExportLogsServiceRequest prepared) {
        if (workspace == null || prepared.getResourceLogsCount() == 0) {
            return;
        }
        try {
            var state = store.rules(workspace);
            if (state.rules().isEmpty()) {
                return;
            }
            var rules = LogArchiveRule.compile(state.rules());
            var batches = LogArchiveBatch.select(prepared, projection.searchEntries(prepared), rules);
            for (var part : batches.entrySet()) {
                deliver(workspace, state.revision(), part.getKey(), part.getValue());
            }
        } catch (RuntimeException failed) {
            throw Status.UNAVAILABLE.withDescription("Log archive delivery unavailable").withCause(failed).asRuntimeException();
        }
    }

    private void deliver(String workspace, long revision, LogArchiveBatch.Partition part, ExportLogsServiceRequest batch) {
        String key = null;
        String outcome;
        try {
            var target = destination.orElseThrow();
            String identity = LogArchiveBatch.identity(batch);
            key = target.key(workspace, part, identity);
            outcome = target.put(key, identity, LogArchiveBatch.gzip(batch));
        } catch (RuntimeException failed) {
            String reason = destination.isEmpty() ? "destination_unconfigured" : LogArchiveDestination.failureReason(failed);
            store.delivery(workspace, revision, part.rule(), key, "failed", reason);
            throw failed;
        }
        store.delivery(workspace, revision, part.rule(), key, outcome, null);
    }
}
