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

package org.apache.hertzbeat.manager.service.logs;

import java.io.IOException;
import java.nio.file.Files;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.common.observability.dto.log.HistoricalLogRow;
import org.apache.hertzbeat.observability.logs.service.LogQueryService;
import org.apache.hertzbeat.warehouse.repository.InvestigationQueryRepository;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Attribute the first retained occurrence of a scoped issue to a line in its deployed source. */
@Service
@RequiredArgsConstructor
@EnableConfigurationProperties(LogIssueSourceRepositories.class)
public class LogIssueSuspectService {
    private final JdbcTemplate sql;
    private final LogQueryService logs;
    private final LogIssueSourceRepositories repositories;
    private final ObjectProvider<InvestigationQueryRepository> investigations;

    /** Source evidence for an operator. Repository paths on the server are private. */
    public record Evidence(String state, String uid, String firstNs, String release, String revision, String commit,
                           Instant authored, String path, Integer line, List<String> nearby) {
        static Evidence state(String state) { return new Evidence(state, null, null, null, null, null, null, null, null, List.of()); }
    }

    private record Origin(String key, Long first) { }

    public Evidence inspect(String workspace, String source, UUID id) {
        var origins = sql.query("SELECT fingerprint,first_seen_ns FROM hzb_log_error_issue WHERE workspace_id=? AND source_kind=? AND issue_id=?",
                (r, n) -> new Origin(r.getString(1), r.getObject(2, Long.class)), workspace, source, id.toString());
        if (origins.isEmpty()) return Evidence.state("missing");
        var scoped = repositories.repositories().stream().filter(b -> b.inScope(workspace, source)).toList();
        if (scoped.isEmpty()) return Evidence.state("unconfigured");
        var origin = origins.getFirst();
        if (origin.first() == null || origin.first() <= 0) return Evidence.state("insufficient");
        long ms = origin.first() / 1_000_000L;
        var q = new LogQueryService.FacetQuery(workspace, null, ms, ms + 1, null, null, null, null, null, null, null, null,
                null, null, null, false, false);
        var population = logs.errorIssueRecords(q, null);
        if (population.overBudget()) return Evidence.state("over_budget");
        var rows = population.records().stream().filter(r -> origin.first().equals(r.getTimeUnixNano()))
                .filter(r -> {
                    var fingerprint = LogIssueFingerprint.identify(r);
                    return fingerprint != null && fingerprint.key().equals(origin.key());
                }).toList();
        if (rows.isEmpty()) return Evidence.state("insufficient");
        if (rows.size() > 1) return Evidence.state("ambiguous");
        var row = rows.getFirst();
        String service = LogIssueFingerprint.text(row.getResource(), "service.name", "service_name");
        String namespace = LogIssueFingerprint.text(row.getResource(), "service.namespace", "service_namespace");
        var bindings = scoped.stream().filter(b -> b.matchesService(namespace, service)).toList();
        if (bindings.isEmpty()) return Evidence.state("unconfigured");
        if (bindings.size() != 1) return Evidence.state("ambiguous");
        return attribute(bindings.getFirst(), row);
    }

    private Evidence attribute(LogIssueSourceRepositories.Binding binding, LogEntry row) {
        String uid = HistoricalLogRow.recordUid(row);
        String release = LogIssueFingerprint.text(row.getResource(), "service.version");
        String revision = deploymentRevision(row.getResource());
        String stack = LogIssueFingerprint.text(row.getAttributes(), "exception.stacktrace", "error.stack", "error.stack_trace");
        if (stack == null && row.getBody() instanceof Map<?, ?> body) {
            stack = LogIssueFingerprint.text(body, "exception.stacktrace", "error.stack", "error.stack_trace");
        }
        if (uid == null || release == null || revision == null) {
            return Evidence.state("insufficient");
        }
        var root = binding.path();
        if (root == null || !root.isAbsolute() || !(Files.exists(root.resolve(".git")) || Files.isDirectory(root.resolve("objects"))
                && Files.isRegularFile(root.resolve("HEAD")))) return Evidence.state("unavailable");
        long ns = Objects.requireNonNull(row.getTimeUnixNano());
        String destination = occurrenceState(binding.workspace(), uid, ns);
        if (!"ready".equals(destination)) return Evidence.state(destination);
        var instant = Instant.ofEpochSecond(0, ns);
        try {
            var result = new LogIssueGitHistory(root).inspect(revision, LogIssueSourceFrame.read(stack, binding), instant);
            var match = result.match();
            if (match == null) return Evidence.state(result.state());
            return new Evidence(result.state(), uid, Long.toString(ns), release, revision, match.sha(),
                    match.authored(), match.frame().path(), match.frame().line(), result.nearby());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return Evidence.state("unavailable");
        } catch (IOException | java.time.DateTimeException | NumberFormatException unavailable) {
            return Evidence.state("unavailable");
        }
    }

    private String occurrenceState(String workspace, String uid, long ns) {
        var reader = investigations.getIfAvailable();
        if (reader == null) return "unavailable";
        long ms = ns / 1_000_000L;
        var selected = reader.selectedLog(new InvestigationQueryRepository.LogQuery(workspace, uid, ms, ms + 1));
        if (selected.status() == InvestigationQueryRepository.Status.STORAGE_UNAVAILABLE) return "unavailable";
        if (selected.status() != InvestigationQueryRepository.Status.AVAILABLE || selected.truncated() || selected.rows().size() != 1) {
            return "insufficient";
        }
        var original = selected.rows().getFirst();
        return uid.equals(original.logRecordUid()) && Long.toString(ns).equals(original.timeUnixNano()) ? "ready" : "insufficient";
    }

    static String deploymentRevision(Map<?, ?> resource) {
        if (resource == null) return null;
        String revision = null;
        for (String key : List.of("vcs.ref.head.revision", "git.commit.sha")) {
            Object nested = resource;
            for (String part : key.split("\\.")) {
                nested = nested instanceof Map<?, ?> map ? map.get(part) : null;
            }
            for (Object raw : new Object[]{resource.get(key), nested}) {
                if (raw == null) continue;
                if (!(raw instanceof String sha) || !LogIssueGitHistory.SHA.matcher(sha).matches()
                        || revision != null && !revision.equals(sha)) return null;
                revision = sha;
            }
        }
        return revision;
    }
}
