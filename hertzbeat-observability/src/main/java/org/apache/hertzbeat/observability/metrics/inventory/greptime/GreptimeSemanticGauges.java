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

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.metrics.inventory.MetricTagPolicy;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.MetricEquivalences.Kind;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.MetricEquivalences.Member;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.MetricEquivalences.Selection;
import org.apache.hertzbeat.observability.metrics.rank.MetricRankPopulation;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.db.GreptimeQueryGuard;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionException;

/** Align equivalent scalar observations by producer before evaluating the requested spatial aggregation. */
public final class GreptimeSemanticGauges {
    private static final Set<String> REDUCERS = Set.of("min", "max", "sum", "avg", "count");
    private static final long LOOKBACK_MS = 300_000;
    private static final String NO_TAG = "CAST(NULL AS STRING)";
    private static final Set<String> TIME_TYPES = Set.of("timestamp(3)", "timestamp(6)", "timestamp(9)");

    private GreptimeSemanticGauges() { }

    /** The trusted matchers and tag policy for one physical metric. */
    public record Scope(List<List<String>> matchers, MetricTagPolicy policy) { }

    /** Every member gets the caller's scope and its own tag policy, including for an empty read. */
    public static DatasourceQueryData read(GreptimeSqlQueryExecutor db, String name, Function<String, Scope> scope,
                                          String groupBy, String aggregate, long start, long end, long step, int limit) {
        var mapping = MetricEquivalences.resolve(name);
        if (mapping == null || !REDUCERS.contains(aggregate) || start <= 0 || end <= start || end > 9_007_199_254_740_991L
                || step < 1 || step > 86_400_000 || (end - start) / step >= 1200 || limit < 1 || limit > MetricRankPopulation.MAX_GROUPS) {
            throw new ObservabilityQueryRequestException();
        }
        var groups = Arrays.stream(groupBy.split(",")).map(String::trim).filter(key -> !"__name__".equals(key)).distinct().toList();
        var inputs = new ArrayList<String>();
        for (var member : mapping.members()) {
            for (String table : member.tables()) {
                var source = scope.apply(table);
                if (!GreptimeMetricLabels.hasWorkspace(source.matchers())) { throw new ObservabilityQueryRequestException(); }
                source.policy().requireQueryable(source.matchers(), groupBy);
                var tags = Set.copyOf(GreptimeMetricRollups.metricTags(sql -> readRows(db, sql), table, TIME_TYPES));
                if (!tags.isEmpty()) {
                    requireVisibleAliases(source, tags, groups);
                    inputs.add(input(mapping, member, table, tags, source.matchers(), groups, start, end));
                }
            }
        }
        var rows = inputs.isEmpty() ? List.<Map<String, Object>>of()
                : readRows(db, evaluate(inputs, mapping.kind(), groups.size(), aggregate, start, end, step, limit));
        if (rows.size() > MetricRankPopulation.MAX_POINTS || rows.stream().anyMatch(row -> row.get("bucket") == null)) {
            throw new TelemetryStorageUnavailableException();
        }
        var data = GreptimeMetricRollups.frames(rows, groups, groups, List.of(), step, name, false, false);
        var unit = "count".equals(aggregate) ? "1" : mapping.unit();
        for (var frame : data.getFrames()) { frame.getSchema().getFields().getLast().setUnit(unit); }
        return data;
    }

    private static List<Map<String, Object>> readRows(GreptimeSqlQueryExecutor db, String sql) {
        try {
            return db.executeStrict(sql);
        } catch (GreptimeQueryGuard.QueryRejectedException overloaded) {
            throw new ObservabilityQueryAdmissionException("metrics", ObservabilityQueryAdmissionException.Reason.OVERLOADED, overloaded);
        } catch (GreptimeQueryGuard.QueryInterruptedException interrupted) {
            throw new ObservabilityQueryAdmissionException("metrics", ObservabilityQueryAdmissionException.Reason.CANCELLED, interrupted);
        } catch (RuntimeException unavailable) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    private static void requireVisibleAliases(Scope source, Set<String> tags, List<String> groups) {
        var requested = new ArrayList<>(groups);
        requested.addAll(GreptimeMetricLabels.matcherColumns(source.matchers()));
        boolean hidden = requested.stream().flatMap(key -> Arrays.stream(aliases(key))).filter(tags::contains)
                .anyMatch(key -> !source.policy().allows(key));
        if (hidden) { throw new ObservabilityQueryRequestException(); }
    }

    private static String input(Selection mapping, Member member, String table, Set<String> tags, List<List<String>> filters,
                                List<String> groups, long start, long end) {
        Function<String, String> column = key -> ("state".equals(key) || "cpu_mode".equals(key)) && member.state() != null
                ? "'" + member.state() + "'" : coalesce(tags, aliases(key));
        String groupColumns = IntStream.range(0, groups.size()).mapToObj(i -> ", " + column.apply(groups.get(i)) + " AS k" + i).collect(Collectors.joining());
        String state = mapping.kind() == Kind.CPU ? column.apply("state") : "''";
        String dimensions = switch (mapping.kind()) {
            case HOST_LOAD -> "'' AS dim_key";
            case CPU -> "coalesce(" + column.apply("cpu") + ", '') AS dim_key";
            case GOROUTINES -> column.apply("process_pid") + " AS pid_key, " + column.apply("service_instance_id") + " AS instance_key";
        };
        String scale = mapping.requested().unitsPerCanonical() == member.unitsPerCanonical() ? ""
                : mapping.requested().unitsPerCanonical() == 1 ? " / 100.0" : " * 100.0";
        String condition = mapping.requested().state() != null && member.otel() ? " AND " + state + "='" + mapping.requested().state() + "'" : "";
        // The evaluation grid is in milliseconds. A submillisecond observation first applies at the next millisecond.
        String millis = "CAST(greptime_timestamp AS TIMESTAMP(3))";
        return "SELECT greptime_timestamp AS observed_at, CAST(" + millis + " AS BIGINT)"
                + " + CASE WHEN greptime_timestamp > " + millis + " THEN 1 ELSE 0 END AS tick, greptime_value" + scale + " AS value, "
                + column.apply("host") + " AS host_name_key, " + column.apply("host_id") + " AS host_id_key, "
                + dimensions + ", " + state + " AS state_key, " + (member.otel() ? 0 : 1) + " AS priority" + groupColumns
                + " FROM \"" + table + "\" WHERE greptime_timestamp BETWEEN to_timestamp_millis("
                + Math.max(0, start - LOOKBACK_MS) + ") AND to_timestamp_millis(" + end + ") AND ("
                + GreptimeMetricLabels.predicates(filters, key -> "coalesce(" + column.apply(key) + ", '')") + ")" + condition;
    }

    private static String[] aliases(String name) {
        return switch (name) {
            case "host", "host_name" -> new String[]{"host_name", "host"};
            case "state", "cpu_mode" -> new String[]{"state", "cpu_mode"};
            case "cpu", "cpu_logical_number", "core" -> new String[]{"cpu_logical_number", "cpu", "core"};
            default -> new String[]{name};
        };
    }

    private static String coalesce(Set<String> tags, String... keys) {
        var columns = Arrays.stream(keys).filter(tags::contains).map(k -> "nullif(\"" + k.replace("\"", "\"\"") + "\", '')").toList();
        return switch (columns.size()) {
            case 0 -> NO_TAG;
            case 1 -> columns.getFirst();
            default -> "coalesce(" + String.join(", ", columns) + ")";
        };
    }

    private static String evaluate(List<String> inputs, Kind kind, int groups, String aggregate, long start, long end, long step, int limit) {
        String keys = IntStream.range(0, groups).mapToObj(i -> "k" + i).collect(Collectors.joining(", "));
        String projected = keys.isEmpty() ? "" : ", " + keys;
        String nullKeys = IntStream.range(0, groups).mapToObj(i -> ", " + NO_TAG + " AS k" + i).collect(Collectors.joining());
        String id = "producer, dim_key, state_key";
        String cpuAmbiguity = kind == Kind.CPU ? " OR EXISTS (SELECT 1 FROM named GROUP BY producer, state_key "
                + "HAVING min(dim_key)='' AND max(dim_key)<>'')" : "";
        return "WITH inputs AS (SELECT * FROM (" + String.join(" UNION ALL ", inputs) + ") u LIMIT " + (MetricRankPopulation.MAX_POINTS + 1) + "), "
                + "hosts AS (SELECT host_name_key, min(host_id_key) AS one_id, count(DISTINCT host_id_key) AS ids FROM inputs GROUP BY host_name_key), "
                + "hosted AS (SELECT i.*, CASE WHEN i.host_id_key IS NOT NULL THEN concat('id:',i.host_id_key) WHEN h.ids=1 THEN concat('id:',h.one_id) "
                + "WHEN i.host_name_key IS NOT NULL AND h.ids=0 THEN concat('name:',i.host_name_key) END AS producer "
                + "FROM inputs i LEFT JOIN hosts h ON i.host_name_key=h.host_name_key), "
                + producerDimensions(kind)
                + "bad AS (SELECT 1 AS invalid WHERE (SELECT count(*) FROM inputs)>" + MetricRankPopulation.MAX_POINTS
                + " OR EXISTS (SELECT 1 FROM named WHERE producer IS NULL OR dim_key IS NULL OR state_key IS NULL)"
                + " OR EXISTS (SELECT 1 FROM named GROUP BY " + id + ",observed_at,priority HAVING count(*)>1)"
                + " OR (SELECT count(*) FROM (SELECT DISTINCT " + id + " FROM named) producers)>" + MetricRankPopulation.MAX_GROUPS + cpuAmbiguity + "), "
                + "duplicates AS (SELECT *,row_number() OVER (PARTITION BY " + id + ",observed_at ORDER BY priority) AS choice FROM named WHERE NOT EXISTS (SELECT 1 FROM bad)), "
                + "observed AS (SELECT *,lead(tick) OVER (PARTITION BY " + id + " ORDER BY observed_at) AS next_tick FROM duplicates WHERE choice=1), "
                + "coverage AS (SELECT *,greatest(0,tick-" + start + "+" + (step - 1) + ")/" + step + " AS lo, "
                + "(least(tick+" + (LOOKBACK_MS - 1) + "," + end + ",coalesce(next_tick-1," + end + "))-" + start + ")/" + step + " AS hi "
                + "FROM observed WHERE value IS NOT NULL AND (next_tick IS NULL OR next_tick>" + start + ") AND tick+" + (LOOKBACK_MS - 1) + ">=" + start + "), "
                + "ticks AS (SELECT value" + projected + ", " + start + "+" + step + "*unnest(generate_series(lo,hi)) AS bucket FROM coverage WHERE lo<=hi), "
                + "spatial AS (SELECT bucket" + projected + ", " + aggregate + "(value) AS value FROM ticks GROUP BY bucket" + projected + "), "
                + "ranked AS (SELECT *,dense_rank() OVER (" + (keys.isEmpty() ? "" : "ORDER BY " + keys) + ") AS series_rank FROM spatial) "
                + "SELECT * FROM (SELECT bucket" + projected + ", value FROM ranked WHERE series_rank<=" + limit
                + " UNION ALL SELECT CAST(NULL AS BIGINT) AS bucket" + nullKeys + ", CAST(NULL AS DOUBLE) AS value FROM bad) result "
                + "ORDER BY " + (keys.isEmpty() ? "" : keys + ", ") + "bucket LIMIT " + (MetricRankPopulation.MAX_POINTS + 1);
    }

    private static String producerDimensions(Kind kind) {
        if (kind != Kind.GOROUTINES) { return "named AS (SELECT * FROM hosted), "; }
        // An instance ID and a PID can identify the same runtime. Bridge them only on an observed association on this host.
        return "instances AS (SELECT producer,instance_key,min(pid_key) AS linked_pid,count(DISTINCT pid_key) AS pids "
                + "FROM hosted GROUP BY producer,instance_key), "
                + "named AS (SELECT h.*, CASE WHEN h.pid_key IS NOT NULL THEN concat('pid:',h.pid_key) "
                + "WHEN i.pids=1 THEN concat('pid:',i.linked_pid) WHEN i.pids=0 AND h.instance_key IS NOT NULL THEN concat('instance:',h.instance_key) "
                + "END AS dim_key FROM hosted h LEFT JOIN instances i ON h.producer=i.producer AND h.instance_key=i.instance_key), ";
    }
}
