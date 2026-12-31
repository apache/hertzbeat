/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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

import tools.jackson.core.type.TypeReference;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.metrics.exemplars.MetricExemplars;
import org.apache.hertzbeat.observability.metrics.exemplars.MetricExemplars.Sample;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;

/** Select original OTLP points inside the inclusive console window. The observation may precede its parent point. */
public final class GreptimeMetricExemplars {
    private GreptimeMetricExemplars() {
    }

    public static MetricExemplars read(GreptimeSqlQueryExecutor sql, String workspace, String name, List<List<String>> alternatives, long start, long end) {
        if (!name.matches("[a-zA-Z_:][a-zA-Z0-9_:]*") || !GreptimeMetricLabels.hasWorkspace(alternatives) || workspace == null || workspace.isBlank()) {
            throw new IllegalArgumentException("Invalid metric exemplar scope");
        }
        // The provider owns name and unit translation, including the suffixes of classic histogram components.
        var metadata = sql.executeStrict("SELECT semantic_options FROM information_schema.table_semantics WHERE table_catalog='greptime'"
                + " AND table_schema=current_schema() AND table_name='" + name + "' AND source='opentelemetry'"
                + " AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='" + MetricExemplars.TABLE + "')");
        if (metadata.isEmpty()) {
            return new MetricExemplars("available", start, end, false, List.of());
        }
        var options = JsonUtil.fromJson((String) metadata.getFirst().get("semantic_options"));
        String original = options.path("metric.original_name").asText(null);
        String unit = options.path("metric.unit").asText("");
        String type = options.path("metric.type").asText("");
        String column = "json_get_string(parse_json(series), '";
        String predicates = GreptimeMetricLabels.predicates(alternatives, key -> switch (key) {
            case "hertzbeat_workspace_id" -> "workspace";
            case "le" -> name.endsWith("_bucket") ? "COALESCE(bucket_bound, " + column + "le'), '')" : "COALESCE(" + column + "le'), '')";
            default -> "COALESCE(" + column + key + "'), '')";
        });
        var rows = sql.executeStrict("SELECT arrow_cast(sample_time,'Int64') AS sample_ns, observed_ns, measured, unit,"
                + " CASE WHEN octet_length(series)<=8192 THEN series END AS series, trace_id, span_id, bucket_bound"
                + " FROM " + MetricExemplars.TABLE + " WHERE workspace=" + literal(workspace) + " AND unit=" + literal(unit)
                + " AND (" + instrument(name, original, type) + ") AND sample_time >= to_timestamp_millis(" + start + ")"
                + " AND sample_time <= to_timestamp_millis(" + end + ") AND (" + predicates + ")"
                + " ORDER BY sample_time DESC,observed_ns DESC,observation_key ASC LIMIT " + (MetricExemplars.LIMIT + 1));
        var samples = rows.stream().limit(MetricExemplars.LIMIT).map(row -> sample(row, name)).toList();
        return new MetricExemplars("available", start, end, rows.size() > samples.size(), samples);
    }

    private static String instrument(String name, String original, String type) {
        String family = switch (type) {
            case "histogram" -> "exponential_histogram";
            case "gauge", "counter" -> type;
            case "updowncounter", "updown_counter" -> "updowncounter";
            default -> null;
        };
        String base = family == null ? "FALSE" : "(instrument=" + literal(original == null ? name : original) + " AND kind=" + literal(family) + ")";
        boolean bucket = "histogram".equals(type) && name.endsWith("_bucket");
        boolean count = "counter".equals(type) && name.endsWith("_count");
        boolean sum = "counter".equals(type) && name.endsWith("_sum");
        if (!bucket && !count && !sum) {
            return base;
        }
        String classic = original == null ? name.substring(0, name.lastIndexOf('_')) : original;
        return base + " OR (kind='histogram' AND instrument=" + literal(classic) + (sum ? " AND has_sum" : "") + ")";
    }

    private static Sample sample(Map<String, Object> row, String name) {
        String series = (String) row.get("series");
        Map<String, String> labels = series == null ? new TreeMap<>() : new TreeMap<>(JsonUtil.fromJson(series, new TypeReference<Map<String, String>>() { }));
        if (name.endsWith("_bucket") && row.get("bucket_bound") instanceof String bucket) {
            labels.put("le", bucket);
        }
        return new Sample(row.get("sample_ns").toString(), row.get("observed_ns").toString(), (String) row.get("measured"),
                (String) row.get("unit"), labels, series == null, (String) row.get("trace_id"), (String) row.get("span_id"));
    }

    private static String literal(String text) {
        return "'" + text.replace("'", "''") + "'";
    }
}
