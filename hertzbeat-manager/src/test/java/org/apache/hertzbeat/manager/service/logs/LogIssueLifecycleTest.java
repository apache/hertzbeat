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

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.apache.hertzbeat.common.observability.gateway.SelfTelemetryProperties;
import org.apache.hertzbeat.observability.logs.service.LogQueryService;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.apache.hertzbeat.warehouse.store.history.tsdb.LogIssuePopulation;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class LogIssueLifecycleTest {
    private static final String KEY = "b".repeat(64);
    private static final long IDLE = Duration.ofDays(14).toMillis();
    private static final long POLL = Duration.ofMinutes(1).toMillis();
    private static final long LAST = 1_790_000_000_000L;
    private JdbcTemplate jdbc;
    private LogIssueLifecycle store;
    private UUID id;

    @BeforeEach
    void seedExistingIssue() {
        var db = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
        Path root = Path.of("").toAbsolutePath();
        while (root != null && !Files.isDirectory(root.resolve("hertzbeat-startup"))) root = root.getParent();
        var baseline = java.util.Objects.requireNonNull(root).resolve(
                "hertzbeat-startup/src/main/resources/db/migration/mysql/B200__current_schema.sql");
        new ResourceDatabasePopulator(new FileSystemResource(baseline)).execute(db);
        jdbc = new JdbcTemplate(db);
        id = UUID.randomUUID();
        jdbc.update("INSERT INTO hzb_log_error_issue (workspace_id,source_kind,fingerprint,issue_id) VALUES ('default','external',?,?)",
                KEY, id.toString());
        store = new LogIssueLifecycle(jdbc);
        var observed = new LogIssueCatalog.Observation(LAST * 1_000_000L, LAST * 1_000_000L);
        var catalog = new LogIssueCatalog(jdbc);
        assertEquals(new LogIssueCatalog.Identity(id, null), catalog.resolve("default", "external", Map.of(KEY, observed)).get(KEY));
    }

    @Test
    void retainsTheEarliestObservedEventWithoutRedatingOldIssues() {
        var catalog = new LogIssueCatalog(jdbc);
        var key = "a".repeat(64);
        var first = catalog.resolve("default", "external", Map.of(key, new LogIssueCatalog.Observation(200, 400))).get(key);
        assertEquals(200L, first.firstSeen());
        var late = catalog.resolve("default", "external", Map.of(key, new LogIssueCatalog.Observation(100, 100))).get(key);
        assertEquals(first.id(), late.id());
        assertEquals(100L, late.firstSeen());
        assertEquals(late, catalog.resolve("default", "external", Map.of(key, new LogIssueCatalog.Observation(300, 500))).get(key));
    }

    private LogIssueLifecycle.Watch watch() { return store.due(Long.MAX_VALUE).getFirst(); }

    private LogIssueLifecycle.Timeline timeline() { return store.timeline("default", "external", id, 0); }

    @Test
    void requiresCompleteSilenceAndRecordsFirstNanosecondAfterResolution() {
        long day14 = LAST + IDLE;
        store.advance(watch(), List.of(), day14 - 1, day14 - 1, IDLE, POLL);
        assertEquals("open", timeline().status());
        // The first slice is complete, but an uninspected gap remains before the scan horizon.
        store.advance(watch(), List.of(), day14 + 1, day14 + 10, IDLE, POLL);
        assertEquals(0, timeline().revision());
        store.advance(watch(), List.of(), day14 + 10, day14 + 10, IDLE, POLL);
        var resolved = timeline().changes().getFirst();
        assertEquals("inactive", resolved.reason());
        long cutoff = Long.parseLong(resolved.changedNs());
        var stale = watch();
        store.advance(stale, List.of(cutoff - 1, cutoff), day14 + 20, day14 + 20, IDLE, POLL);
        assertEquals(1, timeline().revision());
        var next = watch();
        store.advance(stale, List.of(cutoff + 1), day14 + 28, day14 + 28, IDLE, POLL);
        assertEquals(1, timeline().revision());
        store.advance(next, List.of(cutoff + 26, cutoff + 2, cutoff + 2), day14 + 30, day14 + 30, IDLE, POLL);
        var reopened = timeline().changes().getFirst();
        assertEquals("regression", reopened.reason());
        assertEquals(Long.toString(cutoff + 2), reopened.changedNs());
        assertEquals(reopened.changedNs(), reopened.evidenceNs());
    }

    @Test
    void cannotAdvanceOrResolveWithAnIncompleteOrUnavailableNativePopulation() {
        var logs = mock(LogQueryService.class);
        var admission = new ObservabilityQueryAdmissionService(1, 1, 1, 1, 1, Duration.ZERO);
        var reconciler = new LogIssueReconciler(store, logs, admission, new SelfTelemetryProperties(),
                Duration.ofDays(14), Duration.ofMinutes(1));
        when(logs.errorIssueRecords(any(), isNull())).thenReturn(new LogIssuePopulation(true, List.of()));
        reconciler.reconcile();
        assertEquals(LAST, watch().cursor());
        assertEquals(0, timeline().revision());
        jdbc.update("UPDATE hzb_log_error_issue SET next_check_ms=0");
        when(logs.errorIssueRecords(any(), isNull())).thenThrow(new IllegalStateException("native store unavailable"));
        reconciler.reconcile();
        assertEquals(LAST, watch().cursor());
        assertTrue(timeline().changes().isEmpty());
    }
}
