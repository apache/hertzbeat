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

package org.apache.hertzbeat.warehouse.repository;

import java.util.List;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

/** Aggregates authored availability checks from native collection history. */
@Repository
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
@RequiredArgsConstructor
@Slf4j
public class GreptimeMonitorUptime {

    private final GreptimeSqlQueryExecutor executor;

    /** The manager resolves and authorizes each monitor and its availability metric set. */
    public record Check(long monitorId, String metricSet, long periodMillis) {
        public Check {
            if (monitorId <= 0 || metricSet == null || metricSet.isBlank() || periodMillis <= 0) {
                throw new IllegalArgumentException("Invalid monitor uptime check");
            }
        }
    }

    public ServiceObjectiveUptime measure(long start, long end, List<Check> checks) {
        try {
            var row = executor.executeStrict(query(start, end, checks)).getFirst();
            long up = ((Number) row.get("up_ms")).longValue();
            long down = ((Number) row.get("down_ms")).longValue();
            return ServiceObjectiveUptime.measured(start, end, up, down);
        } catch (RuntimeException failure) {
            log.debug("Could not read monitor objective history", failure);
            return ServiceObjectiveUptime.unavailable(start, end);
        }
    }

    private String query(long start, long end, List<Check> checks) {
        if (checks.isEmpty() || checks.stream().distinct().count() != checks.size() || start < 0 || end <= start) {
            throw new IllegalArgumentException("Invalid monitor uptime window or checks");
        }
        long lookback = Math.max(0, start - checks.stream().mapToLong(Check::periodMillis).max().orElseThrow());
        String configured = checks.stream().map(c ->
                        "('" + c.monitorId() + "','" + c.metricSet().replace("'", "''") + "'," + c.periodMillis() + ")")
                .collect(Collectors.joining(","));
        String monitorIds = checks.stream().map(check -> "'" + check.monitorId() + "'").distinct().collect(Collectors.joining(","));
        // A sample expires by its next collection or the configured cadence. Unmeasured intervals contribute no uptime.
        return """
                WITH checks AS (
                    SELECT * FROM (VALUES %s) AS configured(monitor_id, metric_set, period_ms)
                ), observations AS (
                    SELECT e.monitor_id, e.metric_set, CAST(e.observed_at AS BIGINT) AS observed_ms,
                           c.period_ms, MAX(CASE WHEN e.outcome = 'FAILURE' THEN 1 ELSE 0 END) AS failed
                    FROM hzb_collection_events e JOIN checks c ON e.monitor_id = c.monitor_id AND e.metric_set = c.metric_set
                    WHERE e.observed_at >= to_timestamp_millis(%d) AND e.observed_at < to_timestamp_millis(%d)
                          AND e.monitor_id IN (%s) AND e.outcome IN ('SUCCESS', 'FAILURE')
                    GROUP BY e.monitor_id, e.metric_set, e.observed_at, c.period_ms
                ), periods AS (
                    SELECT GREATEST(%d, observed_ms) AS since_ms,
                           LEAST(%d, observed_ms + period_ms, COALESCE(LEAD(observed_ms) OVER (
                               PARTITION BY monitor_id, metric_set ORDER BY observed_ms
                           ), %d)) AS until_ms, failed
                    FROM observations
                ), edges AS (
                    SELECT since_ms AS at_ms, 1 AS covered_delta, failed AS failed_delta FROM periods WHERE since_ms < until_ms
                    UNION ALL
                    SELECT until_ms AS at_ms, -1 AS covered_delta, -failed AS failed_delta FROM periods WHERE since_ms < until_ms
                ), changes AS (
                    SELECT at_ms, SUM(covered_delta) AS covered_delta, SUM(failed_delta) AS failed_delta FROM edges GROUP BY at_ms
                ), timeline AS (
                    SELECT at_ms, LEAD(at_ms) OVER (ORDER BY at_ms) AS next_ms,
                           SUM(covered_delta) OVER (ORDER BY at_ms ROWS UNBOUNDED PRECEDING) AS covered,
                           SUM(failed_delta) OVER (ORDER BY at_ms ROWS UNBOUNDED PRECEDING) AS failed
                    FROM changes
                )
                SELECT COALESCE(SUM(CASE WHEN failed = 0 AND covered = %d THEN next_ms - at_ms ELSE 0 END), 0) AS up_ms,
                       COALESCE(SUM(CASE WHEN failed > 0 THEN next_ms - at_ms ELSE 0 END), 0) AS down_ms
                FROM timeline WHERE next_ms IS NOT NULL
                """.formatted(configured, lookback, end, monitorIds, start, end, end, checks.size());
    }
}
