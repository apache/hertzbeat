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
import java.util.List;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpMetricSemanticLabels;
import org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryRepository.Labels;
import org.apache.hertzbeat.observability.metrics.inventory.MetricTagPolicy;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;

/** SQL translation of trusted, already normalized console matchers. */
public final class GreptimeMetricLabels {
    private static final Pattern IDENTIFIER = Pattern.compile("[A-Za-z_][A-Za-z0-9_]*");
    private static final Pattern MATCHER = Pattern.compile("([A-Za-z_][A-Za-z0-9_]*)(=~|!~|!=|=)(\".*\")");
    private static final String WORKSPACE = OtlpMetricSemanticLabels.HERTZBEAT_WORKSPACE_ID;
    private static final Set<String> HIDDEN = Set.of(WORKSPACE, "hertzbeat_entity_id",
            "hertzbeat_entity_type", "hertzbeat_entity_name", "hertzbeat_collector_id");

    private GreptimeMetricLabels() {
    }

    static Labels query(GreptimeSqlQueryExecutor executor, String metric, List<List<String>> alternatives,
                        long start, long end, String label, int limit) {
        return query(executor, metric, alternatives, start, end, label, limit, MetricTagPolicy.ALL);
    }

    public static Labels query(GreptimeSqlQueryExecutor executor, String metric, List<List<String>> alternatives,
                               long start, long end, String label, int limit, MetricTagPolicy policy) {
        policy.requireQueryable(alternatives, null);
        try {
            return executor == null ? unavailable() : read(executor, metric, alternatives, start, end, label, limit, policy);
        } catch (RuntimeException failure) {
            return unavailable();
        }
    }

    private static Labels read(GreptimeSqlQueryExecutor executor, String metric, List<List<String>> alternatives,
                               long start, long end, String label, int limit, MetricTagPolicy policy) {
        if (!metric.matches("[A-Za-z_:][A-Za-z0-9_:]*") || limit < 1 || limit > 100
                || start <= 0 || end <= start || end - start > 86_400_000L
                || alternatives.isEmpty() || alternatives.size() > 16) {
            return unavailable();
        }
        if (!hasWorkspace(alternatives)) {
            return unavailable();
        }
        var rows = executor.executeStrict("SELECT column_name FROM information_schema.columns"
                + " WHERE table_catalog = 'greptime' AND table_schema = current_schema()"
                + " AND table_name = '" + metric + "' AND semantic_type = 'TAG' ORDER BY column_name LIMIT 129");
        if (rows.size() > 128) {
            return new Labels("scope_too_large", false, List.of());
        }
        Set<String> tags = rows.stream().map(row -> row.get("column_name"))
                .filter(String.class::isInstance).map(String.class::cast)
                .collect(Collectors.toSet());
        if (!tags.isEmpty() && !tags.contains(WORKSPACE)) {
            return unavailable();
        }
        List<String> columns = tags.stream().filter(GreptimeMetricLabels::visibleTag).filter(policy::allows).sorted().toList();
        if (label != null && !columns.contains(label)) {
            return new Labels("ready", false, List.of());
        }
        if (columns.isEmpty()) {
            return new Labels("ready", false, List.of());
        }
        String predicates = predicates(alternatives, tags);
        String where = "greptime_timestamp >= to_timestamp_millis(" + start + ") AND greptime_timestamp <= to_timestamp_millis("
                + end + ") AND (" + predicates + ")";
        if (label != null) {
            var values = executor.executeStrict("SELECT DISTINCT \"" + label + "\" AS value FROM \"" + metric
                    + "\" WHERE " + where + " AND \"" + label + "\" IS NOT NULL ORDER BY value LIMIT " + (limit + 1));
            var items = values.stream().map(row -> row.get("value")).filter(String.class::isInstance)
                    .map(String.class::cast).limit(limit).toList();
            return new Labels("ready", values.size() > limit, items);
        }
        String presence = columns.stream().map(column -> "MAX(CASE WHEN \"" + column
                + "\" IS NOT NULL THEN 1 ELSE 0 END) AS \"" + column + "\"")
                .collect(Collectors.joining(","));
        var counts = executor.executeStrict("SELECT " + presence + " FROM \"" + metric + "\" WHERE " + where);
        var items = columns.stream().filter(column -> !counts.isEmpty()
                && counts.getFirst().get(column) instanceof Number number && number.intValue() > 0).toList();
        return new Labels("ready", items.size() > limit, items.stream().limit(limit).toList());
    }

    static boolean visibleTag(String name) {
        return IDENTIFIER.matcher(name).matches() && !HIDDEN.contains(name);
    }

    static boolean hasWorkspace(List<List<String>> alternatives) {
        if (alternatives.isEmpty()) { return false; }
        String workspace = alternatives.getFirst().stream().filter(GreptimeMetricLabels::isWorkspaceMatcher).findFirst().orElse(null);
        return workspace != null && alternatives.stream().allMatch(branch -> branch.contains(workspace));
    }

    static String predicates(List<List<String>> alternatives, Set<String> tags) {
        return predicates(alternatives, name -> tags.contains(name) ? "COALESCE(\"" + name + "\", '')" : "''");
    }

    static String predicates(List<List<String>> alternatives, Function<String, String> column) {
        return alternatives.stream().map(branch -> "(" + conjunction(branch, column) + ")").collect(Collectors.joining(" OR "));
    }

    private static boolean isWorkspaceMatcher(String text) {
        var matcher = MATCHER.matcher(text);
        return matcher.matches() && WORKSPACE.equals(matcher.group(1)) && "=".equals(matcher.group(2))
                && !JsonUtil.fromJson(matcher.group(3), String.class).isBlank();
    }

    static List<String> matcherColumns(List<List<String>> alternatives) {
        return alternatives.stream().flatMap(List::stream).map(text -> parseMatcher(text).group(1))
                .filter(name -> !"__name__".equals(name)).distinct().sorted().toList();
    }

    private static Matcher parseMatcher(String text) {
        var matcher = MATCHER.matcher(text);
        if (!matcher.matches()) {
            throw new IllegalArgumentException("Invalid canonical metric matcher");
        }
        return matcher;
    }

    private static String conjunction(List<String> matchers, Function<String, String> columnFor) {
        List<String> predicates = new ArrayList<>();
        for (String text : matchers) {
            var matcher = parseMatcher(text);
            if ("__name__".equals(matcher.group(1))) {
                continue;
            }
            String value = JsonUtil.fromJson(matcher.group(3), String.class).replace("'", "''");
            String column = columnFor.apply(matcher.group(1));
            String operator = matcher.group(2);
            predicates.add(switch (operator) {
                case "=~" -> "regexp_like(" + column + ", '^(?:" + value + ")$')";
                case "!~" -> "NOT regexp_like(" + column + ", '^(?:" + value + ")$')";
                case "!=" -> column + " <> '" + value + "'";
                default -> column + " = '" + value + "'";
            });
        }
        return String.join(" AND ", predicates);
    }

    private static Labels unavailable() {
        return new Labels("unavailable", false, List.of());
    }
}
