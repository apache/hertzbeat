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

import io.grpc.Status;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.function.Function;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.ingestion.adapter.OtlpLogProtocolAdapter;
import org.apache.hertzbeat.observability.ingestion.enricher.OtlpEntityIdentityResolver;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.type.TypeReference;

/** Revisions are workspace-scoped. Each export uses a single persisted policy. */
@Service
public class LogPipelineService {
    /** A complete ordered policy at a given workspace revision. */
    public record Policy(long revision, List<LogPipeline> pipelines) { }

    private final JdbcTemplate sql;
    private final OtlpLogProtocolAdapter projection;
    private final OtlpEntityIdentityResolver identities;
    private final Optional<LogLookup.Tables> lookupTables;

    public LogPipelineService(JdbcTemplate sql, OtlpLogProtocolAdapter projection, OtlpEntityIdentityResolver identities,
                              Optional<LogLookup.Tables> lookupTables) {
        this.sql = sql;
        this.projection = projection;
        this.identities = identities;
        this.lookupTables = lookupTables;
    }

    public Policy read(String workspace) {
        var policies = sql.query("SELECT revision,pipelines FROM hzb_log_pipeline WHERE workspace_id=?", (rs, row) ->
                new Policy(rs.getLong(1), Objects.requireNonNull(JsonUtil.fromJson(rs.getString(2),
                        new TypeReference<List<LogPipeline>>() { }))), workspace);
        return policies.isEmpty() ? new Policy(0, List.of()) : policies.getFirst();
    }

    @Transactional
    public Policy replace(String workspace, Policy change) {
        if (change == null || change.revision < 0 || change.revision == Long.MAX_VALUE) {
            throw new IllegalArgumentException("Invalid pipeline revision");
        }
        LogPipeline.compile(change.pipelines, referenceColumns(workspace));
        change.pipelines.stream().filter(LogPipeline::enabled).flatMap(p -> p.processors().stream())
                .map(LogPipelineProcessor::lookup).filter(Objects::nonNull)
                .map(LogLookup::reference).filter(Objects::nonNull).distinct()
                .forEach(reference -> tableReader().validate(workspace, reference));
        var document = Objects.requireNonNull(JsonUtil.toJson(change.pipelines));
        if (change.revision == 0) {
            try {
                sql.update("INSERT INTO hzb_log_pipeline (workspace_id,revision,pipelines) VALUES (?,1,?)", workspace, document);
            } catch (DuplicateKeyException ex) {
                throw conflict();
            }
        } else if (sql.update("UPDATE hzb_log_pipeline SET revision=revision+1,pipelines=? WHERE workspace_id=? AND revision=?",
                document, workspace, change.revision) != 1) {
            throw conflict();
        }
        return new Policy(change.revision + 1, change.pipelines);
    }

    LogPipeline.Result preview(String workspace, List<LogPipeline> pipelines, ExportLogsServiceRequest sample) {
        var result = LogPipeline.run(LogPipeline.compile(pipelines, referenceColumns(workspace)), sample, projection);
        return result.serviceChanged() ? new LogPipeline.Result(identities.enrichLogs(result.output(), workspace), result.steps(), true) : result;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ExportLogsServiceRequest apply(String workspace, ExportLogsServiceRequest prepared) {
        if (workspace == null || prepared.getResourceLogsCount() == 0) {
            return prepared;
        }
        try {
            var policy = read(workspace);
            return policy.pipelines.isEmpty() ? prepared : preview(workspace, policy.pipelines, prepared).output();
        } catch (RuntimeException failed) {
            throw Status.UNAVAILABLE.withDescription("Workspace log pipelines unavailable").withCause(failed).asRuntimeException();
        }
    }

    private Function<LogLookup.Reference, Map<String, String>> referenceColumns(String workspace) {
        var columns = new HashMap<LogLookup.Reference, Map<String, String>>();
        return reference -> columns.computeIfAbsent(reference, key -> tableReader().column(workspace, key));
    }

    private LogLookup.Tables tableReader() {
        return lookupTables.orElseThrow(() -> new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "lookup_table_unavailable"));
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "pipeline_revision_changed");
    }
}
