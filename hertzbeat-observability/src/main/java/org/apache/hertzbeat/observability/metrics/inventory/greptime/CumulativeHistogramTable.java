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
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.springframework.web.client.HttpClientErrorException;

/** Selects physical histogram rows and their matching acknowledged reports in one native read. */
record CumulativeHistogramTable(List<String> tags, boolean classic, String timestamp) {
    static CumulativeHistogramTable read(GreptimeSqlQueryExecutor db, String metric) {
        var columns = db.executeStrict("SELECT column_name,semantic_type,data_type FROM information_schema.columns WHERE table_catalog='greptime'"
                + " AND table_schema=current_schema() AND table_name='" + metric + "' LIMIT 131");
        var tags = new TreeSet<String>();
        var fields = new TreeSet<String>();
        String type = "";
        for (var column : columns) {
            String name = (String) column.get("column_name");
            if ("TAG".equals(column.get("semantic_type"))) {
                tags.add(name);
            } else if ("FIELD".equals(column.get("semantic_type"))) {
                fields.add(name);
            } else if ("greptime_timestamp".equals(name)) {
                type = Objects.toString(column.get("data_type"), "");
            }
        }
        boolean classic = metric.endsWith("_bucket") && tags.remove("le");
        if (columns.size() > 130 || !tags.contains("hertzbeat_workspace_id") || !type.matches("timestamp\\([369]\\)")
                || !fields.contains(classic ? "greptime_value" : "greptime_native_histogram")) {
            throw new TelemetryStorageUnavailableException();
        }
        return new CumulativeHistogramTable(List.copyOf(tags), classic, type);
    }

    List<Map<String, Object>> reports(GreptimeSqlQueryExecutor db, String workspace, String metric, String instrument,
                                      List<List<String>> matchers, List<String> groups, long start, long end) {
        try {
            return db.executeStrict(query(workspace, metric, instrument, matchers, groups, start, end));
        } catch (HttpClientErrorException failure) {
            if (!GreptimeCounterEpochs.isMissingTable(failure, GreptimeCumulativeDistribution.TABLE)) {
                throw failure;
            }
            // A pre-feature store can prove absence without knowing any producer epochs. A retained sample still needs its origin.
            String left = "timestamp(9)".equals(timestamp) ? ">" : ">=";
            String exists = "SELECT 1 AS present FROM \"" + metric + "\" WHERE greptime_timestamp " + left + " to_timestamp_millis(" + start
                    + ") AND greptime_timestamp <= to_timestamp_millis(" + end + ") AND (" + GreptimeMetricLabels.predicates(matchers, Set.copyOf(tags)) + ") LIMIT 1";
            if (db.executeStrict(exists).isEmpty()) {
                return List.of();
            }
            throw failure;
        }
    }

    String query(String workspace, String metric, String instrument, List<List<String>> matchers, List<String> groups, long start, long end) {
        var physical = new ArrayList<String>();
        for (int i = 0; i < tags.size(); i++) {
            physical.add("\"" + tags.get(i).replace("\"", "\"\"") + "\" AS k" + i);
        }
        var keys = groups.stream().map(group -> "k" + tags.indexOf(group)).toList();
        String keyColumns = keys.isEmpty() ? "" : String.join(",", keys) + ",";
        var output = new StringBuilder();
        for (int i = 0; i < keys.size(); i++) {
            output.append(keys.get(i)).append(" AS g").append(i).append(',');
        }
        String projection = classic ? "le AS bound, greptime_value AS value" : "greptime_native_histogram AS h";
        String mass = classic ? "CASE WHEN lower(bound) IN ('inf','+inf') THEN value END" : "h['count_i64']";
        String vectors = classic ? "array_agg(bound ORDER BY bound) AS bounds,array_agg(value ORDER BY bound) AS masses" : "(array_agg(h))[1] AS histogram";
        String width = classic ? "1" : "1+coalesce(array_length(h['positive_buckets_i64']),0)+coalesce(array_length(h['negative_buckets_i64']),0)"
                + "+coalesce(array_length(h['positive_span_offsets']),0)+coalesce(array_length(h['negative_span_offsets']),0)"
                + "+coalesce(array_length(h['positive_buckets_f64']),0)+coalesce(array_length(h['negative_buckets_f64']),0)+coalesce(array_length(h['custom_values']),0)";
        String gated = classic ? "CASE WHEN sized THEN bounds END AS bounds,CASE WHEN sized THEN masses END AS masses" : "CASE WHEN sized THEN histogram END AS histogram";
        String form = tags.contains("otlp_aggregation_temporality") ? "COALESCE(otlp_aggregation_temporality,'cumulative')" : "'cumulative'";
        String origin = "workspace='" + workspace.replace("'", "''") + "' AND instrument='" + instrument + "'";
        // A coarse table can contain an original sample just after the left edge under its rounded-down native timestamp.
        boolean nanos = "timestamp(9)".equals(timestamp);
        String left = "to_timestamp_millis(" + start + ")";
        String rawFields = classic ? "bound,value" : "h";
        return "WITH raw AS (SELECT " + String.join(",", physical) + ",greptime_timestamp AS tick," + projection + "," + form + " AS form"
                + " FROM \"" + metric + "\" WHERE greptime_timestamp <= to_timestamp_millis(" + end + ") AND ("
                + GreptimeMetricLabels.predicates(matchers, Set.copyOf(tags)) + ")),"
                + " identified AS (SELECT " + keyColumns + GreptimeMetricRollups.streamIdentity(tags) + " AS id,tick," + rawFields + ",form FROM raw),"
                + " active AS (SELECT * FROM identified WHERE tick " + (nanos ? ">" : ">=") + left + " LIMIT " + (GreptimeCumulativeDistribution.MAX_BUCKETS + 1) + "),"
                + " prior AS (SELECT id,max(tick) AS tick FROM identified WHERE tick " + (nanos ? "<=" : "<") + left
                + " AND id IN (SELECT id FROM active) GROUP BY id),"
                + " selected AS (SELECT r.* FROM identified r LEFT JOIN prior p ON r.id=p.id AND r.tick=p.tick"
                + " WHERE r.tick " + (nanos ? ">" : ">=") + left + " OR p.id IS NOT NULL"
                + " LIMIT " + (GreptimeCumulativeDistribution.MAX_BUCKETS + 1) + "),"
                + " reports AS (SELECT " + keyColumns + "id,tick,count(*) AS parts,count(" + mass + ") AS measured,max(" + mass
                + ") AS mass,min(form) AS form,sum(" + width + ") AS width," + vectors + " FROM selected GROUP BY " + keyColumns + "id,tick),"
                + " origins AS (SELECT stream_id,producer,sample_time,payload FROM " + GreptimeCumulativeDistribution.TABLE + " WHERE " + origin + "),"
                + " matched AS (SELECT reports.*,producer,CAST(sample_time AS BIGINT) AS source_ns,payload FROM reports LEFT JOIN origins"
                + " ON id=stream_id AND tick=CAST(sample_time AS " + timestamp + ") LIMIT " + (GreptimeCumulativeDistribution.MAX_REPORTS + 1) + "),"
                + " budget AS (SELECT *,sum(width) OVER () <= " + GreptimeCumulativeDistribution.MAX_BUCKETS + " AND sum(length(payload)) OVER () <= 4194304 AS sized FROM matched)"
                + " SELECT " + output + "id,CAST(CAST(tick AS TIMESTAMP(9)) AS BIGINT) AS native_ns,parts,measured,mass,form,producer,source_ns,"
                + "CASE WHEN sized THEN payload END AS payload," + gated + " FROM budget ORDER BY id,native_ns";
    }
}
