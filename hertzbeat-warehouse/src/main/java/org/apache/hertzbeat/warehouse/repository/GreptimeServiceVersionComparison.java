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

package org.apache.hertzbeat.warehouse.repository;

import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.literal;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;

/** Compares two explicitly reported versions using the selected service's deduplicated server spans. */
public final class GreptimeServiceVersionComparison {
    private static final int GROUP_LIMIT = 20;
    private static final String ERROR = "span_status_code IN ('STATUS_CODE_ERROR','ERROR')";
    private static final String COUNTS = "COUNT(*) AS requests,COUNT(CASE WHEN " + ERROR + " THEN 1 END) AS errors";
    private static final String P95 = GreptimeServiceSpans.percentile("duration_nano") + " AS p95_ms";
    private static final String SAMPLE_ORDER = " ORDER BY timestamp DESC,trace_id,span_id)";

    private GreptimeServiceVersionComparison() {
    }

    /** Request totals from one version of the selected service. */
    public record Total(String version, long requests, long errors, Double latencyP95Ms) {
    }

    /** Aligned request and error counts. A bucket exists only when a request was observed. */
    public record Bucket(String version, long start, long requests, long errors) {
    }

    /** One measured endpoint and version. A missing side has no row. */
    public record Endpoint(String version, String name, long requests, long errors, Double latencyP95Ms) {
    }

    /** Same-version request failures and an attributable representative Span. */
    public record ErrorType(String version, String name, long requests, String traceId, String spanId, long seenAt) {
    }

    /** Both sides ranked together, with exact group totals when the result overflows. */
    public record Comparison(List<Total> totals, List<Bucket> traffic, List<Endpoint> endpoints,
                             List<ErrorType> errorTypes, long endpointTotal, long errorTypeTotal) {
    }

    static Comparison read(GreptimeSqlQueryExecutor executor, String scopedFrom, long start, long end,
                           String baseline, String comparison) {
        String version = attribute("resource_attributes", "service.version");
        String prefix = "WITH request_samples AS (SELECT " + version + " AS version,s.timestamp,s.duration_nano,"
                + "s.span_status_code,s.trace_id,s.span_id,COALESCE(" + GreptimeServiceSpans.resource("s") + ",'') AS endpoint,"
                + "COALESCE(NULLIF(" + attribute("span_attributes", "error.type") + ",''),NULLIF("
                + attribute("span_attributes", "exception.type") + ",''),'') AS error_type"
                + scopedFrom + " AND s.span_kind IN ('SPAN_KIND_SERVER','SERVER') AND " + version
                + " IN (" + literal(baseline) + "," + literal(comparison) + "))";
        var data = executor.executeStrict(prefix + compareRows(start, end));
        var totals = rows(data, "total").stream()
                .map(row -> new Total(text(row, "version"), number(row, "requests"), number(row, "errors"), latency(row)))
                .toList();
        var traffic = rows(data, "traffic").stream()
                .map(row -> new Bucket(text(row, "version"), millis(row, "at_ns"), number(row, "requests"), number(row, "errors")))
                .toList();
        var endpoints = rows(data, "endpoint");
        var errorTypes = rows(data, "error");
        return new Comparison(totals, traffic, endpoints.stream().map(GreptimeServiceVersionComparison::endpoint).toList(),
                errorTypes.stream().map(GreptimeServiceVersionComparison::errorType).toList(), total(endpoints), total(errorTypes));
    }

    private static String compareRows(long start, long end) {
        long step = Math.max(1, (end - start + 23L) / 24);
        // One statement keeps the response's totals, buckets and group comparisons on the same read.
        return """
                , endpoint_groups AS (
                    SELECT version,endpoint AS name,%1$s,%2$s
                    FROM request_samples GROUP BY 1,2
                ), error_groups AS (
                    SELECT version,error_type AS name,COUNT(*) AS requests,
                        first_value(trace_id%3$s AS trace_id,first_value(span_id%3$s AS span_id,
                        first_value(CAST(timestamp AS BIGINT)%3$s AS at_ns
                    FROM request_samples WHERE %4$s GROUP BY 1,2
                ), endpoint_ranks AS (%5$s), error_ranks AS (%6$s)
                SELECT 'total' AS kind,version,CAST(NULL AS STRING) AS name,CAST(NULL AS BIGINT) AS at_ns,
                    %1$s,%2$s,CAST(NULL AS STRING) AS trace_id,CAST(NULL AS STRING) AS span_id,
                    CAST(NULL AS BIGINT) AS total,CAST(NULL AS BIGINT) AS combined
                FROM request_samples GROUP BY version
                UNION ALL
                SELECT 'traffic',version,NULL,CAST(date_bin(INTERVAL '%7$d milliseconds',timestamp,to_timestamp_millis(%8$d)) AS BIGINT),
                    %1$s,NULL,NULL,NULL,NULL,NULL
                FROM request_samples GROUP BY 2,4
                UNION ALL
                SELECT 'endpoint',g.version,g.name,NULL,g.requests,g.errors,g.p95_ms,NULL,NULL,c.total,c.combined
                FROM endpoint_groups g JOIN endpoint_ranks c ON g.name=c.name
                UNION ALL
                SELECT 'error',g.version,g.name,g.at_ns,g.requests,NULL,NULL,g.trace_id,g.span_id,c.total,c.combined
                FROM error_groups g JOIN error_ranks c ON g.name=c.name
                ORDER BY kind,combined DESC NULLS LAST,name,version,at_ns
                """.formatted(COUNTS, P95, SAMPLE_ORDER, ERROR, ranked("endpoint_groups"), ranked("error_groups"), step, start);
    }

    private static String ranked(String groups) {
        return "SELECT name,SUM(requests) AS combined,COUNT(*) OVER () AS total FROM " + groups
                + " GROUP BY name ORDER BY combined DESC,name LIMIT " + GROUP_LIMIT;
    }

    private static List<Map<String, Object>> rows(List<Map<String, Object>> data, String kind) {
        return data.stream().filter(row -> kind.equals(row.get("kind"))).toList();
    }

    private static Endpoint endpoint(Map<String, Object> row) {
        return new Endpoint(text(row, "version"), text(row, "name"), number(row, "requests"), number(row, "errors"), latency(row));
    }

    private static ErrorType errorType(Map<String, Object> row) {
        return new ErrorType(text(row, "version"), text(row, "name"), number(row, "requests"), text(row, "trace_id"),
                text(row, "span_id"), millis(row, "at_ns"));
    }

    private static String attribute(String column, String key) {
        return "json_get_string(s." + column + ", '$[\"" + key + "\"]')";
    }

    private static long total(List<Map<String, Object>> rows) {
        return rows.isEmpty() ? 0 : number(rows.getFirst(), "total");
    }

    private static String text(Map<String, Object> row, String key) {
        return (String) row.get(key);
    }

    private static long number(Map<String, Object> row, String key) {
        return ((Number) row.get(key)).longValue();
    }

    private static Double latency(Map<String, Object> row) {
        return row.get("p95_ms") instanceof Number value ? value.doubleValue() : null;
    }

    private static long millis(Map<String, Object> row, String key) {
        return number(row, key) / 1_000_000L;
    }
}
