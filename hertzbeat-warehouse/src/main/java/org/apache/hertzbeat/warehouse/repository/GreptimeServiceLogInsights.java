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

import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.attribute;
import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.literal;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeNativeLogs;

/** Compares error and fatal log rates within a single observed service. */
public final class GreptimeServiceLogInsights {
    private static final int LIMIT = 20;

    private GreptimeServiceLogInsights() {
    }

    /** Whether the selected application logs support an actionable comparison. */
    public enum Status { NO_DATA, INSUFFICIENT_DATA, READY }

    /** Severity-classified logs on one side of the comparison, including error and fatal counts. */
    public record Population(long logs, long errors) { }

    /** A statistically overrepresented tag and an exact, openable error record from its population. */
    public record Finding(String kind, String dimension, String value, Population cohort, Population comparison,
                          String logRecordUid, long seenAt) { }

    /** Workspace-scoped measurements and the supported findings for which exact records are available. */
    public record Result(long start, long end, Status status, long logs, long classifiedLogs, Long errors,
                         long comparableGroups, long totalFindings, List<Finding> findings) { }

    static Result read(GreptimeSqlQueryExecutor executor, Scope scope) {
        String labels = labels(scope);
        var rows = executor.executeStrict(labels + COMPARISONS);
        if (rows.isEmpty()) {
            return new Result(scope.start(), scope.end(), Status.NO_DATA, 0, 0, null, 0, 0, List.of());
        }
        var summary = rows.getFirst();
        long classified = number(summary, "classified");
        long comparable = number(summary, "comparable_groups");
        var winners = rows.stream().filter(row -> number(row, "supported") == 1).toList();
        var findings = samples(executor, scope, labels, winners);
        Status status = comparable == 0 || findings.size() < winners.size() ? Status.INSUFFICIENT_DATA : Status.READY;
        return new Result(scope.start(), scope.end(), status, number(summary, "service_logs"), classified,
                classified == 0 ? null : number(summary, "service_errors"), comparable, number(summary, "total_findings"), findings);
    }

    private static String labels(Scope scope) {
        String resource = "s.resource_attributes";
        String identity = GreptimeServiceObservationRepository.identity("s", scope, scope.exactName(), scope.exactNamespace(), scope.environment());
        String rows = GreptimeNativeLogs.acceptedRows(identity + " AND NOT (COALESCE(s.event_name,'')" + GreptimeServiceContext.DEPLOYED_EVENTS + ")");
        return "WITH records AS (SELECT CAST(s.timestamp AS BIGINT) AS ns,s.log_record_uid AS uid,"
                + "CASE WHEN s.severity_number BETWEEN 17 AND 24 THEN 1 WHEN s.severity_number BETWEEN 1 AND 16 THEN 0 END AS failed,"
                + attribute(resource, "service.version") + " AS version," + attribute(resource, "cloud.availability_zone") + " AS zone,"
                + attribute(resource, "k8s.cluster.name") + " AS cluster," + attribute(resource, "container.image.name") + " AS image,"
                + attribute("s.log_attributes", "exception.type") + " AS exception_type FROM (" + rows + ") s),"
                + """
                  labels AS (
                      SELECT ns,uid,failed,dimension,CASE dimension WHEN 'service.version' THEN version WHEN 'cloud.availability_zone' THEN zone
                          WHEN 'k8s.cluster.name' THEN cluster WHEN 'container.image.name' THEN image ELSE exception_type END AS label
                      FROM records CROSS JOIN (VALUES ('service.version'),('cloud.availability_zone'),('k8s.cluster.name'),
                          ('container.image.name'),('exception.type')) AS facets(dimension)
                  )
                  """;
    }

    // A one-sided two-sample Hoeffding bound tests each positive rate difference. Adjust for every comparable label tested.
    private static final String COMPARISONS = """
            , groups AS (
                SELECT dimension,CASE WHEN length(label)<=256 AND trim(label)<>'' THEN label END AS tag,
                    COUNT(*) AS records,COUNT(failed) AS measured,COALESCE(SUM(failed),0) AS errors FROM labels GROUP BY 1,2
            ), totals AS (
                SELECT *,SUM(records) OVER facet AS service_logs,SUM(measured) OVER facet AS classified,
                    SUM(errors) OVER facet AS service_errors FROM groups WINDOW facet AS (PARTITION BY dimension)
            ), peers AS (
                SELECT *,classified-measured AS rest,service_errors-errors AS rest_errors FROM totals
            ), rates AS (
                SELECT *,CASE WHEN tag IS NOT NULL AND measured>=12 AND rest>=12 THEN 1 ELSE 0 END AS comparable,
                    20*(CAST(errors AS DECIMAL(38,0))*rest - CAST(rest_errors AS DECIMAL(38,0))*measured)
                        >= CAST(measured AS DECIMAL(38,0))*rest AS meaningful_gap,
                    CAST(errors AS DOUBLE)/NULLIF(measured,0) - CAST(rest_errors AS DOUBLE)/NULLIF(rest,0) AS difference FROM peers
            ), scores AS (
                SELECT *,SUM(comparable) OVER () AS comparable_groups,CASE WHEN comparable=1 AND errors>=3 AND meaningful_gap
                    THEN 2.0*(CAST(measured AS DOUBLE)/classified)*rest*difference*difference END AS score FROM rates
            ), decisions AS (
                SELECT *,CASE WHEN score>=ln(greatest(1,comparable_groups)/0.05) THEN 1 ELSE 0 END AS supported FROM scores
            )
            SELECT service_logs,classified,service_errors,comparable_groups,SUM(supported) OVER () AS total_findings,
                supported,dimension,tag,measured,errors,rest,rest_errors FROM decisions
            ORDER BY supported DESC,score DESC NULLS LAST,measured DESC,dimension,tag NULLS LAST LIMIT """ + " " + LIMIT;

    private static List<Finding> samples(GreptimeSqlQueryExecutor executor, Scope scope, String labels, List<Map<String, Object>> winners) {
        if (winners.isEmpty()) {
            return List.of();
        }
        var targets = new ArrayList<String>(winners.size());
        for (int i = 0; i < winners.size(); i++) {
            var row = winners.get(i);
            targets.add("(" + i + "," + literal((String) row.get("dimension")) + "," + literal((String) row.get("tag")) + ")");
        }
        // Log detail selects by workspace, UID, and a half-open time window. A colliding UID in another
        // service in the same millisecond is just as ambiguous as one in this service.
        String sampleRows = GreptimeNativeLogs.acceptedRows("s.hertzbeat_workspace_id=" + literal(scope.workspace())
                + " AND s.timestamp>=to_timestamp_millis(" + scope.start() + ") AND s.timestamp<to_timestamp_millis(" + Math.addExact(scope.end(), 1) + ")"
                + " AND s.log_record_uid IN (SELECT uid FROM candidates)");
        String sql = labels + ", candidates AS (SELECT t.idx,l.uid,l.ns,l.ns-(l.ns%1000000) AS bucket_ns FROM labels l JOIN (VALUES "
                + String.join(",", targets) + ") AS t(idx,dimension,tag) ON t.dimension=l.dimension AND t.tag=l.label"
                + " WHERE l.failed=1 AND l.ns>=1000000 AND regexp_like(l.uid,'^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$')),"
                + " openable AS (SELECT k.uid,k.bucket_ns FROM (SELECT DISTINCT uid,bucket_ns FROM candidates) k JOIN (" + sampleRows
                + ") s ON s.log_record_uid=k.uid AND CAST(s.timestamp AS BIGINT)>=k.bucket_ns AND CAST(s.timestamp AS BIGINT)-k.bucket_ns<1000000"
                + " GROUP BY k.uid,k.bucket_ns HAVING COUNT(*)=1)"
                + " SELECT c.idx,first_value(c.uid ORDER BY c.ns DESC,c.uid) AS uid,MAX(c.ns) AS ns FROM candidates c"
                + " JOIN openable o ON c.uid=o.uid AND c.bucket_ns=o.bucket_ns GROUP BY c.idx ORDER BY c.idx";
        var findings = new ArrayList<Finding>();
        for (var sample : executor.executeStrict(sql)) {
            var row = winners.get(Math.toIntExact(number(sample, "idx")));
            findings.add(new Finding("ERROR_RATE", (String) row.get("dimension"), (String) row.get("tag"),
                    new Population(number(row, "measured"), number(row, "errors")), new Population(number(row, "rest"), number(row, "rest_errors")),
                    (String) sample.get("uid"), number(sample, "ns") / 1_000_000L));
        }
        return List.copyOf(findings);
    }

    private static long number(Map<String, Object> row, String key) {
        return ((Number) row.get(key)).longValue();
    }
}
