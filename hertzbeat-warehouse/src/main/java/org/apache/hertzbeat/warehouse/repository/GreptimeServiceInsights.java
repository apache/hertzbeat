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

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.APM_NORMALIZED_RESOURCE;
import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.attribute;
import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.literal;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceContext.Deployment;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeNativeLogs;

/** Compares each observed tag value with all remaining server requests of the same service. */
public final class GreptimeServiceInsights {
    private GreptimeServiceInsights() {
    }

    /** Measurements tested for a worse outcome in the tagged requests. */
    public enum Kind { ERROR_RATE, LATENCY }

    /** Counts and observed mean duration for one side of a comparison. */
    public record Population(long requests, long errors, Double meanLatencyMs) { }

    /** The deployment is an independently reported same-version association. */
    public record Finding(Kind kind, String dimension, String value, Population cohort, Population comparison,
                          String traceId, String spanId, long seenAt, Deployment deployment) { }

    /** Scope totals and supported findings, ordered by strength of evidence. */
    public record Result(long start, long end, long requests, long comparableGroups, long totalFindings, List<Finding> findings) { }

    static Result read(GreptimeSqlQueryExecutor executor, Scope scope) {
        var rows = executor.executeStrict(requests(scope) + GROUPS + FINDINGS);
        if (rows.isEmpty()) {
            return new Result(scope.start(), scope.end(), 0, 0, 0, List.of());
        }
        var summary = rows.getFirst();
        var winners = rows.stream().filter(row -> number(row, "supported") == 1).toList();
        var deployments = deployments(executor, scope, winners);
        var findings = new ArrayList<Finding>(winners.size());
        for (int i = 0; i < winners.size(); i++) {
            var row = winners.get(i);
            findings.add(new Finding(Kind.valueOf((String) row.get("kind")), (String) row.get("dimension"), (String) row.get("tag"),
                    new Population(number(row, "requests"), number(row, "errors"), mean(row, "mean_ms")),
                    new Population(number(row, "rest_requests"), number(row, "rest_errors"), mean(row, "rest_mean_ms")),
                    (String) row.get("trace_id"), (String) row.get("span_id"), number(row, "sample_ns") / 1_000_000L, deployments.get(i)));
        }
        return new Result(scope.start(), scope.end(), number(summary, "service_requests"), number(summary, "comparable_groups"),
                number(summary, "total_findings"), List.copyOf(findings));
    }

    private static String requests(Scope scope) {
        String attributes = "s.span_attributes";
        // A bare span name can contain a concrete URL or identifier. Require operation metadata for an endpoint cohort.
        String endpoint = "CASE WHEN " + attribute(attributes, APM_NORMALIZED_RESOURCE) + " IS NOT NULL OR "
                + attribute(attributes, "db.query.summary") + " IS NOT NULL OR " + attribute(attributes, "http.route")
                + " IS NOT NULL THEN " + GreptimeServiceSpans.resource("s") + " END";
        return "WITH requests AS (SELECT s.trace_id,s.span_id,CAST(s.timestamp AS BIGINT) AS sample_ns,"
                + "CASE WHEN s.span_status_code IN ('ERROR','STATUS_CODE_ERROR') THEN 1 ELSE 0 END AS failed,"
                + "CASE WHEN s.duration_nano >= 0 THEN s.duration_nano END AS latency_ns,"
                + attribute("s.resource_attributes", "service.version") + " AS version,"
                + attribute("s.resource_attributes", "cloud.availability_zone") + " AS zone,"
                + attribute("s.resource_attributes", "k8s.cluster.name") + " AS cluster," + endpoint + " AS endpoint FROM "
                + GreptimeServiceSpans.observations(scope.workspace(), scope.start(), scope.end()) + " s WHERE "
                + identity(scope) + " AND s.span_kind IN ('SERVER','SPAN_KIND_SERVER'))";
    }

    private static String identity(Scope scope) {
        return GreptimeServiceObservationRepository.identity("s", scope, scope.exactName(), scope.exactNamespace(), scope.environment());
    }

    // Rank once per measured request, before the four dimensions are expanded. Keep missing tags in the service totals.
    private static final String GROUPS = """
            , ranked AS (
                SELECT *, CASE WHEN latency_ns IS NOT NULL THEN RANK() OVER (ORDER BY latency_ns NULLS LAST)
                    + (COUNT(*) OVER (PARTITION BY latency_ns) - 1) * 0.5 END AS midrank
                FROM requests
            ), labels AS (
                SELECT r.*, d.dimension, CASE d.dimension WHEN 'service.version' THEN version
                    WHEN 'cloud.availability_zone' THEN zone WHEN 'k8s.cluster.name' THEN cluster ELSE endpoint END AS label
                FROM ranked r CROSS JOIN (VALUES ('service.version'),('cloud.availability_zone'),('k8s.cluster.name'),('endpoint')) AS d(dimension)
            ), tagged AS (
                SELECT *, CASE WHEN length(label) <= 256 AND trim(label) <> '' THEN label END AS tag FROM labels
            ), ordered AS (
                SELECT *, ROW_NUMBER() OVER (PARTITION BY dimension,tag ORDER BY latency_ns NULLS LAST,sample_ns DESC,trace_id,span_id) AS ordinal,
                    COUNT(latency_ns) OVER (PARTITION BY dimension,tag) AS measured
                FROM tagged
            ), groups AS (
                SELECT dimension,tag,COUNT(*) AS requests,SUM(failed) AS errors,COUNT(latency_ns) AS samples,
                    COALESCE(SUM(CAST(latency_ns AS DECIMAL(38,0))),0) AS sum_ns,SUM(midrank) AS rank_sum,
                    first_value(trace_id ORDER BY failed DESC,sample_ns DESC,trace_id,span_id) AS error_trace,
                    first_value(span_id ORDER BY failed DESC,sample_ns DESC,trace_id,span_id) AS error_span,
                    first_value(sample_ns ORDER BY failed DESC,sample_ns DESC,trace_id,span_id) AS error_ns,
                    MAX(CASE WHEN ordinal = floor((measured+1)*0.5) THEN latency_ns END) AS median_ns,
                    MAX(CASE WHEN ordinal = floor((measured+1)*0.5) THEN trace_id END) AS median_trace,
                    MAX(CASE WHEN ordinal = floor((measured+1)*0.5) THEN span_id END) AS median_span,
                    MAX(CASE WHEN ordinal = floor((measured+1)*0.5) THEN sample_ns END) AS median_sample_ns
                FROM ordered GROUP BY dimension,tag
            ), populations AS (
                SELECT *,SUM(requests) OVER dimension_rows AS service_requests,SUM(errors) OVER dimension_rows - errors AS rest_errors,
                    SUM(samples) OVER dimension_rows - samples AS rest_samples,SUM(sum_ns) OVER dimension_rows - sum_ns AS rest_ns
                FROM groups WINDOW dimension_rows AS (PARTITION BY dimension)
            ), comparisons AS (
                SELECT *,service_requests - requests AS rest_requests,
                    CAST(sum_ns AS DOUBLE)/NULLIF(samples,0)/1000000 AS mean_ms,
                    CAST(rest_ns AS DOUBLE)/NULLIF(rest_samples,0)/1000000 AS rest_mean_ms,
                    (rank_sum - 0.5*samples*(samples+rest_samples+1)) / NULLIF(CAST(samples AS DOUBLE)*rest_samples,0) AS rank_advantage
                FROM populations
            ), effects AS (
                SELECT *,CASE WHEN tag IS NOT NULL AND requests >= 12 AND rest_requests >= 12 THEN 1 ELSE 0 END AS comparable,
                    -- Compare the five-percentage-point floor with exact counts at its boundary.
                    20*(CAST(errors AS DECIMAL(38,0))*rest_requests - CAST(rest_errors AS DECIMAL(38,0))*requests)
                        >= CAST(requests AS DECIMAL(38,0))*rest_requests AS meaningful_error_gap
                FROM comparisons
            )
            """;

    // With fixed margins, sampling the errors or sampling the cohort gives two Chernoff bounds on the same hypergeometric tail.
    // For Mann–Whitney, exp(-z²/2) bounds the permutation tail with untied variance n*m*(N+1)/12.
    // Averaging ranks inside ties only reduces that bound's moment generating function.
    private static final String FINDINGS = """
            , scores AS (
                SELECT *,SUM(comparable) OVER () AS comparable_groups,
                    CASE WHEN comparable=1 AND errors>=3 AND meaningful_error_gap THEN
                        errors*ln((CAST(errors AS DOUBLE)/(errors+rest_errors))/(CAST(requests AS DOUBLE)/service_requests))
                        + greatest(CASE WHEN rest_errors=0 THEN 0 ELSE
                            rest_errors*ln((CAST(rest_errors AS DOUBLE)/(errors+rest_errors))/(CAST(rest_requests AS DOUBLE)/service_requests)) END,
                            CASE WHEN requests=errors THEN 0 ELSE (requests-errors)*ln((CAST(requests-errors AS DOUBLE)/requests)
                                /(CAST(service_requests-errors-rest_errors AS DOUBLE)/service_requests)) END)
                    END AS error_score,
                    CASE WHEN comparable=1 AND samples>=12 AND rest_samples>=12 AND rank_advantage>=0.15
                        AND mean_ms-rest_mean_ms >= greatest(1.0,0.20*rest_mean_ms)
                        AND median_ns/1000000.0-rest_mean_ms >= greatest(1.0,0.20*rest_mean_ms) THEN
                        6.0*samples*rest_samples/(samples+rest_samples+1)*rank_advantage*rank_advantage
                    END AS latency_score
                FROM effects
            ), evidence AS (
                SELECT s.*,k.kind,CASE WHEN k.kind='ERROR_RATE' THEN error_score ELSE latency_score END AS score,
                    CASE WHEN k.kind='ERROR_RATE' THEN error_trace ELSE median_trace END AS trace_id,
                    CASE WHEN k.kind='ERROR_RATE' THEN error_span ELSE median_span END AS span_id,
                    CASE WHEN k.kind='ERROR_RATE' THEN error_ns ELSE median_sample_ns END AS sample_ns
                FROM scores s CROSS JOIN (VALUES ('ERROR_RATE'),('LATENCY')) AS k(kind)
            ), decisions AS (
                SELECT *,CASE WHEN score >= ln(2.0*greatest(1,comparable_groups)/0.05) THEN 1 ELSE 0 END AS supported FROM evidence
            )
            SELECT service_requests,comparable_groups,SUM(supported) OVER () AS total_findings,supported,kind,dimension,tag,
                requests,errors,mean_ms,rest_requests,rest_errors,rest_mean_ms,trace_id,span_id,sample_ns
            FROM decisions ORDER BY supported DESC,score DESC NULLS LAST,requests DESC,dimension,tag NULLS LAST,kind
            LIMIT 20
            """;

    private static Map<Integer, Deployment> deployments(GreptimeSqlQueryExecutor executor, Scope scope, List<Map<String, Object>> winners) {
        var targets = new ArrayList<String>();
        for (int i = 0; i < winners.size(); i++) {
            var row = winners.get(i);
            if ("service.version".equals(row.get("dimension"))) {
                targets.add("(" + i + "," + literal((String) row.get("tag")) + "," + number(row, "sample_ns") + ")");
            }
        }
        if (targets.isEmpty()) {
            return Map.of();
        }
        // Each returned sample gets the latest explicit event for its version at or before that exact span.
        String sql = "SELECT t.idx,t.version,MAX(CAST(s.timestamp AS BIGINT)) AS at_ns,"
                + "first_value(s.log_record_uid ORDER BY s.timestamp DESC,s.log_record_uid) AS uid FROM " + GreptimeNativeLogs.SOURCE
                + " s JOIN (VALUES " + String.join(",", targets) + ") AS t(idx,version,sample_ns) ON "
                + attribute("s.resource_attributes", "service.version") + "=t.version AND CAST(s.timestamp AS BIGINT)<=t.sample_ns"
                + " WHERE " + identity(scope)
                + " AND s.event_name" + GreptimeServiceContext.DEPLOYED_EVENTS + " AND s.log_record_uid <> '' GROUP BY t.idx,t.version";
        var matches = new HashMap<Integer, Deployment>();
        for (var row : executor.executeStrict(sql)) {
            matches.put(Math.toIntExact(number(row, "idx")),
                    new Deployment(number(row, "at_ns") / 1_000_000L, (String) row.get("version"), (String) row.get("uid")));
        }
        return matches;
    }

    private static long number(Map<String, Object> row, String key) {
        return ((Number) row.get(key)).longValue();
    }

    private static Double mean(Map<String, Object> row, String key) {
        return row.get(key) == null ? null : ((Number) row.get(key)).doubleValue();
    }
}
