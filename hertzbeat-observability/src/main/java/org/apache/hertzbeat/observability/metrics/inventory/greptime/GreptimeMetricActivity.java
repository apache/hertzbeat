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

package org.apache.hertzbeat.observability.metrics.inventory.greptime;

import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;

/** Server-clock activity for the authenticated workspace in the selected external or self database. */
@Component
@Slf4j
public class GreptimeMetricActivity {
    private static final String TABLE = "hertzbeat_catalog_metric_activity";
    private static final String DDL = "CREATE TABLE IF NOT EXISTS " + TABLE + " (observed_at TIMESTAMP(3) TIME INDEX,"
            + " workspace STRING, kind STRING, metric_key STRING, PRIMARY KEY (workspace,kind,metric_key))";
    private static final int BATCH = 200;
    private final ObjectProvider<GreptimeSqlQueryExecutor> executors;

    public GreptimeMetricActivity(ObjectProvider<GreptimeSqlQueryExecutor> executors) {
        this.executors = executors;
    }

    public static Long cutoff(String activity, long now) {
        if (activity == null || "all".equals(activity)) {
            return null;
        }
        return switch (activity) {
            case "30", "60", "90" -> now - Duration.ofDays(Integer.parseInt(activity)).toMillis();
            default -> throw new ObservabilityQueryRequestException();
        };
    }

    public static boolean executed(OtlpMetricsConsoleDto response) {
        if (response == null || response.getResults() == null) {
            return false;
        }
        String provider = response.getDatasource();
        if (!WarehouseConstants.GREPTIME_PROMQL.equals(provider) && !"greptime-sql".equals(provider)) {
            return false;
        }
        String state = response.getEmptyStateReason();
        return Integer.valueOf(200).equals(response.getResults().getStatus())
                && (state == null || "no_matching_metrics".equals(state) || "current_time_range_no_data".equals(state));
    }

    public void received(String workspace, ExportMetricsServiceRequest request) {
        Set<String> keys = new LinkedHashSet<>();
        for (var resource : request.getResourceMetricsList()) {
            for (var scope : resource.getScopeMetricsList()) {
                scope.getMetricsList().forEach(metric -> keys.addAll(MetricReceiptKeys.input(metric, scope.getScope().getName())));
            }
        }
        record(workspace, "received", keys);
    }

    /** Confirm exact scalar instrument identities against receipts from this authenticated workspace. */
    public Set<String> receivedKeys(String workspace, Set<String> keys) {
        if (keys.isEmpty()) {
            return Set.of();
        }
        String list = keys.stream().map(GreptimeMetricActivity::literal).collect(Collectors.joining(","));
        try {
            return executors.getObject().executeStrict("SELECT DISTINCT metric_key FROM " + TABLE + " WHERE workspace="
                            + literal(workspace) + " AND kind='received' AND metric_key IN (" + list + ")").stream()
                    .map(row -> (String) row.get("metric_key")).collect(Collectors.toSet());
        } catch (HttpClientErrorException error) {
            if (missingTable(error)) {
                return Set.of();
            }
            throw error;
        }
    }

    public void queried(String workspace, String metric) {
        queried(workspace, Set.of(metric));
    }

    public void queried(String workspace, Set<String> metrics) {
        record(workspace, "queried", metrics);
    }

    private void record(String workspace, String kind, Set<String> keys) {
        if (workspace == null || workspace.isBlank() || keys.isEmpty()) {
            return;
        }
        long now = System.currentTimeMillis();
        try {
            var sql = executors.getObject();
            String prefix = "(to_timestamp_millis(" + now + ")," + literal(workspace) + ",'" + kind + "',";
            var rows = new ArrayList<String>(BATCH);
            for (String key : keys) {
                rows.add(prefix + literal(key) + ")");
                if (rows.size() == BATCH) {
                    insert(sql, rows);
                    rows.clear();
                }
            }
            if (!rows.isEmpty()) {
                insert(sql, rows);
            }
        } catch (RuntimeException failure) {
            // The native measurement already succeeded. Do not prompt a retry of an acknowledged OTLP batch.
            log.warn("Could not record metric {} activity: {}", kind, failure.getClass().getSimpleName());
        }
    }

    private static void insert(GreptimeSqlQueryExecutor sql, List<String> rows) {
        String insert = "INSERT INTO " + TABLE + " (observed_at,workspace,kind,metric_key) VALUES " + String.join(",", rows);
        long affected;
        try {
            affected = sql.executeMutationStrict(insert);
        } catch (HttpClientErrorException error) {
            if (!missingTable(error)) {
                throw error;
            }
            sql.executeMutationStrict(DDL);
            affected = sql.executeMutationStrict(insert);
        }
        if (affected != rows.size()) {
            throw new IllegalStateException("Incomplete metric activity acknowledgement");
        }
    }

    /** Keep ordinary discovery available if the optional activity store fails. A filtered list requires valid evidence. */
    public OtlpMetricsInventoryDto inventory(String workspace, String activity, Function<Long, OtlpMetricsInventoryDto> discover) {
        Long cutoff = cutoff(activity, System.currentTimeMillis());
        Long since;
        try {
            since = recordingSince(workspace);
        } catch (TelemetryStorageUnavailableException failure) {
            if (cutoff != null) {
                throw failure;
            }
            var result = discover.apply(null);
            result.setActivityState("unavailable");
            return result;
        }
        var result = discover.apply(since == null ? null : cutoff);
        if (since == null) {
            result.setActivityState("no_history");
            if (cutoff != null) {
                result.setItems(List.of());
                result.setTruncated(false);
            }
            return result;
        }
        try {
            enrich(workspace, result);
            result.setActivitySince(since);
            result.setActivityState("ready");
        } catch (TelemetryStorageUnavailableException failure) {
            if (cutoff != null) {
                throw failure;
            }
            result.setActivityState("unavailable");
        }
        return result;
    }

    private Long recordingSince(String workspace) {
        try {
            var rows = executors.getObject().executeStrict("SELECT CAST(MIN(observed_at) AS BIGINT) AS since FROM " + TABLE
                    + " WHERE workspace=" + literal(workspace));
            if (rows.size() != 1 || !rows.getFirst().containsKey("since")) {
                throw new TelemetryStorageUnavailableException();
            }
            Object since = rows.getFirst().get("since");
            return since == null ? null : ((Number) since).longValue();
        } catch (HttpClientErrorException error) {
            if (missingTable(error)) {
                return null;
            }
            throw new TelemetryStorageUnavailableException();
        } catch (RuntimeException failure) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    static String unqueried(String workspace, long since) {
        return "t.table_name NOT IN (SELECT metric_key FROM " + TABLE + " WHERE workspace=" + literal(workspace)
                + " AND kind='queried' AND metric_key IS NOT NULL AND observed_at >= to_timestamp_millis(" + since + "))";
    }

    private void enrich(String workspace, OtlpMetricsInventoryDto inventory) {
        if (inventory.getItems().isEmpty()) {
            return;
        }
        Set<String> names = new LinkedHashSet<>();
        inventory.getItems().forEach(item -> {
            names.add(item.getMetricName());
            names.addAll(MetricReceiptKeys.table(item));
        });
        var received = new HashMap<String, Long>();
        var queried = new HashMap<String, Long>();
        String keys = names.stream().map(GreptimeMetricActivity::literal).collect(Collectors.joining(","));
        try {
            var rows = executors.getObject().executeStrict("SELECT kind,metric_key,CAST(MAX(observed_at) AS BIGINT) AS latest FROM "
                    + TABLE + " WHERE workspace=" + literal(workspace) + " AND metric_key IN (" + keys + ") GROUP BY kind,metric_key");
            for (var row : rows) {
                var target = switch ((String) row.get("kind")) {
                    case "queried" -> queried;
                    case "received" -> received;
                    default -> throw new TelemetryStorageUnavailableException();
                };
                if (!(row.get("metric_key") instanceof String key) || !names.contains(key) || !(row.get("latest") instanceof Number latest)
                        || target.put(key, latest.longValue()) != null) {
                    throw new TelemetryStorageUnavailableException();
                }
            }
        } catch (RuntimeException failure) {
            throw new TelemetryStorageUnavailableException();
        }
        for (var item : inventory.getItems()) {
            Long lastReceived = MetricReceiptKeys.table(item).stream().map(received::get).filter(Objects::nonNull).max(Long::compareTo).orElse(null);
            item.setActivity(new OtlpMetricsInventoryDto.Activity(lastReceived, queried.get(item.getMetricName())));
        }
    }

    private static boolean missingTable(HttpClientErrorException error) {
        var body = JsonUtil.fromJsonQuietly(error.getResponseBodyAsString());
        return error.getStatusCode().value() == 400 && body != null && body.path("code").asInt() == 4001
                && body.path("error").asText("").endsWith("." + TABLE);
    }

    private static String literal(String value) {
        return "'" + value.replace("'", "''") + "'";
    }
}
