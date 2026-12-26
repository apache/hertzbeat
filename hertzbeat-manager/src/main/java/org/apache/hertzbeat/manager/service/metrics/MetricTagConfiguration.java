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

package org.apache.hertzbeat.manager.service.metrics;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Metadata;
import org.apache.hertzbeat.observability.metrics.inventory.MetricTagPolicy;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricInventoryRepository;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricTagEstimate;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricTagEstimate.Measurement;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Estimates a specific policy and compares the exact measurement and revisions again before applying it. */
@Service
@RequiredArgsConstructor
public class MetricTagConfiguration {
    private final MetricTagPolicyStore store;
    private final ObjectProvider<GreptimeSqlQueryExecutor> executors;
    private final ObjectProvider<GreptimeMetricInventoryRepository> inventory;

    /** Exact metric names and measurement window selected by the operator. */
    public record Draft(List<String> names, long start, long end, MetricTagPolicy policy, boolean restore, String receipt) {
        public Draft {
            if (names == null || names.isEmpty() || names.size() > 10 || names.stream().anyMatch(name -> name == null
                    || !name.matches("[A-Za-z_:][A-Za-z0-9_:]{0,254}") || name.contains("__"))
                    || new HashSet<>(names).size() != names.size() || start <= 0 || end <= start
                    || end > 9_007_199_254_740_991L || end - start > 86_400_000L || (restore == (policy != null))) {
                throw new IllegalArgumentException("metric_tag_estimate_scope");
            }
            names = names.stream().sorted().toList();
        }
    }

    /** Stored and proposed policy together with the measured series population. */
    public record Row(String metric, long revision, MetricTagPolicy policy, MetricTagPolicy previous,
                      MetricTagPolicy proposed, Measurement measured, List<String> editableTags) { }

    /** Receipt of the measurement and revision of every named metric. */
    public record Estimate(long start, long end, List<Row> rows, boolean applicable, String receipt) { }

    public Estimate estimate(String workspace, Draft draft) {
        var executor = executors.getIfAvailable();
        if (executor == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "metric_tag_store_unavailable");
        }
        List<Row> rows = measuredRows(workspace, draft, executor);
        // A stored revision can still be restored when fresh tags exceed the measurement budget.
        boolean applicable = rows.stream().allMatch(row -> draft.restore()
                ? row.previous() != null && Set.of("ready", "empty", "scope_too_large").contains(row.measured().state())
                : row.measured().state().equals("ready")) && rows.stream().anyMatch(row -> !row.policy().equals(row.proposed()));
        if (!draft.restore()) {
            var observed = new HashSet<String>();
            rows.forEach(row -> {
                observed.addAll(row.editableTags());
                observed.addAll(row.policy().tags());
            });
            applicable &= observed.containsAll(draft.policy().tags());
        }
        var receipt = DigestUtils.sha256Hex(JsonUtil.toJson(List.of(workspace, draft.start(), draft.end(), draft.restore(), rows)));
        return new Estimate(draft.start(), draft.end(), List.copyOf(rows), applicable, receipt);
    }

    private List<Row> measuredRows(String workspace, Draft draft, GreptimeSqlQueryExecutor executor) {
        List<Row> rows = new ArrayList<>();
        for (String name : draft.names()) {
            rows.add(measure(workspace, draft, name, executor));
        }
        var observed = rows.stream().filter(row -> "ready".equals(row.measured().state())).map(Row::metric).toList();
        var catalog = inventory.getIfAvailable();
        Map<String, Metadata> metadata = catalog == null || observed.isEmpty() ? Map.of() : catalog.findMetadata(observed);
        return rows.stream().map(row -> classify(row, metadata.get(row.metric()))).toList();
    }

    private Row measure(String workspace, Draft draft, String name, GreptimeSqlQueryExecutor executor) {
        var entry = store.read(workspace, name);
        var proposed = draft.restore() ? Objects.requireNonNullElse(entry.previous(), entry.policy()) : draft.policy();
        Measurement measurement;
        try {
            measurement = GreptimeMetricTagEstimate.read(executor, workspace, name, draft.start(), draft.end(), entry.policy(), proposed);
        } catch (RuntimeException failure) {
            measurement = new Measurement("unavailable", null, null, null, null, List.of());
        }
        return new Row(name, entry.revision(), entry.policy(), entry.previous(), proposed, measurement,
                measurement.reportedTags().stream().filter(MetricTagPolicy::editable).toList());
    }

    private Row classify(Row row, Metadata declaration) {
        if (!"ready".equals(row.measured().state())) {
            return row;
        }
        String state;
        if (declaration == null || !"available".equals(declaration.state())) {
            state = "unavailable";
        } else if ("opentelemetry".equals(declaration.source()) && "declared".equals(declaration.quality())
                && declaration.declaredType() != null && Set.of("gauge", "counter", "updowncounter", "updown_counter").contains(declaration.declaredType())) {
            return row;
        } else {
            state = "ineligible";
        }
        return new Row(row.metric(), row.revision(), row.policy(), row.previous(), row.proposed(),
                new Measurement(state, null, null, null, null, List.of()), List.of());
    }

    public void apply(String workspace, Draft draft) {
        var estimate = estimate(workspace, draft);
        if (!estimate.receipt().equals(draft.receipt())) {
            throw MetricTagPolicyStore.conflict();
        }
        if (!estimate.applicable()) {
            throw new IllegalArgumentException("metric_tag_estimate_ineligible");
        }
        store.save(workspace, estimate.rows().stream()
                .map(row -> new MetricTagPolicyStore.Change(row.metric(), row.revision(), row.proposed())).toList());
    }
}
