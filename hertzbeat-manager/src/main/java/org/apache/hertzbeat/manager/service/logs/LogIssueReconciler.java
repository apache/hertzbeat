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

import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.common.observability.gateway.SelfTelemetryProperties;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySource;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.observability.logs.service.LogQueryService;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.apache.hertzbeat.warehouse.store.history.tsdb.LogIssuePopulation;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Advances durable issue cursors only over complete native reads, independent of the operator's filters. */
@Component
@Slf4j
class LogIssueReconciler {
    private static final long DAY = Duration.ofDays(1).toMillis();
    private final LogIssueLifecycle store;
    private final LogQueryService logs;
    private final ObservabilityQueryAdmissionService admission;
    private final SelfTelemetryProperties self;
    private final long idleMs;
    private final long pollMs;

    LogIssueReconciler(LogIssueLifecycle store, LogQueryService logs, ObservabilityQueryAdmissionService admission,
                       SelfTelemetryProperties self, @Value("${hertzbeat.logs.issues.inactivity:P14D}") Duration idle,
                       @Value("${hertzbeat.logs.issues.poll:PT1M}") Duration poll) {
        this.store = store;
        this.logs = logs;
        this.admission = admission;
        this.self = self;
        this.idleMs = idle.toMillis();
        this.pollMs = poll.toMillis();
        if (idleMs <= 0 || pollMs <= 0) throw new IllegalArgumentException("Positive issue durations required");
    }

    private record Scope(String workspace, String source) { }

    @Scheduled(fixedDelayString = "${hertzbeat.logs.issues.poll:PT1M}", initialDelayString = "${hertzbeat.logs.issues.poll:PT1M}")
    public void reconcile() {
        long now = System.currentTimeMillis();
        var batches = store.due(now).stream().collect(Collectors.groupingBy(w -> new Scope(w.workspace(), w.source()),
                LinkedHashMap::new, Collectors.toList()));
        batches.forEach((scope, watches) -> {
            try {
                var route = route(scope);
                TelemetrySourceContext.call(route, () -> admission.execute("logs", () -> {
                    inspect(scope, watches, now);
                    return null;
                }));
            } catch (Exception failure) {
                watches.forEach(w -> store.defer(w, now + pollMs));
                log.warn("Deferred log issue reconciliation for {} issues: {}", watches.size(), failure.getClass().getSimpleName());
            }
        });
    }

    private TelemetrySourceContext.Route route(Scope scope) {
        if ("external".equals(scope.source())) return null;
        if (!"self".equals(scope.source()) || !self.isEnabled() || !self.isReady() || !scope.workspace().equals(self.getWorkspaceId())) {
            throw new IllegalStateException("Self telemetry source unavailable");
        }
        return new TelemetrySourceContext.Route(TelemetrySource.SELF, self.getDatabase(), self.getWorkspaceId());
    }

    private void inspect(Scope scope, List<LogIssueLifecycle.Watch> watches, long now) {
        long earliest = watches.stream().mapToLong(LogIssueLifecycle.Watch::cursor).min().orElseThrow();
        // Re-read the preceding minute for delayed or retried deliveries. Inclusive boundaries are idempotent.
        long start = Math.max(1, earliest - Math.min(60_000L, pollMs));
        long end = Math.min(now, start + DAY);
        LogIssuePopulation data = read(scope, start, end);
        while (data.overBudget() && end - start > 1) {
            end = start + (end - start) / 2;
            if (end <= earliest && start < earliest) {
                start = earliest;
                end = Math.min(now, earliest + DAY);
            }
            if (end <= start) break;
            data = read(scope, start, end);
        }
        if (data.overBudget() || end <= earliest) {
            watches.forEach(w -> store.defer(w, now + pollMs));
            return;
        }
        Map<String, List<Long>> times = new HashMap<>();
        for (var row : data.records()) {
            var fingerprint = LogIssueFingerprint.identify(row);
            if (fingerprint != null) times.computeIfAbsent(fingerprint.key(), ignored -> new ArrayList<>()).add(row.getTimeUnixNano());
        }
        for (var watch : watches) {
            if (watch.cursor() < end) store.advance(watch, times.getOrDefault(watch.key(), List.of()), end, now, idleMs, pollMs);
        }
    }

    private LogIssuePopulation read(Scope scope, long start, long end) {
        return logs.errorIssueRecords(new LogQueryService.FacetQuery(scope.workspace(), null, start, end, null, null, null,
                null, null, null, null, null, null, null, null, false, false), null);
    }
}
