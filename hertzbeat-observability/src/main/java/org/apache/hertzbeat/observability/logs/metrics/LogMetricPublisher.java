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

import tools.jackson.core.type.TypeReference;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/** Drains durable dirty windows; row locks order late arrivals and parallel publishers. */
@Slf4j
@Component
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
public class LogMetricPublisher {
    private final JdbcTemplate sql;
    private final TransactionTemplate transactions;
    private final LogMetricWriter writer;

    LogMetricPublisher(JdbcTemplate sql, TransactionTemplate transactions, LogMetricWriter writer) {
        this.sql = sql;
        this.transactions = transactions;
        this.writer = writer;
    }

    @Scheduled(fixedDelay = 2000)
    public void publish() {
        long now = System.currentTimeMillis();
        var ids = sql.queryForList("SELECT window_id FROM hzb_log_metric_window WHERE dirty=TRUE AND retry_at<=?"
                + " AND bucket_ms<=? ORDER BY retry_at,bucket_ms,window_id LIMIT 64", String.class, now, now - LogMetricIntake.WINDOW_MS);
        for (String id : ids) {
            try {
                transactions.executeWithoutResult(transaction -> flush(id));
            } catch (RuntimeException failure) {
                sql.update("UPDATE hzb_log_metric_window SET retry_at=? WHERE window_id=? AND dirty=TRUE",
                        System.currentTimeMillis() + 30_000, id);
                log.warn("Could not publish log metric window {}. It will be retried.", id, failure);
            }
        }
        // All future intakes reject events from these completed, closed buckets. Samples cascade.
        sql.update("DELETE FROM hzb_log_metric_window WHERE dirty=FALSE AND bucket_ms<?",
                now - LogMetricIntake.MAX_AGE_MS - LogMetricIntake.WINDOW_MS);
    }

    private void flush(String id) {
        List<Window> rows = sql.query("SELECT workspace_id,metric_name,bucket_ms,labels,distribution,quantiles"
                        + " FROM hzb_log_metric_window WHERE window_id=? AND dirty=TRUE FOR UPDATE",
                (rs, n) -> new Window(rs.getString(1), rs.getString(2), rs.getLong(3), rs.getString(4),
                        rs.getBoolean(5), rs.getBoolean(6)), id);
        if (rows.isEmpty()) {
            return;
        }
        var window = rows.getFirst();
        Map<String, String> labels = Objects.requireNonNull(JsonUtil.fromJson(window.labels, new TypeReference<Map<String, String>>() { }));
        writer.write(window.workspace, window.bucket, labels,
                LogMetricOutput.values(sql, id, window.metric, window.distribution, window.quantiles));
        sql.update("UPDATE hzb_log_metric_window SET dirty=FALSE WHERE window_id=?", id);
    }

    private record Window(String workspace, String metric, long bucket, String labels, boolean distribution, boolean quantiles) { }
}
