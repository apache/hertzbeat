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

import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.literal;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

/** Detects a repeated Kubernetes container waiting reason in raw kube-state-metrics gauge samples. */
@Repository
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
@RequiredArgsConstructor
public class GreptimeServiceInfrastructureInsights {
    private static final String RUNNING = "kube_pod_container_status_running";
    private static final String WAITING = "kube_pod_container_status_waiting_reason";
    private static final Set<String> REQUIRED = Set.of("namespace", "pod", "uid", "container", "greptime_timestamp",
            "greptime_value", "hertzbeat_workspace_id", "service_name");
    private static final String SCHEMA = """
            SELECT table_name,column_name FROM (
                SELECT c.table_name,c.column_name,BOOL_AND(COALESCE(CASE c.column_name
                    WHEN 'greptime_timestamp' THEN c.semantic_type='TIMESTAMP' AND c.data_type='timestamp(3)'
                    WHEN 'greptime_value' THEN c.semantic_type='FIELD' AND c.data_type='double'
                    ELSE c.semantic_type='TAG' AND c.data_type='string' END,false)) OVER (PARTITION BY c.table_name) AS compatible
                FROM information_schema.table_semantics s JOIN information_schema.columns c
                  ON c.table_catalog=s.table_catalog AND c.table_schema=s.table_schema AND c.table_name=s.table_name
                WHERE s.table_catalog='greptime' AND s.table_schema=current_schema() AND s.table_name IN ('%s','%s')
                  AND s.signal_type='metric' AND s.metadata_quality='declared'
                  AND json_get_string(parse_json(s.semantic_options),'$["metric.type"]')='gauge'
                  AND COALESCE(json_get_string(parse_json(s.semantic_options),'$["metric.unit"]'),'')=''
                  AND COALESCE(json_get_string(parse_json(s.semantic_options),'$["metric.original_name"]'),s.table_name)=s.table_name
                  AND (c.column_name IN ('greptime_timestamp','greptime_value','hertzbeat_workspace_id','service_name',
                       'service_namespace','deployment_environment_name','namespace','pod','uid','container')
                       OR (s.table_name='%s' AND c.column_name='reason'))
            ) fields WHERE compatible
            """.formatted(RUNNING, WAITING, WAITING);

    private final GreptimeSqlQueryExecutor executor;

    /** READY includes a measured running container or a confirmed waiting reason. */
    public enum Status { NO_DATA, INSUFFICIENT_DATA, READY }

    /** Kubernetes workload condition reported by a finding. */
    public enum Kind { CONTAINER_WAITING }

    /** Counts distinct container identities and distinct observed timestamps per identity in the requested window. */
    public record Result(long start, long end, Status status, long observedContainers, long observations, long totalFindings,
                         List<Finding> findings) { }

    /** First and last actual samples in the effective waiting episode, in epoch milliseconds. */
    public record Finding(Kind kind, String namespace, String pod, String uid, String container, String reason,
                          long samples, long firstSeenAt, long seenAt, String query) { }

    public Result read(Scope scope) {
        if (scope == null || scope.workspace() == null || scope.workspace().isBlank() || scope.exactName() == null || scope.exactName().isBlank()
                || scope.start() < 0 || scope.end() <= scope.start() || scope.end() - scope.start() > GreptimeServiceObservationRepository.MAX_WINDOW_MILLIS) {
            throw new IllegalArgumentException("Invalid infrastructure insight scope");
        }
        var columns = new HashMap<String, Set<String>>();
        for (var row : executor.executeStrict(SCHEMA)) {
            columns.computeIfAbsent((String) row.get("table_name"), ignored -> new HashSet<>()).add((String) row.get("column_name"));
        }
        var selects = new ArrayList<String>();
        for (String table : List.of(RUNNING, WAITING)) {
            Set<String> fields = columns.getOrDefault(table, Set.of());
            if (!fields.containsAll(REQUIRED) || table.equals(WAITING) && !fields.contains("reason")) {
                continue;
            }
            String dimensions = dimension(fields, "service_namespace", scope.exactNamespace())
                    + dimension(fields, "deployment_environment_name", scope.environment());
            String signal = table.equals(RUNNING) ? "'running' AS gauge,CAST(NULL AS VARCHAR) AS reason" : "'waiting' AS gauge,reason";
            selects.add("SELECT namespace,pod,uid,container,CAST(greptime_timestamp AS BIGINT) AS ts,greptime_value," + signal
                    + " FROM " + table + " WHERE hertzbeat_workspace_id=" + literal(scope.workspace()) + " AND service_name=" + literal(scope.exactName())
                    + dimensions + " AND greptime_timestamp BETWEEN to_timestamp_millis(" + scope.start() + ") AND to_timestamp_millis(" + scope.end() + ")"
                    + " AND trim(namespace)<>'' AND trim(pod)<>'' AND trim(uid)<>'' AND trim(container)<>''");
        }
        var rows = selects.isEmpty() ? List.<Map<String, Object>>of() : executor.executeStrict("WITH raw AS ("
                + String.join(" UNION ALL ", selects) + "), " + EPISODES);
        if (rows.isEmpty()) {
            return new Result(scope.start(), scope.end(), Status.NO_DATA, 0, 0, 0, List.of());
        }
        var counts = rows.getFirst();
        long total = number(counts, "total_findings");
        var findings = rows.stream().filter(row -> number(row, "finding") == 1).map(row -> finding(scope, row)).toList();
        return new Result(scope.start(), scope.end(), number(counts, "unresolved") == 0 ? Status.READY : Status.INSUFFICIENT_DATA,
                number(counts, "observed_containers"), number(counts, "observations"), total, findings);
    }

    private static String dimension(Set<String> fields, String key, String value) {
        if (!fields.contains(key)) {
            return value == null ? "" : " AND false";
        }
        return value == null ? " AND COALESCE(" + key + ",'')=''" : " AND " + key + "=" + literal(value);
    }

    private static Finding finding(Scope scope, Map<String, Object> row) {
        var labels = new TreeMap<String, String>();
        for (String key : List.of("namespace", "pod", "uid", "container", "reason")) {
            labels.put(key, (String) row.get(key));
        }
        String query = new ServiceMetricSelector(WAITING, labels).promql(scope);
        return new Finding(Kind.CONTAINER_WAITING, labels.get("namespace"), labels.get("pod"), labels.get("uid"), labels.get("container"),
                labels.get("reason"), number(row, "samples"), number(row, "first_seen_at"), number(row, "seen_at"), query);
    }

    private static long number(Map<String, Object> row, String key) {
        return ((Number) row.get(key)).longValue();
    }

    // Duplicate exporter series can share a sample instant. Require agreement and count that instant once.
    // The two reverse ranks agree only during the most recently observed uninterrupted run of the same state.
    private static final String EPISODES = """
            series AS (
                SELECT namespace,pod,uid,container,ts,gauge,reason,
                    CASE WHEN COUNT(greptime_value)=COUNT(*) AND MIN(greptime_value)=MAX(greptime_value)
                        AND MIN(greptime_value) IN (0,1) THEN MIN(greptime_value) END AS flag
                FROM raw GROUP BY namespace,pod,uid,container,ts,gauge,reason
            ), scrapes AS (
                SELECT namespace,pod,uid,container,ts,COUNT(*)-COUNT(flag) AS invalid,
                    MAX(CASE WHEN gauge='running' THEN flag END) AS running,
                    COUNT(CASE WHEN gauge='waiting' AND flag=1 THEN 1 END) AS active_reasons,
                    MAX(CASE WHEN gauge='waiting' AND flag=1 THEN reason END) AS reason
                FROM series GROUP BY namespace,pod,uid,container,ts
            ), states AS (
                SELECT namespace,pod,uid,container,ts,CASE
                    WHEN invalid=0 AND running=1 AND active_reasons=0 THEN 'RUNNING'
                    WHEN invalid=0 AND COALESCE(running,0)=0 AND active_reasons=1 AND reason IN
                        ('CrashLoopBackOff','ImagePullBackOff','ErrImagePull','InvalidImageName','CreateContainerConfigError',
                         'CreateContainerError','RunContainerError') THEN reason END AS state
                FROM scrapes
            ), ranked AS (
                SELECT *,COUNT(*) OVER (PARTITION BY namespace,pod,uid,container) AS observed,
                    ROW_NUMBER() OVER (PARTITION BY namespace,pod,uid,container ORDER BY ts DESC) AS recency,
                    ROW_NUMBER() OVER (PARTITION BY namespace,pod,uid,container,state ORDER BY ts DESC) AS state_recency
                FROM states
            ), episodes AS (
                SELECT namespace,pod,uid,container,state AS reason,MAX(observed) AS observed,COUNT(*) AS samples,
                    MIN(ts) AS first_seen_at,MAX(ts) AS seen_at,
                    CASE WHEN state<>'RUNNING' AND COUNT(*)>=2 THEN 1 ELSE 0 END AS finding
                FROM ranked WHERE recency=state_recency GROUP BY namespace,pod,uid,container,state
            )
            SELECT *,COUNT(*) OVER () AS observed_containers,SUM(observed) OVER () AS observations,SUM(finding) OVER () AS total_findings,
                SUM(CASE WHEN reason='RUNNING' OR finding=1 THEN 0 ELSE 1 END) OVER () AS unresolved
            FROM episodes ORDER BY finding DESC,seen_at DESC,namespace,pod,uid,container LIMIT 20
            """;
}
