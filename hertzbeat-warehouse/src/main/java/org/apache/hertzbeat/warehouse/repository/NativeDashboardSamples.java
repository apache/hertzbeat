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

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.entity.metric.NativeMetricSystemDimensions;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.warehouse.db.GreptimeQueryGuard;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionException;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Repository;

/** Exact native collection timestamps and values, restricted to proven monitor ownership. */
@Repository
public class NativeDashboardSamples {
    private static final int POINT_LIMIT = 1200;
    private final ObjectProvider<GreptimeSqlQueryExecutor> executors;

    public NativeDashboardSamples(ObjectProvider<GreptimeSqlQueryExecutor> executors) {
        this.executors = executors;
    }

    /** One collected value, optionally split by a template dimension. */
    public record Point(long timestamp, double value, String dimension) { }

    /** Newest matching points in chronological order. */
    public record Result(List<Point> points, boolean truncated) { }

    public Result read(String workspace, long id, String table, String field, String dimension, long start, long end) {
        if (workspace == null || workspace.isBlank() || id <= 0 || start <= 0 || end <= start || end - start > 86_400_000L) {
            throw new IllegalArgumentException("Invalid native monitor query window or scope");
        }
        String name = identifier(table);
        String value = identifier(field);
        String split = dimension == null ? null : identifier(dimension);
        var executor = executors.getIfAvailable();
        if (executor == null) {
            throw new TelemetryStorageUnavailableException();
        }
        // A new monitor can have a template before its first sample creates the Greptime table.
        Set<Object> columns = readRows(executor, "SELECT column_name FROM information_schema.columns "
                + "WHERE table_schema = current_schema() AND table_name = " + literal(table)).stream()
                .map(row -> row.get("column_name")).collect(Collectors.toSet());
        if (!columns.containsAll(List.of(NativeMetricSystemDimensions.WORKSPACE_ID, NativeMetricSystemDimensions.MONITOR_ID,
                field)) || dimension != null && !columns.contains(dimension)) {
            return new Result(List.of(), false);
        }
        String sql = "SELECT CAST(ts AS BIGINT) AS collected_at, AVG(" + value + ") AS reading"
                + (split == null ? "" : ", " + split + " AS split_value") + " FROM " + name
                + " WHERE hertzbeat_workspace_id = " + literal(workspace) + " AND hertzbeat_monitor_id = " + literal(Long.toString(id))
                + " AND ts BETWEEN to_timestamp_millis(" + start + ") AND to_timestamp_millis(" + end + ")"
                + " AND " + value + " IS NOT NULL GROUP BY ts" + (split == null ? "" : ", " + split)
                + " ORDER BY ts DESC" + (split == null ? "" : ", split_value") + " LIMIT " + (POINT_LIMIT + 1);
        var rows = readRows(executor, sql);
        var points = new ArrayList<Point>();
        for (var row : rows.subList(0, Math.min(rows.size(), POINT_LIMIT))) {
            if (!(row.get("collected_at") instanceof Number timestamp) || !(row.get("reading") instanceof Number reading)
                    || !Double.isFinite(reading.doubleValue())) {
                throw new TelemetryStorageUnavailableException();
            }
            points.add(new Point(timestamp.longValue(), reading.doubleValue(), (String) row.get("split_value")));
        }
        Collections.reverse(points);
        return new Result(points, rows.size() > POINT_LIMIT);
    }

    private static List<Map<String, Object>> readRows(GreptimeSqlQueryExecutor executor, String sql) {
        try {
            return executor.executeStrict(sql);
        } catch (GreptimeQueryGuard.QueryRejectedException rejected) {
            throw new ObservabilityQueryAdmissionException("metrics", ObservabilityQueryAdmissionException.Reason.OVERLOADED, rejected);
        } catch (RuntimeException unavailable) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    private static String literal(String value) {
        return "'" + value.replace("'", "''") + "'";
    }

    private static String identifier(String key) {
        if (key == null || key.isBlank() || key.length() > 1024 || key.chars().anyMatch(Character::isISOControl)) {
            throw new IllegalArgumentException("Invalid native metric identifier");
        }
        return "\"" + key.replace("\"", "\"\"") + "\"";
    }
}
