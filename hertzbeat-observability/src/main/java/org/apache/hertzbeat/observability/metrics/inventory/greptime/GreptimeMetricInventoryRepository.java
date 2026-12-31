/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.metrics.inventory.greptime;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import java.time.Duration;
import java.util.ArrayList;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageSchemaIncompatibleException;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import java.util.LinkedHashMap;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Metadata;
import org.apache.hertzbeat.common.util.JsonUtil;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import org.apache.hertzbeat.observability.ingestion.semantic.DatadogSketchOrigin;
import org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryRepository;
import org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryTypes;
import org.apache.hertzbeat.observability.metrics.rollup.MetricTypeBuckets;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Repository;
import org.springframework.util.StringUtils;
import org.springframework.web.client.HttpClientErrorException;

/** Greptime metric inventory adapter based on logical-table metadata and exact physical-row scope. */
@Repository
public class GreptimeMetricInventoryRepository implements MetricInventoryRepository {

    private static final int MAX_LIMIT = 201;
    private static final Pattern METRIC_NAME = Pattern.compile("^[A-Za-z_:][A-Za-z0-9_:]*$");
    private static final String SEMANTICS_JOIN = " LEFT JOIN information_schema.table_semantics AS s"
            + " ON t.table_id = s.table_id AND t.table_schema = s.table_schema AND t.table_catalog = s.table_catalog";
    private static final String RUNTIME_METRIC_PREFIX =
            "^(dotnet|go|jvm|nodejs|process|python|ruby|v8js|runtime_(dotnet|go|jvm|nodejs|python|ruby))_";
    private static final Logger LOG = LoggerFactory.getLogger(GreptimeMetricInventoryRepository.class);

    private static final Set<String> REQUIRED_COLUMNS = Set.of("hertzbeat_workspace_id", "greptime_timestamp", "__table_id");
    private static final Set<String> INVENTORY_COLUMNS = Set.of("hertzbeat_workspace_id", "greptime_timestamp", "__table_id",
            "service_name", "service_namespace", "deployment_environment_name", "hertzbeat_collector_id",
            "service_instance_id", "http_route", MetricTypeBuckets.SUBMISSION, "otlp_aggregation_temporality",
            "greptime_value", "greptime_native_histogram");
    // Learn sparse physical-table capabilities only after a confirmed missing-column response.
    // Bound both cardinality and staleness; separate authorized self/external database routes.
    private final Cache<SchemaKey, Set<String>> schemas = Caffeine.newBuilder().maximumSize(64)
            .expireAfterWrite(Duration.ofSeconds(30)).build();
    private final ObjectProvider<GreptimeSqlQueryExecutor> executorProvider;

    public GreptimeMetricInventoryRepository(ObjectProvider<GreptimeSqlQueryExecutor> executorProvider) {
        this.executorProvider = executorProvider;
    }

    @Override
    public Result findMetricNames(Query query) {
        return findMetricNames(query, false);
    }

    /** Literal namespace prefix for the bounded catalog governance preview. */
    public Result findPrefix(Query query) {
        return findMetricNames(query, true);
    }

    private Result findMetricNames(Query query, boolean prefix) {
        if (!supports(query)) {
            return Result.unsupported();
        }
        GreptimeSqlQueryExecutor executor;
        try {
            executor = executorProvider.getIfAvailable();
        } catch (RuntimeException exception) {
            logFailure(exception);
            return Result.failure();
        }
        if (executor == null) {
            return Result.unsupported();
        }
        try {
            List<Map<String, Object>> rows = inventoryRows(executor, query, prefix);
            Set<String> names = new LinkedHashSet<>();
            Map<String, Long> lastSamples = new LinkedHashMap<>();
            Map<String, MetricInventoryTypes> types = new LinkedHashMap<>();
            for (Map<String, Object> row : rows) {
                String name = row == null ? null : metricName(row.get("table_name"));
                if (StringUtils.hasText(name) && !"greptime_physical_table".equals(name)) {
                    names.add(name);
                    if (query.includeTypes() && !prefix) {
                        types.put(name, new MetricInventoryTypes(text(row.get("first_submission")), text(row.get("last_submission")),
                                Boolean.TRUE.equals(row.get("unmarked")), text(row.get("first_temporality")), text(row.get("last_temporality")),
                                Boolean.TRUE.equals(row.get("has_numbers")), Boolean.TRUE.equals(row.get("has_histograms")), text(row.get("confirmed_name"))));
                    }
                    Object timestamp = row.get("last_sample_at");
                    if (timestamp instanceof Long || timestamp instanceof Integer) {
                        lastSamples.put(name, ((Number) timestamp).longValue());
                    }
                }
            }
            return new Result(Status.SUCCESS, List.copyOf(names), null, lastSamples, types);
        } catch (RuntimeException exception) {
            if (exception instanceof TelemetryStorageSchemaIncompatibleException) {
                LOG.warn("{}", Result.INVENTORY_SCHEMA_INCOMPATIBLE);
                return Result.schemaIncompatible();
            }
            if (tableNotCreated(exception, "greptime_physical_table")) {
                return Result.success(List.of());
            }
            logFailure(exception);
            return Result.failure();
        }
    }

    private List<Map<String, Object>> inventoryRows(GreptimeSqlQueryExecutor executor, Query query, boolean prefix) {
        boolean originals = query.includeTypes() && !prefix;
        try {
            return inventoryRows(executor, query, prefix, originals);
        } catch (RuntimeException failure) {
            if (originals && missingSemantics(failure)) {
                return inventoryRows(executor, query, prefix, false);
            }
            throw failure;
        }
    }

    private List<Map<String, Object>> inventoryRows(GreptimeSqlQueryExecutor executor, Query query, boolean prefix, boolean originals) {
        SchemaKey key = new SchemaKey(executor, TelemetrySourceContext.capture());
        Set<String> columns = schemas.getIfPresent(key);
        if (originals && columns != null && !columns.containsAll(INVENTORY_COLUMNS)) {
            // A newly admitted Agent or histogram can add type evidence to a previously sparse physical table.
            columns = inventoryColumns(executor);
            schemas.put(key, columns);
        }
        if (columns != null && !columns.containsAll(REQUIRED_COLUMNS)) {
            throw new TelemetryStorageSchemaIncompatibleException();
        }
        try {
            return executor.executeStrict(buildQuery(query, columns, prefix, originals));
        } catch (RuntimeException exception) {
            if (!missingInventoryColumn(exception)) {
                throw exception;
            }
            // One bounded metadata read and retry; timeouts, transport and unrelated SQL failures never become empty.
            schemas.invalidate(key);
            columns = schemas.get(key, ignored -> inventoryColumns(executor));
            if (!columns.containsAll(REQUIRED_COLUMNS)) {
                throw new TelemetryStorageSchemaIncompatibleException();
            }
            return executor.executeStrict(buildQuery(query, columns, prefix, originals));
        }
    }

    private Set<String> inventoryColumns(GreptimeSqlQueryExecutor executor) {
        String names = INVENTORY_COLUMNS.stream().sorted().map(name -> "'" + name + "'")
                .collect(java.util.stream.Collectors.joining(","));
        var rows = executor.executeStrict("SELECT column_name FROM information_schema.columns"
                + " WHERE table_catalog = 'greptime' AND table_schema = current_schema()"
                + " AND table_name = 'greptime_physical_table' AND column_name IN (" + names + ")"
                + " ORDER BY column_name LIMIT " + INVENTORY_COLUMNS.size());
        if (rows == null || rows.size() > INVENTORY_COLUMNS.size()) {
            throw new IllegalStateException("Invalid metric inventory schema response");
        }
        Set<String> columns = new LinkedHashSet<>();
        for (var row : rows) {
            if (row == null || !(row.get("column_name") instanceof String column)
                    || !INVENTORY_COLUMNS.contains(column) || !columns.add(column)) {
                throw new IllegalStateException("Invalid metric inventory schema response");
            }
        }
        return Set.copyOf(columns);
    }

    private boolean missingInventoryColumn(RuntimeException exception) {
        Throwable cause = exception;
        for (int depth = 0; cause != null && depth < 8; depth++, cause = cause.getCause()) {
            if (cause instanceof HttpClientErrorException http && http.getStatusCode().value() == 400) {
                var body = JsonUtil.fromJsonQuietly(http.getResponseBodyAsString());
                if (body == null || !body.path("code").isIntegralNumber() || body.path("code").asInt() != 3000) {
                    return false;
                }
                String error = body.path("error").asText("");
                return INVENTORY_COLUMNS.stream().anyMatch(column ->
                        error.startsWith("Failed to plan SQL: No field named p." + column + "."));
            }
        }
        return false;
    }

    private boolean missingSemantics(RuntimeException failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            if (cause instanceof HttpClientErrorException http && http.getStatusCode().value() == 400) {
                var body = JsonUtil.fromJsonQuietly(http.getResponseBodyAsString());
                if (body != null) {
                    String error = body.path("error").asText("");
                    return (body.path("code").asInt() == 4001 && error.startsWith("Failed to plan SQL: Table not found: ")
                            && (error.endsWith(".information_schema.table_semantics") || error.endsWith("." + GreptimeInventoryOriginalNames.RECEIPTS)))
                            || (body.path("code").asInt() == 3000 && error.startsWith("Failed to plan SQL: No field named s.semantic_options."));
                }
            }
        }
        return false;
    }

    private record SchemaKey(GreptimeSqlQueryExecutor executor, TelemetrySourceContext.Route route) {
    }

    private boolean tableNotCreated(RuntimeException exception, String table) {
        for (Throwable cause = exception; cause != null; cause = cause.getCause()) {
            if (cause instanceof HttpClientErrorException http && http.getStatusCode().value() == 400) {
                var body = JsonUtil.fromJsonQuietly(http.getResponseBodyAsString());
                if (body == null || !body.path("code").isIntegralNumber() || body.path("code").asInt() != 4001) {
                    return false;
                }
                String error = body.path("error").asText("");
                return error.startsWith("Failed to plan SQL: Table not found: ")
                        && error.endsWith("." + table) && !error.endsWith(".information_schema." + table);
            }
        }
        return false;
    }

    @Override
    public Map<String, Metadata> findMetadata(List<String> authorizedNames) {
        try {
            return readMetadata(authorizedNames, "");
        } catch (RuntimeException exception) {
            // Inventory metadata is optional on stores without table_semantics.
            return Map.of();
        }
    }

    @Override
    public Optional<Metadata> findReportedMetadata(String workspaceId, String metric) {
        if (!StringUtils.hasText(workspaceId) || metricName(metric) == null || "greptime_physical_table".equals(metric)) {
            return Optional.empty();
        }
        // A saved rule can have a quiet window. One retained sample establishes workspace ownership.
        String reported = " AND t.engine = 'metric' AND regexp_like(t.create_options, '(^| )on_physical_table=')"
                + " AND EXISTS (SELECT 1 FROM \"" + metric + "\" WHERE " + equalsColumn("hertzbeat_workspace_id", workspaceId) + " LIMIT 1)";
        try {
            return Optional.ofNullable(readMetadata(List.of(metric), reported).get(metric));
        } catch (RuntimeException exception) {
            if (tableNotCreated(exception, metric)) {
                return Optional.empty();
            }
            logFailure(exception);
            throw new TelemetryStorageUnavailableException();
        }
    }

    private Map<String, Metadata> readMetadata(List<String> authorizedNames, String scope) {
        if (authorizedNames == null || authorizedNames.isEmpty() || authorizedNames.size() > MAX_LIMIT
                || authorizedNames.stream().anyMatch(name -> metricName(name) == null)) {
            return Map.of();
        }
        var executor = executorProvider.getIfAvailable();
        if (executor == null) {
            throw new TelemetryStorageUnavailableException();
        }
        String names = authorizedNames.stream().map(name -> "'" + name + "'")
                .collect(java.util.stream.Collectors.joining(","));
        var rows = executor.executeStrict("SELECT t.table_name, s.source, s.metadata_quality, s.semantic_options, t.table_comment"
                + " FROM information_schema.tables AS t" + SEMANTICS_JOIN
                + " WHERE t.table_catalog = 'greptime' AND t.table_schema = current_schema() AND t.table_name IN (" + names + ")" + scope);
        Map<String, Metadata> result = new LinkedHashMap<>();
        for (var row : rows) {
            String name = text(row.get("table_name"));
            if (name != null && authorizedNames.contains(name)) {
                result.put(name, tableMetadata(row));
            }
        }
        return Map.copyOf(result);
    }

    private Metadata tableMetadata(Map<String, Object> row) {
        String comment = text(row.get("table_comment"));
        // Greptime creates this comment for every table discovered at ingest.
        String description = StringUtils.hasText(comment) && !"Created on insertion".equals(comment) ? comment : null;
        var options = JsonUtil.fromJsonQuietly(text(row.get("semantic_options")));
        String source = text(row.get("source"));
        String quality = text(row.get("metadata_quality"));
        if (options == null && description == null && source == null && quality == null) {
            return Metadata.unavailable();
        }
        return new Metadata("available", source, quality,
                options == null ? null : options.path("metric.original_name").asText(null),
                options == null ? null : options.path("metric.type").asText(null),
                options == null ? null : options.path("metric.unit").asText(null),
                options == null ? null : options.path("metric.temporality").asText(null), description, "unknown", null);
    }

    private String text(Object value) {
        return value instanceof String text ? text : null;
    }

    @Override
    public Labels findLabels(String metric, List<String> matchers, long start, long end, String label, int limit) {
        return findLabelsMatchingAny(metric, List.of(matchers), start, end, label, limit);
    }

    @Override
    public Labels findLabelsMatchingAny(String metric, List<List<String>> alternatives, long start, long end, String label, int limit) {
        try {
            var executor = executorProvider.getIfAvailable();
            return executor == null ? new Labels("unavailable", false, List.of())
                    : GreptimeMetricLabels.query(executor, metric, alternatives, start, end, label, limit);
        } catch (RuntimeException exception) {
            return new Labels("unavailable", false, List.of());
        }
    }

    private boolean supports(Query query) {
        return query != null
                && StringUtils.hasText(query.workspaceId())
                && (!query.runtimeOnly() || StringUtils.hasText(query.serviceName()))
                && query.start() >= 0
                && query.end() >= query.start()
                && query.limit() > 0
                && (query.after() == null || METRIC_NAME.matcher(query.after()).matches())
                && (query.search() == null || query.search().length() <= 128);
    }

    private String buildQuery(Query query, Set<String> columns, boolean prefix, boolean originals) {
        List<String> filters = new ArrayList<>();
        filters.add(equalsColumn("p.hertzbeat_workspace_id", query.workspaceId()));
        // Names that Explore cannot query must not consume a page or its lookahead row.
        filters.add("regexp_like(t.table_name, '" + METRIC_NAME.pattern() + "')");
        filters.add("t.table_name <> 'greptime_physical_table'");
        addOptionalEqualsColumn(filters, "p.service_name", query.serviceName(), columns);
        addServiceDimension(filters, "p.service_namespace", query.serviceNamespace(), columns, query.runtimeOnly());
        addServiceDimension(filters, "p.deployment_environment_name", query.environment(), columns, query.runtimeOnly());
        addOptionalEqualsColumn(filters, "p.hertzbeat_collector_id", query.collectorId(), columns);
        addOptionalEqualsColumn(filters, "p.service_instance_id", query.instance(), columns);
        addOptionalEqualsColumn(filters, "p.http_route", query.endpoint(), columns);
        filters.add("p.greptime_timestamp >= to_timestamp_millis(" + query.start() + ")");
        filters.add(query.end() == Long.MAX_VALUE
                ? "p.greptime_timestamp <= to_timestamp_millis(" + query.end() + ")"
                : "p.greptime_timestamp < to_timestamp_millis(" + (query.end() + 1L) + ")");
        if (query.unqueriedSince() != null) {
            filters.add(GreptimeMetricActivity.unqueried(query.workspaceId(), query.unqueriedSince()));
        }
        if (query.after() != null) {
            filters.add("t.table_name > '" + query.after() + "'");
        }
        if (StringUtils.hasText(query.search())) {
            String text = query.search().replace("'", "''");
            String match = "strpos(lower(t.table_name), lower('" + text + "')) > 0";
            if (originals) {
                match = "(" + match + " OR strpos(lower(n.name), lower('" + text + "')) > 0)";
            }
            filters.add(prefix ? "starts_with(t.table_name, '" + text + "')" : match);
        }
        if (query.runtimeOnly()) {
            filters.add("regexp_like(t.table_name, '" + RUNTIME_METRIC_PREFIX + "')");
        }
        return "SELECT t.table_name AS table_name, CAST(CAST(MAX(p.greptime_timestamp) AS TIMESTAMP(3)) AS BIGINT) AS last_sample_at"
                + (query.includeTypes() && !prefix ? typeProjection(columns, originals) : "")
                + (originals ? ", MAX(n.name) AS confirmed_name" : "")
                + " FROM greptime_physical_table AS p"
                + " JOIN information_schema.tables AS t ON p.__table_id = t.table_id"
                + (originals ? GreptimeInventoryOriginalNames.join(query.workspaceId(), optionalColumn(columns, "greptime_value"),
                        optionalColumn(columns, "greptime_native_histogram")) : "")
                + " WHERE " + String.join(" AND ", filters)
                + " GROUP BY t.table_name ORDER BY t.table_name"
                + " LIMIT " + Math.min(query.limit(), MAX_LIMIT);
    }

    private String typeProjection(Set<String> columns, boolean originals) {
        String marker = optionalColumn(columns, MetricTypeBuckets.SUBMISSION);
        // Physical tag columns are dictionary encoded. Coalesce a plain string with the missing-value sentinel.
        String temporal = "COALESCE(CAST(" + optionalColumn(columns, "otlp_aggregation_temporality") + " AS STRING), '')";
        // The submission kind survives even when a reported cadence is unusable for rate arithmetic (e.g. rate/0).
        String sketch = originals ? " WHEN " + marker + "='" + DatadogSketchOrigin.ADMITTED + "' AND n.sketch_received=1 AND "
                + optionalColumn(columns, "greptime_native_histogram") + " IS NOT NULL AND " + temporal + "='delta' THEN 'distribution'" : "";
        String kind = "CASE WHEN " + marker + " IS NULL THEN NULL" + sketch
                + " WHEN " + marker + " IN ('distribution','" + DatadogSketchOrigin.ADMITTED + "') THEN NULL"
                + " WHEN " + marker + " IN ('count','rate','gauge') OR (regexp_like(" + marker + ", '^(count|rate|gauge)/-?(0|[1-9][0-9]{0,18})$')"
                + " AND TRY_CAST(split_part(" + marker + ", '/', 2) AS BIGINT) IS NOT NULL) THEN split_part(" + marker + ", '/', 1)"
                + " ELSE 'unknown' END";
        return ", MIN(" + kind + ") AS first_submission, MAX(" + kind + ") AS last_submission"
                + ", COUNT(" + kind + ") < COUNT(*) AS unmarked"
                + ", MIN(" + temporal + ") AS first_temporality, MAX(" + temporal + ") AS last_temporality"
                + ", COUNT(" + optionalColumn(columns, "greptime_value") + ") > 0 AS has_numbers"
                + ", COUNT(" + optionalColumn(columns, "greptime_native_histogram") + ") > 0 AS has_histograms";
    }

    private String optionalColumn(Set<String> columns, String column) {
        return columns == null || columns.contains(column) ? "p." + column : "CAST(NULL AS STRING)";
    }

    private void addServiceDimension(List<String> filters, String column, String value, Set<String> columns, boolean exact) {
        if (exact && !StringUtils.hasText(value)) {
            // A service without this dimension is distinct from services with a reported value.
            if (columns == null || columns.contains(column.substring(2))) {
                filters.add("coalesce(" + column + ", '') = ''");
            }
            return;
        }
        addOptionalEqualsColumn(filters, column, value, columns);
    }

    private void addOptionalEqualsColumn(List<String> filters, String column, String value, Set<String> columns) {
        if (StringUtils.hasText(value)) {
            // Supplied optional dimensions are exact constraints. A missing tag cannot match a nonempty value.
            filters.add(columns == null || columns.contains(column.substring(2)) ? equalsColumn(column, value) : "1 = 0");
        }
    }

    private String equalsColumn(String column, String value) {
        return column + " = '" + value.replace("'", "''") + "'";
    }

    private String metricName(Object value) {
        if (value == null) {
            return null;
        }
        String candidate = value.toString();
        return METRIC_NAME.matcher(candidate).matches() ? candidate : null;
    }

    private void logFailure(RuntimeException exception) {
        LOG.warn("{}: {}", Result.INVENTORY_UNAVAILABLE, exception.getClass().getSimpleName());
    }
}
