/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.warehouse.repository;

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.LOG_TABLE_NAME;
import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.TRACE_TABLE_NAME;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeNativeLogs;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

/** Groups native OTLP signals by their full resource identity in one authorized time window. */
@Repository
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
public class GreptimeServiceObservationRepository {
    /** Maximum history for the service catalog and its trace dependency map. */
    public static final long MAX_WINDOW_MILLIS = java.time.Duration.ofDays(30).toMillis();
    private static final String METRICS = "greptime_physical_table";
    private static final String SERVER = "span_kind IN ('SPAN_KIND_SERVER','SERVER')";
    private static final String FAILED = "span_status_code IN ('STATUS_CODE_ERROR','ERROR')";
    private final GreptimeSqlQueryExecutor executor;
    private final GreptimeMapReads<MapRequest, List<Row>> mapReads = new GreptimeMapReads<>();

    private record MapRequest(Scope scope, int limit, boolean hideInternal) {
    }

    /** Exact identity matches distinguish missing dimensions from list filters. */
    public record Scope(String workspace, long start, long end, String search, String environment,
                        String exactName, String exactNamespace, Selection selection) {
        /** A logical selection spans environments; a deployment selection also matches omitted dimensions. */
        public enum Selection {
            LOGICAL,
            DEPLOYMENT
        }

        public Scope {
            if (workspace == null || workspace.isBlank() || start < 0 || end <= start || end - start > MAX_WINDOW_MILLIS) {
                throw new IllegalArgumentException("Invalid service observation scope");
            }
            selection = selection == null ? Selection.DEPLOYMENT : selection;
        }

        public Scope(String workspace, long start, long end, String search, String environment,
                     String exactName, String exactNamespace) {
            this(workspace, start, end, search, environment, exactName, exactNamespace, Selection.DEPLOYMENT);
        }
    }

    /** Distinct signal evidence and RED from matching server spans. */
    public record Row(String name, String namespace, String environment, List<String> signals,
                      long requests, long errors, Double averageMs, Double p95Ms,
                      String technology, String team, String application, Long lastDeploymentAt, Long lastTraceAt) {
        public Row(String name, String namespace, String environment, List<String> signals,
                   long requests, long errors, Double averageMs, Double p95Ms) {
            this(name, namespace, environment, signals, requests, errors, averageMs, p95Ms, null, null, null, null, null);
        }
    }

    public GreptimeServiceObservationRepository(GreptimeSqlQueryExecutor executor) {
        this.executor = executor;
    }

    /** The ownership picker pages deployment rows in a stable identity order. */
    public List<Row> find(Scope scope, int limit, int offset) {
        if (limit < 1 || limit > 101 || offset < 0) {
            throw new IllegalArgumentException("Invalid service observation page");
        }
        String groups = groups(scope, false, false, List.of());
        if (groups == null) {
            return List.of();
        }
        return executor.executeStrict(groups + " ORDER BY name, ns NULLS FIRST, env NULLS FIRST LIMIT " + limit + " OFFSET " + offset)
                .stream().map(GreptimeServiceObservationRepository::row).toList();
    }

    public List<Row> find(Scope scope, int limit) {
        return find(scope, limit, false, false, List.of());
    }

    public List<Row> findTraced(Scope scope, int limit, boolean hideInternal) {
        if (limit < 1 || limit > 501) {
            throw new IllegalArgumentException("Invalid service observation limit");
        }
        return mapReads.read(new MapRequest(scope, limit, hideInternal), () -> {
            var input = new GreptimeMapWindow(scope.workspace(), scope.start(), scope.end());
            var columns = availableColumns();
            if (!columns.getOrDefault(TRACE_TABLE_NAME, Set.of()).contains("resource_attributes")) {
                return List.of();
            }
            input.checkBudget(executor::executeStrict);
            long before = input.uniqueNodes(executor::executeStrict, false);
            if (before >= 0) {
                var groups = groups(scope, true, hideInternal, List.of(), columns, true);
                var result = readGroups(groups, limit);
                if (input.uniqueNodes(executor::executeStrict, true) == before) {
                    return result;
                }
            }
            return readGroups(groups(scope, true, hideInternal, List.of(), columns, false), limit);
        });
    }

    public List<Row> findExactTraced(Scope scope, List<GreptimeDependencyTrends.Endpoint> services, boolean hideInternal) {
        if (services == null || services.isEmpty() || services.size() > 100
                || services.stream().anyMatch(service -> service == null || !service.valid())) {
            throw new IllegalArgumentException("Invalid service selection");
        }
        return find(scope, services.size(), true, hideInternal, services);
    }

    private List<Row> find(Scope scope, int limit, boolean tracesOnly, boolean hideInternal, List<GreptimeDependencyTrends.Endpoint> services) {
        if (limit < 1 || limit > 501) {
            throw new IllegalArgumentException("Invalid service observation limit");
        }
        return readGroups(groups(scope, tracesOnly, hideInternal, services), limit);
    }

    private List<Row> readGroups(String groups, int limit) {
        return groups == null ? List.of() : executor.executeStrict(groups + " ORDER BY name, ns, env LIMIT " + limit)
                .stream().map(GreptimeServiceObservationRepository::row).toList();
    }

    /** A recent native sample with its original resource attributes and operation. */
    public record NormalizationSample(String signal, Map<String, String> attributes, String resource) {
    }

    /** Bounded trace and log samples for a normalization preview. */
    public record NormalizationSamples(List<NormalizationSample> rows, boolean truncated) {
    }

    public NormalizationSamples normalizationSamples(Scope scope, int limit) {
        if (limit < 1 || limit > 100 || scope.workspace() == null || scope.workspace().isBlank()
                || scope.start() < 0 || scope.end() <= scope.start() || scope.end() - scope.start() > MAX_WINDOW_MILLIS) {
            throw new IllegalArgumentException("Invalid normalization sample scope");
        }
        var tables = executor.discoverTables();
        var samples = new ArrayList<NormalizationSample>();
        boolean truncated = false;
        for (var signal : List.of("traces", "logs")) {
            boolean trace = "traces".equals(signal);
            String tableName = trace ? TRACE_TABLE_NAME : LOG_TABLE_NAME;
            if (tables.stream().noneMatch(row -> row.containsValue(tableName))) {
                continue;
            }
            String name = "COALESCE(" + attribute("hertzbeat.normalization.service.original") + ",s.service_name)";
            String environment = "COALESCE(" + attribute("hertzbeat.normalization.environment.original") + ","
                    + attribute("deployment.environment.name") + "," + attribute("deployment.environment") + ")";
            String resource = trace
                    ? "COALESCE(" + GreptimePeerCalls.attribute("s.span_attributes", "hertzbeat.normalization.resource.original")
                            + "," + GreptimeServiceSpans.resource("s") + ")"
                    : "CAST(NULL AS STRING)";
            String table = trace ? GreptimeServiceSpans.observations(scope.workspace(), scope.start(), scope.end()) : tableName;
            String where = GreptimeNativeLogs.WORKSPACE + " = " + literal(scope.workspace()) + " AND "
                    + GreptimeServiceSpans.inWindow("s.timestamp", scope.start(), scope.end()) + " AND s.service_name <> ''";
            if (scope.search() != null) {
                String search = "lower(" + literal(scope.search()) + ")";
                where += " AND (strpos(lower(" + name + ")," + search + ") > 0"
                        + " OR strpos(lower(s.service_name)," + search + ") > 0)";
            }
            if (scope.environment() != null) {
                String target = literal(scope.environment());
                where += " AND (COALESCE(" + environment + ",'') = " + target
                        + " OR COALESCE(" + attribute("deployment.environment.name") + ",'') = " + target + ")";
            }
            var rows = executor.executeStrict("SELECT s.service_name, s.resource_attributes," + resource + " AS resource"
                    + " FROM " + table + " s WHERE " + where + " ORDER BY s.timestamp DESC,s.service_name LIMIT " + (limit + 1));
            rows.stream().limit(limit).map(row -> normalizationSample(signal, row)).forEach(samples::add);
            truncated |= rows.size() > limit;
        }
        return new NormalizationSamples(List.copyOf(samples), truncated);
    }

    private static NormalizationSample normalizationSample(String signal, Map<String, Object> row) {
        if (!(row.get("resource_attributes") instanceof Map<?, ?> resource)) {
            throw new IllegalStateException("Native normalization sample has no resource attribute object");
        }
        var attributes = new LinkedHashMap<String, String>();
        resource.forEach((key, value) -> {
            if (key instanceof String name && value instanceof String text) {
                attributes.put(name, text);
            }
        });
        attributes.putIfAbsent("service.name", (String) row.get("service_name"));
        return new NormalizationSample(signal, Map.copyOf(attributes), (String) row.get("resource"));
    }

    /** Rank every matching identity before returning a bounded directory page. */
    public GreptimeServiceDirectory.Page directory(Scope scope, GreptimeServiceDirectory.Query query) {
        return GreptimeServiceDirectory.read(executor, groups(scope, false, false, List.of()), query);
    }

    private String groups(Scope scope, boolean tracesOnly, boolean hideInternal, List<GreptimeDependencyTrends.Endpoint> services) {
        return groups(scope, tracesOnly, hideInternal, services, availableColumns(), false);
    }

    private Map<String, Set<String>> availableColumns() {
        var columns = new HashMap<String, Set<String>>();
        for (var row : executor.executeStrict("SELECT table_name, column_name FROM information_schema.columns"
                + " WHERE table_catalog = 'greptime' AND table_schema = current_schema() AND table_name IN ("
                + literal(METRICS) + "," + literal(LOG_TABLE_NAME) + "," + literal(TRACE_TABLE_NAME) + ")")) {
            columns.computeIfAbsent((String) row.get("table_name"), ignored -> new HashSet<>()).add((String) row.get("column_name"));
        }
        return columns;
    }

    private String groups(Scope scope, boolean tracesOnly, boolean hideInternal,
                          List<GreptimeDependencyTrends.Endpoint> services, Map<String, Set<String>> columns, boolean unique) {
        var sources = new ArrayList<String>();
        if (columns.getOrDefault(TRACE_TABLE_NAME, Set.of()).contains("resource_attributes")) {
            String spans;
            if (unique) {
                spans = "(SELECT service_name,resource_attributes,span_attributes,timestamp,duration_nano,span_kind,span_status_code"
                        + " FROM " + TRACE_TABLE_NAME + " WHERE trace_id <> '' AND span_id <> '')";
            } else if (tracesOnly) {
                spans = GreptimeServiceSpans.mapObservations(scope.workspace(), GreptimeServiceSpans.inWindow("timestamp", scope.start(), scope.end()));
            } else {
                spans = GreptimeServiceSpans.observations(scope.workspace(), scope.start(), scope.end());
            }
            sources.add(source(scope, spans + " spans", "traces", attribute("service.namespace"),
                    attribute("deployment.environment.name"), GreptimeNativeLogs.WORKSPACE, "timestamp", hideInternal, !services.isEmpty(), false));
        }
        if (columns.getOrDefault(LOG_TABLE_NAME, Set.of()).contains("resource_attributes")
                && (!tracesOnly || columns.get(LOG_TABLE_NAME).contains("event_name"))) {
            sources.add(source(scope, LOG_TABLE_NAME, "logs", attribute("service.namespace"),
                    attribute("deployment.environment.name"), GreptimeNativeLogs.WORKSPACE, "timestamp", false, !services.isEmpty(), tracesOnly));
        }
        var labels = columns.getOrDefault(METRICS, Set.of());
        if (!tracesOnly && labels.contains("service_name") && labels.contains("hertzbeat_workspace_id")) {
            sources.add(source(scope, METRICS, "metrics", optional(labels, "service_namespace"),
                    optional(labels, "deployment_environment_name"), "hertzbeat_workspace_id", "greptime_timestamp", false, false, false));
        }
        if (sources.isEmpty()) {
            return null;
        }
        return requested(services) + "SELECT name, ns, env, MAX(metrics) AS metrics, MAX(logs) AS logs, MAX(traces) AS traces,"
                + " MAX(last_trace_ns) AS last_trace_ns, MAX(deployed_ns) AS deployed_ns, MAX(technology) AS technology, MAX(team) AS team, MAX(application) AS application,"
                + " MAX(requests) AS requests, MAX(errors) AS errors, MAX(avg_ms) AS avg_ms, MAX(p95_ms) AS p95_ms FROM ("
                + String.join(" UNION ALL ", sources) + ") observations GROUP BY name, ns, env"
                + (tracesOnly ? " HAVING MAX(traces) > 0" : "");
    }

    static Row row(Map<String, Object> row) {
        return new Row((String) row.get("name"), (String) row.get("ns"),
                (String) row.get("env"), List.of("metrics", "logs", "traces").stream().filter(k -> count(row, k) > 0).toList(),
                count(row, "requests"), count(row, "errors"), decimal(row, "avg_ms"), decimal(row, "p95_ms"), (String) row.get("technology"),
                (String) row.get("team"), (String) row.get("application"),
                millis(row, "deployed_ns"), millis(row, "last_trace_ns"));
    }

    private static String requested(List<GreptimeDependencyTrends.Endpoint> services) {
        if (services.isEmpty()) {
            return "";
        }
        return "WITH requested(svc,nspace,environment_name) AS (VALUES " + services.stream().distinct()
                .map(s -> "(" + literal(s.name()) + "," + literal(s.namespace()) + "," + literal(s.environment()) + ")")
                .collect(java.util.stream.Collectors.joining(",")) + ") ";
    }

    private String source(Scope scope, String table, String signal, String ns, String env, String workspace, String time,
                          boolean hideInternal, boolean exactIdentities, boolean deploymentsOnly) {
        String duration = "CASE WHEN " + SERVER + " THEN duration_nano END";
        String red = signal.equals("traces")
                ? "SUM(CASE WHEN " + SERVER + " THEN 1 ELSE 0 END) AS requests, SUM(CASE WHEN " + SERVER + " AND " + FAILED
                    + " THEN 1 ELSE 0 END) AS errors, AVG(" + duration + ") / 1000000.0 AS avg_ms,"
                    + " uddsketch_calc(0.95, uddsketch_state(128, 0.01, " + duration + ")) / 1000000.0 AS p95_ms"
                : "0 AS requests, 0 AS errors, CAST(NULL AS DOUBLE) AS avg_ms, CAST(NULL AS DOUBLE) AS p95_ms";
        String filters = " WHERE " + workspace + " = " + literal(scope.workspace()) + " AND " + time + " >= to_timestamp_millis("
                + scope.start() + ") AND " + time + " <= to_timestamp_millis(" + scope.end() + ") AND service_name <> ''";
        if (hideInternal) {
            filters += " AND lower(service_name) NOT IN ('hertzbeat', 'apache-hertzbeat')";
        }
        if (scope.exactName() != null) {
            filters += " AND service_name = " + literal(scope.exactName()) + exact(ns, scope.exactNamespace());
            if (scope.selection() == Scope.Selection.DEPLOYMENT || scope.environment() != null) {
                filters += exact(env, scope.environment());
            }
        } else {
            if (scope.exactNamespace() != null) {
                filters += exact(ns, scope.exactNamespace());
            }
            if (scope.search() != null) {
                filters += " AND strpos(lower(service_name), lower(" + literal(scope.search()) + ")) > 0";
            }
            if (scope.environment() != null) {
                filters += exact(env, scope.environment());
            }
        }
        String join = exactIdentities ? " JOIN requested ON service_name=svc AND COALESCE(" + ns
                + ",'')=nspace AND COALESCE(" + env + ",'')=environment_name" : "";
        String lastSpan = signal.equals("traces") ? "CAST(MAX(timestamp) AS BIGINT)" : "CAST(NULL AS BIGINT)";
        String deployed = signal.equals("logs") ? "MAX(CASE WHEN event_name" + GreptimeServiceContext.DEPLOYED_EVENTS
                + " THEN CAST(timestamp AS BIGINT) END)" : "CAST(NULL AS BIGINT)";
        if (deploymentsOnly) {
            filters += " AND event_name" + GreptimeServiceContext.DEPLOYED_EVENTS;
        }
        return "SELECT service_name AS name, NULLIF(" + ns + ", '') AS ns, NULLIF(" + env + ", '') AS env, "
                + (signal.equals("metrics") ? 1 : 0) + " AS metrics, " + (signal.equals("logs") ? 1 : 0) + " AS logs, "
                + (signal.equals("traces") ? 1 : 0) + " AS traces, " + lastSpan + " AS last_trace_ns, "
                + deployed + " AS deployed_ns, " + metadata(signal) + red + " FROM " + table + join + filters + " GROUP BY 1, 2, 3";
    }

    /** Only observed buckets are returned. Times use the same inclusive bounds as the service graph. */
    public record Bucket(long start, long requests, long errors, Double latencyP95Ms, ServiceCallMeasurements measurements) {
    }

    public List<GreptimeDependencyTrends.Bucket> dependencyTrends(Scope scope, boolean hideInternal,
                                                                  List<GreptimeDependencyTrends.Call> calls) {
        var rows = GreptimeCallScope.read(scope.workspace(), scope.start(), scope.end(), executor::executeStrict,
                spans -> executor.executeStrict(GreptimeDependencyTrends.sql(spans, hideInternal, calls)));
        return rows.stream().map(row -> new GreptimeDependencyTrends.Bucket(
                Math.toIntExact(count(row, "idx")), count(row, "bucket_ns") / 1_000_000L,
                count(row, "requests"), count(row, "errors"))).toList();
    }

    public GreptimeDependencyResources.Page resources(Scope scope, GreptimeDependencyTrends.Call call, boolean hideInternal,
                                                      GreptimeDependencyResources.Options options) {
        return GreptimeDependencyResources.read(executor, scope, call, hideInternal, options);
    }

    /** Rank operations over one scoped server or database client population. */
    public GreptimeDependencyResources.Page operations(Scope scope, int page, GreptimeDependencyResources.Population population) {
        String matched = population == GreptimeDependencyResources.Population.database ? databaseOperations(scope)
                : serverOperations(scope);
        var options = new GreptimeDependencyResources.Options(GreptimeDependencyResources.Sort.errors, page, false, null);
        return GreptimeDependencyResources.groupResources(executor, matched, options, population);
    }

    /** Read the same canonical population for an interactive selection or a saved endpoint chart. */
    public GreptimeDependencyResources.LatencyDistribution endpointLatency(Scope scope, String traceId, String spanId, String resource) {
        return GreptimeDependencyResources.latency(executor, chartPopulation(scope, traceId, spanId, resource));
    }

    /** Read the latest individual server spans for the same population as the endpoint distribution. */
    public GreptimeDependencyResources.RequestPage endpointRequests(Scope scope, String traceId, String spanId,
                                                                     int page, boolean errorsOnly) {
        return GreptimeDependencyResources.requests(executor, endpointPopulation(scope, traceId, spanId), page, errorsOnly);
    }

    /** Inspect the recorded branches reached by the selected endpoint population. */
    public GreptimeEndpointDependencies.Page endpointDependencies(Scope scope, String traceId, String spanId,
                                                                    GreptimeEndpointDependencies.Direction direction, int page) {
        return GreptimeEndpointDependencies.read(executor, scope, endpointPopulation(scope, traceId, spanId), direction, page);
    }

    private String endpointPopulation(Scope scope, String traceId, String spanId) {
        return serverOperations(scope)
                + ", sample_resource AS (SELECT resource FROM matched WHERE trace_id = " + literal(traceId)
                + " AND span_id = " + literal(spanId) + ")"
                + ", endpoint_spans AS (SELECT m.* FROM matched m"
                + " INNER JOIN sample_resource r ON m.resource IS NOT DISTINCT FROM r.resource)";
    }

    private String chartPopulation(Scope scope, String traceId, String spanId, String resource) {
        if (resource == null) {
            return endpointPopulation(scope, traceId, spanId);
        }
        // An explicit empty resource selects the unnamed endpoint. Omitting an endpoint is a separate service-wide read.
        String predicate = resource.isEmpty() ? "resource IS NULL" : "resource = " + literal(resource);
        return serverOperations(scope) + ", endpoint_spans AS (SELECT * FROM matched WHERE " + predicate + ")";
    }

    /** One observed server span and its original request start. */
    public record RequestSample(String traceId, String spanId, long timeMillis) { }

    /** The full matching request count and bounded sample used to inspect trace trees. */
    public record RequestSamples(long total, long bucketWidthMs, List<RequestSample> rows) { }

    /** Sample each occupied time bucket before taking another request from a busier bucket. */
    public RequestSamples requestSamples(Scope scope, String traceId, String spanId, String resource) {
        boolean serviceWide = traceId == null && resource == null;
        String population = serviceWide ? serverOperations(scope) : chartPopulation(scope, traceId, spanId, resource);
        String table = serviceWide ? "matched" : "endpoint_spans";
        long width = (scope.end() - scope.start()) / 24 + 1;
        String bucket = "date_bin(INTERVAL '" + width + " milliseconds',timestamp,to_timestamp_millis(" + scope.start() + "))";
        var rows = executor.executeStrict(population
                + " SELECT trace_id,span_id,CAST(timestamp AS BIGINT) AS sample_ns,COUNT(*) OVER () AS total,"
                + "ROW_NUMBER() OVER (PARTITION BY " + bucket + " ORDER BY timestamp DESC,trace_id,span_id) AS bucket_rank FROM "
                + table + " ORDER BY bucket_rank,sample_ns DESC,trace_id,span_id LIMIT 100");
        return new RequestSamples(rows.isEmpty() ? 0L : count(rows.getFirst(), "total"), width, rows.stream()
                .map(row -> new RequestSample((String) row.get("trace_id"), (String) row.get("span_id"),
                        count(row, "sample_ns") / 1_000_000L)).toList());
    }

    /** Follow the selected endpoint's sampled requests through their recorded service calls. */
    public GreptimeEndpointFlow endpointFlow(Scope scope, String traceId, String spanId) {
        return GreptimeEndpointFlow.read(executor, scope.workspace(), requestSamples(scope, traceId, spanId, null));
    }

    private String serverOperations(Scope scope) {
        return "WITH matched AS (SELECT NULLIF(span_name,'') AS operation," + GreptimeServiceSpans.resource("spans") + " AS resource,"
                + "duration_nano,span_status_code,timestamp,timestamp AS sample_time,trace_id,span_id,parent_span_id FROM " + serverSpans(scope) + ")";
    }

    private String databaseOperations(Scope scope) {
        String attrs = "span_attributes";
        String system = "lower(COALESCE(" + GreptimePeerCalls.attribute(attrs, "db.system.name")
                + "," + GreptimePeerCalls.attribute(attrs, "db.system") + "))";
        String database = "COALESCE(" + GreptimePeerCalls.attribute(attrs, "db.namespace")
                + "," + GreptimePeerCalls.attribute(attrs, "db.name") + ")";
        String operation = "COALESCE(" + GreptimePeerCalls.attribute(attrs, "db.operation.name")
                + "," + GreptimePeerCalls.attribute(attrs, "db.operation") + ")";
        return "WITH classified AS (SELECT " + system + " AS database_system," + database + " AS database_name,"
                + operation + " AS operation," + GreptimePeerCalls.attribute(attrs, "db.query.summary") + " AS resource,"
                + "duration_nano,span_status_code,timestamp,timestamp AS sample_time,trace_id,span_id FROM "
                + serviceSpans(scope, "span_kind IN ('SPAN_KIND_CLIENT','CLIENT')")
                + "), matched AS (SELECT * FROM classified WHERE database_system IS NOT NULL)";
    }

    public List<Bucket> trend(Scope scope, String target, String targetNamespace, String targetEnvironment) {
        if (target == null) {
            String servers = "SELECT timestamp,duration_nano,span_status_code FROM " + serverSpans(scope);
            return trendBuckets(scope, servers, false);
        }
        return GreptimeCallScope.read(scope.workspace(), scope.start(), scope.end(), executor::executeStrict, spans -> {
            String reported = spans.spans(List.of(target)) + spans.reported()
                    + " SELECT timestamp,duration_nano,span_status_code,sender_nano,receiver_nano,deliveries FROM reported WHERE source_service_name = " + literal(scope.exactName())
                    + exact("source_namespace", scope.exactNamespace()) + exact("source_environment", scope.environment())
                    + " AND target_service_name = " + literal(target) + exact("target_namespace", targetNamespace) + exact("target_environment", targetEnvironment);
            return trendBuckets(scope, reported, true);
        });
    }

    private List<Bucket> trendBuckets(Scope scope, String source, boolean calls) {
        long step = Math.max(1, (scope.end() - scope.start() + 23) / 24);
        String bucket = "date_bin(INTERVAL '" + step + " milliseconds', timestamp, to_timestamp_millis(" + scope.start() + "))";
        String sql = "SELECT CAST(" + bucket + " AS BIGINT) AS bucket_ns, COUNT(*) AS requests, "
                + (calls ? GreptimeServiceSpans.callMeasurements() : "")
                + "SUM(CASE WHEN " + FAILED + " THEN 1 ELSE 0 END) AS errors, "
                + "uddsketch_calc(0.95, uddsketch_state(128, 0.01, duration_nano)) / 1000000.0 AS p95_ms "
                + "FROM (" + source + ") observations GROUP BY 1 ORDER BY 1";
        return buckets(sql);
    }

    private String serverSpans(Scope scope) {
        return serviceSpans(scope, SERVER);
    }

    private String serviceSpans(Scope scope, String kind) {
        return GreptimeServiceSpans.observations(scope.workspace(), scope.start(), scope.end()) + " spans WHERE " + kind
                + " AND service_name = " + literal(scope.exactName()) + exact("ns", scope.exactNamespace())
                + exact("env", scope.environment());
    }

    private List<Bucket> buckets(String sql) {
        return executor.executeStrict(sql).stream().map(row -> new Bucket(count(row, "bucket_ns") / 1_000_000L,
                count(row, "requests"), count(row, "errors"), decimal(row, "p95_ms"), ServiceCallMeasurements.fromRow(row))).toList();
    }

    public List<Bucket> peerTrend(Scope scope, String target, String targetNamespace, String technology, String basis, boolean hideInternal) {
        String name = target == null ? scope.exactName() : target;
        String filter = GreptimePeerCalls.peerFilter(name, technology, basis) + exact("env", scope.environment())
                + exact("peer_ns", target == null ? scope.exactNamespace() : targetNamespace)
                + (target == null ? "" : " AND service_name=" + literal(scope.exactName()) + exact("ns", scope.exactNamespace()));
        return GreptimeCallScope.read(scope.workspace(), scope.start(), scope.end(), executor::executeStrict, spans -> {
            long step = Math.max(1, (scope.end() - scope.start() + 23) / 24);
            String scoped = spans.spans(target == null ? List.of() : List.of(scope.exactName()));
            String source = GreptimePeerCalls.withPeers(scoped, scope.start(), scope.end(), scope.environment(), hideInternal);
            return buckets(source + " SELECT CAST(date_bin(INTERVAL '" + step + " milliseconds', timestamp,to_timestamp_millis("
                    + scope.start() + ")) AS BIGINT) AS bucket_ns,COUNT(*) AS requests," + GreptimePeerCalls.measurements()
                    + "SUM(CASE WHEN " + FAILED + " THEN 1 ELSE 0 END) AS errors,"
                    + "uddsketch_calc(0.95,uddsketch_state(128,0.01,duration_nano))/1000000.0 AS p95_ms"
                    + " FROM peers WHERE " + filter + " GROUP BY 1 ORDER BY 1");
        });
    }

    static String identity(String alias, Scope scope, String name, String namespace, String environment) {
        String resource = "json_get_string(" + alias + ".resource_attributes, '$[\"";
        return alias + ".service_name = " + literal(name)
                + exact(resource + "service.namespace\"]')", namespace)
                + exact(resource + "deployment.environment.name\"]')", environment)
                + " AND " + resource + "hertzbeat.workspace_id\"]') = " + literal(scope.workspace())
                + " AND " + alias + ".timestamp >= to_timestamp_millis(" + scope.start() + ")"
                + " AND " + alias + ".timestamp <= to_timestamp_millis(" + scope.end() + ")";
    }

    private static String metadata(String signal) {
        if (!signal.equals("traces")) {
            return "CAST(NULL AS STRING) AS technology, CAST(NULL AS STRING) AS team, CAST(NULL AS STRING) AS application, ";
        }
        // CLIENT database and HTTP attributes describe a remote operation, not the service's own type.
        String technology = "COALESCE(" + attribute("service.type") + ", " + attribute("db.system.name")
                + ", CASE WHEN " + SERVER + " THEN COALESCE(json_get_string(span_attributes, '$[\"db.system.name\"]'),"
                + " CASE WHEN json_get_string(span_attributes, '$[\"http.request.method\"]') IS NOT NULL THEN 'web' END) END)";
        return consistent(technology) + " AS technology, " + consistent(attribute("team.name")) + " AS team, "
                + consistent("COALESCE(" + attribute("application.name") + ", " + attribute("app.kubernetes.io/part-of") + ")")
                + " AS application, ";
    }

    private static String consistent(String expression) {
        return "CASE WHEN MIN(" + expression + ") = MAX(" + expression + ") THEN MAX(" + expression + ") END";
    }

    private static String exact(String column, String value) {
        return " AND COALESCE(" + column + ", '') = " + literal(value == null ? "" : value);
    }

    private static String optional(Set<String> labels, String key) {
        return labels.contains(key) ? key : "CAST(NULL AS STRING)";
    }

    private static String attribute(String key) {
        return "json_get_string(resource_attributes, '$[\"" + key + "\"]')";
    }

    private static long count(Map<String, Object> row, String key) {
        return ((Number) row.get(key)).longValue();
    }

    private static Long millis(Map<String, Object> row, String key) {
        return row.get(key) instanceof Number ns ? ns.longValue() / 1_000_000L : null;
    }

    private static Double decimal(Map<String, Object> row, String key) {
        return row.get(key) == null ? null : ((Number) row.get(key)).doubleValue();
    }

    private static String literal(String value) {
        return "'" + value.replace("'", "''") + "'";
    }
}
