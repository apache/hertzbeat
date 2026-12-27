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

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeDependencyTrends.Call;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;

/** Invoked resources for one exact dependency, using the same observations as its totals and trend. */
public final class GreptimeDependencyResources {
    private static final int PAGE_SIZE = 8;
    private static final List<Integer> LATENCY_UPPER_MS = List.of(1, 5, 10, 25, 50, 100, 250, 500, 1_000);
    private static final String DURATION_SKETCH = "uddsketch_state(128,0.01,duration_nano)";
    private static final String SAMPLE_ORDER = " ORDER BY CASE WHEN span_status_code IN ('ERROR','STATUS_CODE_ERROR') THEN 0 ELSE 1 END,"
            + " timestamp DESC,trace_id,span_id)";

    private GreptimeDependencyResources() {
    }

    /** Ranking of the displayed resource groups. */
    public enum Sort { errors, requests, latency, errorRate, p50, p99 }

    /** Span population measured in a service resource page. */
    public enum Population { server, database }

    /** Bucket identity and ordering chosen in the inspector. */
    public record Options(Sort sort, int page, boolean byOperation, String search) {
    }

    /** One invocation group and an attributable example Span. */
    public record Resource(String operation, String resource, long requests, long errors, Double latencyP95Ms, Double latencyP50Ms,
                           Double latencyP99Ms, String traceId, String spanId, long sampleTime,
                           @JsonInclude(JsonInclude.Include.NON_NULL) String databaseSystem,
                           @JsonInclude(JsonInclude.Include.NON_NULL) String databaseName) {
    }

    /** One bounded resource page. */
    public record Page(List<Resource> rows, boolean hasNext, Long total,
                       @JsonInclude(JsonInclude.Include.NON_NULL) Population population) {
        public Page(List<Resource> rows, boolean hasNext, Long total) {
            this(rows, hasNext, total, null);
        }
    }

    /** One half-open duration interval. The last bucket has no upper bound. */
    public record LatencyBucket(Integer upperMs, long count) {
    }

    /** Request count, measured duration samples and approximate quantiles for one endpoint. */
    public record LatencyDistribution(long requests, long errors, long latencySamples, Double latencyP50Ms,
                                      Double latencyP95Ms, Double latencyP99Ms, List<LatencyBucket> buckets) {
    }

    /** An individual observed server span. */
    public record EndpointRequest(String traceId, String spanId, long sampleTime, Double durationMs, boolean error) {
    }

    /** Bounded endpoint requests. A known endpoint can have an empty error page. */
    public record RequestPage(boolean observed, String resource, List<EndpointRequest> rows, boolean hasNext) {
    }

    static Page read(GreptimeSqlQueryExecutor executor, Scope scope, Call call, boolean hideInternal, Options options) {
        return GreptimeCallScope.read(scope.workspace(), scope.start(), scope.end(), executor::executeStrict,
                spans -> groupResources(executor, GreptimeDependencyTrends.matched(spans, hideInternal, List.of(call)), options));
    }

    static Page groupResources(GreptimeSqlQueryExecutor executor, String matched, Options options) {
        return groupResources(executor, matched, options, Population.server);
    }

    static Page groupResources(GreptimeSqlQueryExecutor executor, String matched, Options options, Population population) {
        boolean database = population == Population.database;
        String dimensions = database ? ",database_system,database_name" : "";
        String group = options.byOperation() ? "operation" : "resource";
        String labels = options.byOperation() ? "operation,CAST(NULL AS STRING) AS resource"
                : "CASE WHEN COUNT(operation)=COUNT(*) AND MIN(operation)=MAX(operation) THEN MIN(operation) END AS operation,resource";
        if (database) {
            group = "operation,resource" + dimensions;
            labels = group;
        }
        String sql = matched + ", resource_groups AS (SELECT " + labels
                + ",COUNT(*) AS requests,SUM(CASE WHEN span_status_code IN ('ERROR','STATUS_CODE_ERROR')"
                + " THEN 1 ELSE 0 END) AS errors," + DURATION_SKETCH + " AS durations,"
                + "first_value(trace_id" + SAMPLE_ORDER + " AS trace_id,first_value(span_id" + SAMPLE_ORDER + " AS span_id,"
                + "first_value(CAST(sample_time AS BIGINT)" + SAMPLE_ORDER + " AS sample_ns"
                + " FROM matched" + search(options.search()) + " GROUP BY " + group
                + ") SELECT operation,resource" + dimensions + ",requests,errors,"
                + "trace_id,span_id,sample_ns,COUNT(*) OVER () AS total_groups,uddsketch_calc(0.5,durations)/1000000.0 AS p50_ms,"
                + "uddsketch_calc(0.95,durations)/1000000.0 AS p95_ms,uddsketch_calc(0.99,durations)/1000000.0 AS p99_ms"
                + " FROM resource_groups ORDER BY " + order(options.sort()) + ",resource NULLS LAST,operation NULLS LAST" + dimensions
                + " LIMIT " + (PAGE_SIZE + 1) + " OFFSET " + (long) options.page() * PAGE_SIZE;
        var rows = executor.executeStrict(sql);
        Long total = rows.isEmpty() ? null : ((Number) rows.getFirst().get("total_groups")).longValue();
        if (total == null && options.page() == 0) {
            total = 0L;
        }
        return new Page(rows.stream().limit(PAGE_SIZE).map(GreptimeDependencyResources::resource).toList(),
                rows.size() > PAGE_SIZE, total, database ? population : null);
    }

    static RequestPage requests(GreptimeSqlQueryExecutor executor, String withEndpoint, int page, boolean errorsOnly) {
        String failed = "span_status_code IN ('ERROR','STATUS_CODE_ERROR')";
        String order = " ORDER BY sample_ns DESC, trace_id, span_id";
        String pageSql = withEndpoint + ", request_page AS (SELECT trace_id,span_id,CAST(timestamp AS BIGINT) AS sample_ns,"
                + "duration_nano,CASE WHEN " + failed + " THEN true ELSE false END AS failed FROM endpoint_spans"
                + (errorsOnly ? " WHERE " + failed : "") + order + " LIMIT " + (PAGE_SIZE + 1)
                + " OFFSET " + ((long) page * PAGE_SIZE) + ")"
                + " SELECT r.resource,p.* FROM sample_resource r LEFT JOIN request_page p ON true" + order;
        List<Map<String, Object>> rows = executor.executeStrict(pageSql);
        if (rows.isEmpty()) {
            return new RequestPage(false, null, List.of(), false);
        }
        var requests = rows.stream().filter(row -> row.get("span_id") != null).limit(PAGE_SIZE)
                .map(GreptimeDependencyResources::request).toList();
        return new RequestPage(true, (String) rows.getFirst().get("resource"), requests, rows.size() > PAGE_SIZE);
    }

    private static EndpointRequest request(Map<String, Object> row) {
        Double duration = row.get("duration_nano") instanceof Number value && value.longValue() >= 0
                ? value.doubleValue() / 1_000_000.0 : null;
        return new EndpointRequest((String) row.get("trace_id"), (String) row.get("span_id"),
                count(row, "sample_ns") / 1_000_000L, duration, Boolean.TRUE.equals(row.get("failed")));
    }

    static LatencyDistribution latency(GreptimeSqlQueryExecutor executor, String withEndpoint) {
        var fields = new StringBuilder();
        for (int limit : LATENCY_UPPER_MS) {
            fields.append(",COUNT(CASE WHEN duration_nano < ").append(limit * 1_000_000L)
                    .append(" THEN 1 END) AS under_").append(limit);
        }
        String sql = withEndpoint + ", distribution AS (SELECT COUNT(*) AS requests,COUNT(duration_nano) AS samples,"
                + "COUNT(CASE WHEN span_status_code IN ('ERROR','STATUS_CODE_ERROR') THEN 1 END) AS errors,"
                + DURATION_SKETCH + " AS durations" + fields + " FROM endpoint_spans)"
                + " SELECT *,uddsketch_calc(0.5,durations)/1000000.0 AS p50_ms,"
                + "uddsketch_calc(0.95,durations)/1000000.0 AS p95_ms,uddsketch_calc(0.99,durations)/1000000.0 AS p99_ms"
                + " FROM distribution";
        var row = executor.executeStrict(sql).getFirst();
        long samples = count(row, "samples");
        return new LatencyDistribution(count(row, "requests"), count(row, "errors"), samples,
                latency(row, "p50_ms"), latency(row, "p95_ms"), latency(row, "p99_ms"),
                samples == 0 ? List.of() : buckets(row, samples));
    }

    private static List<LatencyBucket> buckets(Map<String, Object> row, long samples) {
        var buckets = new ArrayList<LatencyBucket>();
        long previous = 0;
        for (int limit : LATENCY_UPPER_MS) {
            long below = count(row, "under_" + limit);
            buckets.add(new LatencyBucket(limit, below - previous));
            previous = below;
        }
        buckets.add(new LatencyBucket(null, samples - previous));
        return List.copyOf(buckets);
    }

    private static long count(Map<String, Object> row, String field) {
        return ((Number) row.get(field)).longValue();
    }

    private static String search(String text) {
        if (text == null || text.isBlank()) {
            return "";
        }
        String value = "lower('" + text.replace("'", "''") + "')";
        return " WHERE strpos(lower(operation)," + value + ")>0 OR strpos(lower(resource)," + value + ")>0";
    }

    private static String order(Sort sort) {
        return switch (sort) {
            case errors -> "errors DESC,requests DESC";
            case requests -> "requests DESC,errors DESC";
            case errorRate -> "CAST(errors AS DOUBLE)/requests DESC,requests DESC";
            case latency -> "p95_ms DESC NULLS LAST,errors DESC";
            case p50 -> "p50_ms DESC NULLS LAST,errors DESC";
            case p99 -> "p99_ms DESC NULLS LAST,errors DESC";
        };
    }

    private static Double latency(Map<String, Object> row, String metric) {
        return row.get(metric) instanceof Number value ? value.doubleValue() : null;
    }

    private static Resource resource(Map<String, Object> row) {
        return new Resource((String) row.get("operation"), (String) row.get("resource"), ((Number) row.get("requests")).longValue(),
                ((Number) row.get("errors")).longValue(), latency(row, "p95_ms"), latency(row, "p50_ms"), latency(row, "p99_ms"),
                (String) row.get("trace_id"), (String) row.get("span_id"), ((Number) row.get("sample_ns")).longValue() / 1_000_000L,
                (String) row.get("database_system"), (String) row.get("database_name"));
    }
}
