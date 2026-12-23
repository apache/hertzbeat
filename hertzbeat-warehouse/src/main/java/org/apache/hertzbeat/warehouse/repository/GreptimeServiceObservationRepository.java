/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

package org.apache.hertzbeat.warehouse.repository;

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.LOG_TABLE_NAME;
import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.TRACE_TABLE_NAME;

import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeNativeLogs;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

/** Groups native OTLP signals by resource identity in one workspace and time window. */
@Repository
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
public class GreptimeServiceObservationRepository {
    public static final long MAX_WINDOW_MILLIS = java.time.Duration.ofDays(30).toMillis();

    private static final String METRICS = "greptime_physical_table";
    private static final List<String> SIGNALS = List.of("metrics", "logs", "traces");
    private final GreptimeSqlQueryExecutor executor;

    /** With an exact name, missing dimensions mean absent values. A list may span environments. */
    public record Scope(String workspace, long start, long end, String environment, String exactName, String exactNamespace) {
        public Scope {
            if (workspace == null || workspace.isBlank() || start < 0 || end <= start || end - start > Duration.ofDays(30).toMillis()) {
                throw new IllegalArgumentException("Invalid service observation scope");
            }
        }
    }

    /** The signals that actually reported this deployment. */
    public record Row(String name, String namespace, String environment, List<String> signals) {
    }

    public List<Row> find(Scope scope, int limit, int offset) {
        if (limit < 1 || limit > 101 || offset < 0) {
            throw new IllegalArgumentException("Invalid service observation page");
        }
        var columns = new HashMap<String, Set<String>>();
        for (var row : executor.executeStrict("SELECT table_name, column_name FROM information_schema.columns"
                + " WHERE table_catalog = 'greptime' AND table_schema = current_schema() AND table_name IN ("
                + literal(METRICS) + "," + literal(LOG_TABLE_NAME) + "," + literal(TRACE_TABLE_NAME) + ")")) {
            columns.computeIfAbsent((String) row.get("table_name"), ignored -> new HashSet<>()).add((String) row.get("column_name"));
        }
        var sources = new ArrayList<String>();
        if (columns.getOrDefault(TRACE_TABLE_NAME, Set.of()).contains("resource_attributes")) {
            sources.add(source(scope, GreptimeServiceSpans.observations(scope.workspace(), scope.start(), scope.end()) + " spans",
                    "traces", GreptimeNativeLogs.WORKSPACE, "timestamp",
                    "json_get_string(resource_attributes, '$[\"service.namespace\"]')",
                    "json_get_string(resource_attributes, '$[\"deployment.environment.name\"]')"));
        }
        if (columns.getOrDefault(LOG_TABLE_NAME, Set.of()).contains("resource_attributes")) {
            sources.add(source(scope, LOG_TABLE_NAME, "logs", GreptimeNativeLogs.WORKSPACE, "timestamp",
                    "json_get_string(resource_attributes, '$[\"service.namespace\"]')",
                    "json_get_string(resource_attributes, '$[\"deployment.environment.name\"]')"));
        }
        var labels = columns.getOrDefault(METRICS, Set.of());
        if (labels.contains("service_name") && labels.contains("hertzbeat_workspace_id")) {
            sources.add(source(scope, METRICS, "metrics", "hertzbeat_workspace_id", "greptime_timestamp",
                    optional(labels, "service_namespace"), optional(labels, "deployment_environment_name")));
        }
        if (sources.isEmpty()) {
            return List.of();
        }
        String sql = "SELECT name, ns, env, MAX(metrics) AS metrics, MAX(logs) AS logs, MAX(traces) AS traces FROM ("
                + String.join(" UNION ALL ", sources) + ") observations GROUP BY name, ns, env"
                + " ORDER BY name, ns NULLS FIRST, env NULLS FIRST LIMIT " + limit + " OFFSET " + offset;
        return executor.executeStrict(sql).stream().map(GreptimeServiceObservationRepository::row).toList();
    }

    private static Row row(Map<String, Object> row) {
        return new Row((String) row.get("name"), (String) row.get("ns"), (String) row.get("env"),
                SIGNALS.stream().filter(key -> ((Number) row.get(key)).intValue() > 0).toList());
    }

    private static String source(Scope scope, String table, String signal, String workspace, String time, String ns, String env) {
        String where = " WHERE " + workspace + " = " + literal(scope.workspace()) + " AND " + time + " >= to_timestamp_millis("
                + scope.start() + ") AND " + time + " <= to_timestamp_millis(" + scope.end() + ") AND service_name <> ''";
        if (scope.exactName() != null) {
            where += " AND service_name = " + literal(scope.exactName()) + exact(ns, scope.exactNamespace());
        }
        if (scope.exactName() != null || scope.environment() != null) {
            where += exact(env, scope.environment());
        }
        return "SELECT DISTINCT service_name AS name, NULLIF(" + ns + ", '') AS ns, NULLIF(" + env + ", '') AS env, "
                + ("metrics".equals(signal) ? 1 : 0) + " AS metrics, " + ("logs".equals(signal) ? 1 : 0) + " AS logs, "
                + ("traces".equals(signal) ? 1 : 0) + " AS traces FROM " + table + where;
    }

    private static String exact(String column, String value) {
        return " AND COALESCE(" + column + ", '') = " + literal(value == null ? "" : value);
    }

    private static String optional(Set<String> labels, String key) {
        return labels.contains(key) ? key : "CAST(NULL AS STRING)";
    }

    private static String literal(String value) {
        return "'" + value.replace("'", "''") + "'";
    }
}
