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

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.metrics.governance.MetricGovernance;
import org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryRepository.Query;
import org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryRepository.Status;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricActivity;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricInventoryRepository;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.MetricReceiptKeys;
import org.springframework.stereotype.Service;

/** Preview an exact observed prefix and compare the same membership, identities and revisions when applying. */
@Service
@RequiredArgsConstructor
public class MetricGovernanceConfiguration {
    private static final int MAX_NAMES = 100;
    private final GreptimeMetricInventoryRepository inventory;
    private final GreptimeMetricActivity activity;
    private final MetricGovernanceStore store;

    /** Operation and immutable observation window. */
    public record Draft(String kind, String setting, String prefix, long start, long end, String receipt) {
        public Draft {
            if (!(MetricGovernance.PERCENTILES.equals(kind) || MetricGovernance.HISTORICAL.equals(kind))
                    || !(MetricGovernance.ENABLE.equals(setting) || MetricGovernance.DISABLE.equals(setting) || "restore".equals(setting))
                    || prefix == null || !prefix.matches("[A-Za-z_:][A-Za-z0-9_:]{0,127}")
                    || start <= 0 || end <= start || end > 9_007_199_254_740_991L || end - start > 86_400_000L) {
                throw new IllegalArgumentException("metric_governance_draft_invalid");
            }
        }
    }

    /** The queryable table, exact policy identity and undo target. */
    public record Row(String metric, String key, long revision, String current, String previous, String proposed) { }

    /** All eligible members of the bounded prefix, including explicit empty and width states. */
    public record Preview(String state, List<Row> rows, int matched, boolean applicable, String receipt) { }

    public String percentiles(String workspace, String source, String metric) {
        if (!metric.matches("[A-Za-z_:][A-Za-z0-9_:]{0,254}") || !Set.of("self", "external").contains(source)) {
            throw new IllegalArgumentException("metric_governance_metric_invalid");
        }
        return "self".equals(source) ? MetricGovernance.INHERIT
                : store.settings(workspace, MetricGovernance.PERCENTILES, Set.of(metric)).getOrDefault(metric, MetricGovernance.INHERIT);
    }

    public Preview preview(String workspace, Draft draft) {
        if ("restore".equals(draft.setting())) {
            var saved = store.findPrefix(workspace, draft.kind(), draft.prefix(), MAX_NAMES + 1);
            if (saved.size() > MAX_NAMES) {
                return tooWide();
            }
            var rows = saved.stream().map(entry -> new Row(entry.metric(), entry.key(), entry.revision(),
                    entry.current(), entry.previous(), entry.previous())).toList();
            return preview(workspace, draft, saved.stream().map(MetricGovernanceStore.Entry::metric).toList(), rows);
        }
        var result = inventory.findPrefix(new Query(workspace, null, null, null, null, null, null,
                draft.start(), draft.end(), draft.prefix(), MAX_NAMES + 1));
        if (result.status() != Status.SUCCESS) {
            throw new TelemetryStorageUnavailableException();
        }
        if (result.names().size() > MAX_NAMES) {
            return tooWide();
        }
        Map<String, String> targets = targets(workspace, draft.kind(), result.names());
        var entries = store.entries(workspace, draft.kind(), Set.copyOf(targets.values()));
        var rows = targets.entrySet().stream().map(target -> {
            String key = target.getValue();
            var entry = entries.getOrDefault(key, new MetricGovernanceStore.Entry(target.getKey(), key, 0, MetricGovernance.INHERIT, null));
            return new Row(target.getKey(), key, entry.revision(), entry.current(), entry.previous(), draft.setting());
        }).toList();
        return preview(workspace, draft, result.names(), rows);
    }

    private static Preview tooWide() {
        return new Preview("narrow_prefix", List.of(), MAX_NAMES + 1, false, null);
    }

    private static Preview preview(String workspace, Draft draft, List<String> matched, List<Row> rows) {
        boolean applicable = rows.stream().allMatch(row -> row.proposed() != null)
                && rows.stream().anyMatch(row -> !row.current().equals(row.proposed()));
        var receipt = DigestUtils.sha256Hex(JsonUtil.toJson(List.of(workspace, draft.kind(), draft.setting(), draft.prefix(),
                draft.start(), draft.end(), matched, rows)));
        return new Preview(rows.isEmpty() ? "empty" : "ready", rows, matched.size(), applicable, receipt);
    }

    private Map<String, String> targets(String workspace, String kind, List<String> names) {
        var declarations = inventory.findMetadata(names);
        var targets = new LinkedHashMap<String, String>();
        for (var name : names) {
            var metadata = declarations.get(name);
            if (metadata == null) {
                throw new TelemetryStorageUnavailableException();
            }
            if (!"opentelemetry".equals(metadata.source()) || !"declared".equals(metadata.quality()) || name.length() > 255) {
                continue;
            }
            if (MetricGovernance.PERCENTILES.equals(kind)) {
                if ("histogram".equals(metadata.declaredType()) && !name.contains("__")) {
                    targets.put(name, name);
                }
            } else {
                String key = MetricReceiptKeys.historicalKey(name, metadata);
                if (key != null) {
                    targets.put(name, key);
                }
            }
        }
        if (MetricGovernance.HISTORICAL.equals(kind)) {
            var received = activity.receivedKeys(workspace, Set.copyOf(targets.values()));
            targets.values().retainAll(received);
        }
        return targets;
    }

    public void apply(String workspace, Draft draft) {
        var preview = preview(workspace, draft);
        if (draft.receipt() == null || !draft.receipt().equals(preview.receipt())) {
            throw MetricGovernanceStore.stale();
        }
        if (!preview.applicable()) {
            throw new IllegalArgumentException("metric_governance_inapplicable");
        }
        var changes = preview.rows().stream().map(row -> new MetricGovernanceStore.Change(
                new MetricGovernanceStore.Entry(row.metric(), row.key(), row.revision(), row.current(), row.previous()), row.proposed())).distinct().toList();
        store.save(workspace, draft.kind(), changes);
    }
}
