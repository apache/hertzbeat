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

package org.apache.hertzbeat.observability.logs.metrics;

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.TimeUnit;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.ingestion.adapter.OtlpLogProtocolAdapter;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Stages matched contributions before online indexing. The exporter can retry a bucket after restart. */
@Service
public class LogMetricIntake {
    static final long WINDOW_MS = 10_000;
    static final long MAX_AGE_MS = TimeUnit.MINUTES.toMillis(20);
    private final LogMetricPolicy policies;
    private final JdbcTemplate sql;
    private final NamedParameterJdbcTemplate named;
    private final OtlpLogProtocolAdapter logs;

    LogMetricIntake(LogMetricPolicy policies, JdbcTemplate sql, OtlpLogProtocolAdapter logs) {
        this.policies = policies;
        this.sql = sql;
        this.named = new NamedParameterJdbcTemplate(sql);
        this.logs = logs;
    }

    @Transactional
    public void receive(String workspace, ExportLogsServiceRequest batch) {
        if (workspace == null || TelemetrySourceContext.isSelf() || batch.getResourceLogsCount() == 0) {
            return;
        }
        var rules = policies.read(workspace, true).rules().stream().filter(LogMetricRule::enabled).toList();
        if (rules.isEmpty()) {
            return;
        }
        var entries = logs.searchEntries(batch);
        long now = System.currentTimeMillis();
        for (var rule : rules) {
            stage(workspace, rule, entries, now);
        }
    }

    private void stage(String workspace, LogMetricRule rule, List<LogEntry> entries, long now) {
        var predicate = rule.compile();
        var pending = new LinkedHashMap<String, Sample>();
        for (var entry : entries) {
            long at = entry.getTimeUnixNano() / 1_000_000;
            if (at < now - MAX_AGE_MS || at > now || !predicate.test(entry)) {
                continue;
            }
            Double amount = rule.amount(entry);
            if (amount == null) {
                continue;
            }
            // The intake enricher supplies a stable log.record.uid (also on retries without a client UID).
            var uid = Objects.requireNonNull(entry.getAttributes().get("log.record.uid"));
            String event = digest(List.of(new java.util.TreeMap<>(entry.getResource()), uid));
            long bucket = at - at % WINDOW_MS;
            String labels = Objects.requireNonNull(JsonUtil.toJson(rule.labels(entry)));
            String window = digest(List.of(workspace, rule.name(), bucket, labels));
            pending.putIfAbsent(event, new Sample(event, window, bucket, labels, amount));
        }
        var keys = new ArrayList<>(pending.keySet());
        for (int start = 0; start < keys.size(); start += 250) {
            var chunk = keys.subList(start, Math.min(start + 250, keys.size()));
            var known = named.queryForList("SELECT event_key FROM hzb_log_metric_sample"
                            + " WHERE workspace_id=:workspace AND metric_name=:metric AND event_key IN (:keys)",
                    Map.of("workspace", workspace, "metric", rule.name(), "keys", chunk), String.class);
            known.forEach(pending::remove);
        }
        if (!pending.isEmpty()) {
            persist(workspace, rule, pending);
        }
    }

    private void persist(String workspace, LogMetricRule rule, Map<String, Sample> pending) {
        var windows = new HashSet<String>();
        for (var sample : pending.values()) {
            if (windows.add(sample.window)) {
                var existing = sql.queryForList("SELECT window_id FROM hzb_log_metric_window WHERE window_id=? FOR UPDATE",
                        String.class, sample.window);
                if (existing.isEmpty()) {
                    sql.update("INSERT INTO hzb_log_metric_window(window_id,workspace_id,metric_name,bucket_ms,labels,"
                                    + "distribution,quantiles,dirty,retry_at) VALUES (?,?,?,?,?,?,?,TRUE,0)",
                            sample.window, workspace, rule.name(), sample.bucket, sample.labels, rule.measure() != null, rule.percentiles());
                } else {
                    String update = "UPDATE hzb_log_metric_window SET dirty=TRUE,retry_at=0"
                            + (rule.percentiles() ? ",quantiles=TRUE" : "") + " WHERE window_id=?";
                    sql.update(update, sample.window);
                }
            }
        }
        sql.batchUpdate("INSERT INTO hzb_log_metric_sample(workspace_id,metric_name,event_key,window_id,amount) VALUES (?,?,?,?,?)",
                pending.values(), 250, (stmt, row) -> {
                    stmt.setString(1, workspace);
                    stmt.setString(2, rule.name());
                    stmt.setString(3, row.event);
                    stmt.setString(4, row.window);
                    stmt.setDouble(5, row.amount);
                });
    }

    private static String digest(Object fields) {
        return DigestUtils.sha256Hex(Objects.requireNonNull(JsonUtil.toJson(fields)).getBytes(StandardCharsets.UTF_8));
    }

    private record Sample(String event, String window, long bucket, String labels, double amount) { }
}
