/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.warehouse.repository;

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.LOG_TABLE_NAME;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

/** Scoped drilldowns on original OTLP spans. Resource versions indicate observations, not release events. */
@Repository
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
public class GreptimeServiceContext {
    static final String DEPLOYED_EVENTS = " IN ('dev.cdevents.service.deployed.0.2.0','dev.cdevents.service.deployed.0.3.0')";
    private static final String FAILED = "span_status_code IN ('STATUS_CODE_ERROR','ERROR')";
    private static final int OBJECTIVE_BUCKETS = 24;
    private final GreptimeSqlQueryExecutor executor;

    public GreptimeServiceContext(GreptimeSqlQueryExecutor executor) {
        this.executor = executor;
    }

    /** First and last observation of a version in the selection. */
    public record Version(String version, long firstSeen, long lastSeen) {
    }

    /** Explicit CDEvents service deployment reported on this OTLP service resource. */
    public record Deployment(long time, String version, String logUid) {
    }

    public List<Deployment> deployments(Scope scope) {
        if (executor.discoverTables().stream().noneMatch(row -> row.containsValue(LOG_TABLE_NAME))) {
            return List.of();
        }
        String sql = "SELECT CAST(s.timestamp AS BIGINT) AS time_ns,"
                + "json_get_string(s.resource_attributes, '$[\"service.version\"]') AS version,"
                + "json_get_string(s.log_attributes, '$[\"log.record.uid\"]') AS uid FROM " + LOG_TABLE_NAME + " s WHERE "
                + GreptimeServiceObservationRepository.identity("s", scope, scope.exactName(), scope.exactNamespace(), scope.environment())
                + " AND s.event_name" + DEPLOYED_EVENTS
                + " ORDER BY s.timestamp DESC, uid LIMIT 6";
        return executor.executeStrict(sql).stream().map(row -> new Deployment(millis(row, "time_ns"), (String) row.get("version"),
                (String) row.get("uid"))).toList();
    }

    /** An actual representative of one failing operation and span kind. */
    public record Failure(String operation, String kind, long occurrences, String traceId, String spanId, long seenAt) {
    }

    /** Instrumented server requests in a bucket with at least one observation. */
    public record RequestBucket(long start, long requests, long errors) {
    }

    /** Exact measurement window and totals of instrumented server requests. */
    public record Requests(long total, long errors, long start, long end, List<RequestBucket> buckets) {
    }

    public GreptimeServiceLogInsights.Result logInsights(Scope scope) {
        return GreptimeServiceLogInsights.read(executor, scope);
    }

    public List<Version> versions(Scope scope) {
        String version = "json_get_string(s.resource_attributes, '$[\"service.version\"]')";
        return executor.executeStrict("SELECT " + version + " AS version, CAST(MIN(s.timestamp) AS BIGINT) AS first_ns,"
                + " CAST(MAX(s.timestamp) AS BIGINT) AS last_ns" + from(scope) + " AND NULLIF(" + version + ",'') IS NOT NULL"
                + " GROUP BY 1 ORDER BY last_ns DESC, version LIMIT 6").stream()
                .map(row -> new Version((String) row.get("version"), millis(row, "first_ns"), millis(row, "last_ns"))).toList();
    }

    public List<Failure> failures(Scope scope) {
        String order = " ORDER BY s.timestamp DESC, s.trace_id, s.span_id)";
        String sql = "SELECT s.span_name AS operation, s.span_kind AS kind, COUNT(*) AS occurrences,"
                + " first_value(s.trace_id" + order + " AS trace_id, first_value(s.span_id" + order + " AS span_id,"
                + " CAST(MAX(s.timestamp) AS BIGINT) AS last_ns" + from(scope) + " AND " + FAILED
                + " GROUP BY 1,2 ORDER BY occurrences DESC, last_ns DESC, operation, kind LIMIT 6";
        return executor.executeStrict(sql).stream().map(row -> new Failure((String) row.get("operation"), (String) row.get("kind"),
                ((Number) row.get("occurrences")).longValue(), (String) row.get("trace_id"), (String) row.get("span_id"),
                millis(row, "last_ns"))).toList();
    }

    public Requests requests(Scope scope) {
        long step = Math.max(1, Math.ceilDiv(scope.end() - scope.start(), OBJECTIVE_BUCKETS));
        String query = "SELECT CAST(date_bin(INTERVAL '" + step + " milliseconds',s.timestamp,to_timestamp_millis("
                + scope.start() + ")) AS BIGINT) AS bucket_ns, COUNT(*) AS requests,"
                + " COUNT(CASE WHEN " + FAILED + " THEN 1 END) AS errors" + from(scope)
                + " AND s.span_kind IN ('SPAN_KIND_SERVER','SERVER') GROUP BY 1 ORDER BY 1";
        var buckets = executor.executeStrict(query).stream()
                .map(row -> new RequestBucket(millis(row, "bucket_ns"),
                        ((Number) row.get("requests")).longValue(), ((Number) row.get("errors")).longValue()))
                .toList();
        long requests = buckets.stream().mapToLong(RequestBucket::requests).sum();
        long errors = buckets.stream().mapToLong(RequestBucket::errors).sum();
        return new Requests(requests, errors, scope.start(), scope.end(), buckets);
    }

    public GreptimeServiceVersionComparison.Comparison compare(Scope scope, String baseline, String comparison) {
        return GreptimeServiceVersionComparison.read(executor, from(scope), scope.start(), scope.end(), baseline, comparison);
    }

    public GreptimeServiceInsights.Result insights(Scope scope) {
        return GreptimeServiceInsights.read(executor, scope);
    }

    private String from(Scope scope) {
        return " FROM " + GreptimeServiceSpans.observations(scope.workspace(), scope.start(), scope.end())
                + " s WHERE " + GreptimeServiceObservationRepository.identity("s", scope,
                scope.exactName(), scope.exactNamespace(), scope.environment());
    }

    private long millis(Map<String, Object> row, String key) {
        return ((Number) row.get(key)).longValue() / 1_000_000L;
    }
}
