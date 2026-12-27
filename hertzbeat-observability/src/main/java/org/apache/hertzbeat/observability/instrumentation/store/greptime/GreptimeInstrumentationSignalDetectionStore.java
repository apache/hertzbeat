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

package org.apache.hertzbeat.observability.instrumentation.store.greptime;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeParseException;
import java.util.Date;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpMetricSemanticLabels;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.DetectionErrorCode;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Signal;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;

/** Production Greptime adapter for scoped instrumentation signal detection. */
@Primary
@Component
@ConditionalOnBean(GreptimeSqlQueryExecutor.class)
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
public class GreptimeInstrumentationSignalDetectionStore implements InstrumentationSignalDetectionStore {

    // Detection operates on contemporary telemetry. These decimal boundaries distinguish the
    // epoch precision Greptime may expose for TIMESTAMP values while keeping epoch millis intact.
    private static final long MICROSECOND_EPOCH_MIN_ABSOLUTE = 100_000_000_000_000L;
    private static final long NANOSECOND_EPOCH_MIN_ABSOLUTE = 100_000_000_000_000_000L;

    private static final String LAST_RECEIVED_AT = "last_received_at";
    private static final String UNLABELLED_METRICS_ERROR = "Failed to plan SQL: No field named "
            + OtlpMetricSemanticLabels.HERTZBEAT_WORKSPACE_ID
            + ".\nValid fields are greptime_physical_table.greptime_timestamp, greptime_physical_table.greptime_value.";

    private final ObjectProvider<GreptimeSqlQueryExecutor> executorProvider;

    public GreptimeInstrumentationSignalDetectionStore(
            ObjectProvider<GreptimeSqlQueryExecutor> executorProvider) {
        this.executorProvider = executorProvider;
    }

    @Override
    public DetectionSnapshot detect(DetectionCriteria criteria) {
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (workspace == null || !workspace.equals(AuthTokenRequestContext.currentWorkspaceId())) {
            return unavailableSnapshot(DetectionErrorCode.INVALID_CONTEXT);
        }
        GreptimeSqlQueryExecutor executor = executorOrNull();
        if (executor == null) {
            return unavailableSnapshot(DetectionErrorCode.STORAGE_UNAVAILABLE);
        }
        var queries = new GreptimeInstrumentationDetectionQueryFactory(workspace);
        EnumMap<Signal, SignalObservation> observations = new EnumMap<>(Signal.class);
        for (Signal signal : Signal.values()) {
            observations.put(signal, detectSignal(executor, queries, signal, criteria));
        }
        return new DetectionSnapshot(observations);
    }

    private SignalObservation detectSignal(
            GreptimeSqlQueryExecutor executor,
            GreptimeInstrumentationDetectionQueryFactory queries,
            Signal signal,
            DetectionCriteria criteria) {
        try {
            List<Map<String, Object>> rows = latestRows(executor, queries, signal, criteria);
            Long lastReceivedAt = latestTimestamp(rows);
            if (lastReceivedAt == null
                    || lastReceivedAt < criteria.startedAt()
                    || lastReceivedAt > criteria.detectedAt()) {
                return SignalObservation.waiting();
            }
            return SignalObservation.received(lastReceivedAt);
        } catch (RuntimeException exception) {
            if (signal == Signal.METRICS && nativeMetricsTablePending(exception)) {
                return SignalObservation.waiting();
            }
            return SignalObservation.error(DetectionErrorCode.STORAGE_QUERY_FAILED, null);
        }
    }

    private List<Map<String, Object>> latestRows(
            GreptimeSqlQueryExecutor executor, GreptimeInstrumentationDetectionQueryFactory queries,
            Signal signal, DetectionCriteria criteria) {
        if (signal != Signal.METRICS) {
            return executor.executeStrict(queries.latestReceivedAt(signal, criteria));
        }
        // Greptime adds label columns on the first export that carries them. Only an empty
        // dimension can match an absent column. A specified value must wait for that export.
        Set<String> missing = new HashSet<>();
        List<Map<String, Object>> rows;
        while (true) {
            try {
                rows = executor.executeStrict(queries.metricsQuery(criteria, missing));
                break;
            } catch (RuntimeException exception) {
                String column = missingMetricColumn(exception);
                if (!missing.add(column)) {
                    throw exception;
                }
                if (!canMatchAbsentColumn(criteria, column, exception)) {
                    return List.of();
                }
            }
        }
        // A concurrent export can create a previously absent label. Discard the result and
        // reapply each newly available predicate before accepting any timestamp.
        while (!missing.isEmpty() && missing.removeAll(metricColumns(executor))) {
            rows = executor.executeStrict(queries.metricsQuery(criteria, missing));
        }
        return rows;
    }

    private String missingMetricColumn(RuntimeException exception) {
        String error = greptimeError(exception, 3000);
        String prefix = "Failed to plan SQL: No field named ";
        if (error == null || !error.startsWith(prefix) || !error.contains("Valid fields are greptime_physical_table.")) {
            throw exception;
        }
        return error.substring(prefix.length(), error.indexOf('.', prefix.length()));
    }

    private boolean canMatchAbsentColumn(DetectionCriteria criteria, String column, RuntimeException exception) {
        return switch (column) {
            case OtlpMetricSemanticLabels.HERTZBEAT_COLLECTOR_ID -> criteria.collectorId() == null;
            case GreptimeInstrumentationDetectionQueryFactory.SERVICE_NAMESPACE -> criteria.serviceNamespace() == null;
            case GreptimeInstrumentationDetectionQueryFactory.ENVIRONMENT -> criteria.environment() == null;
            case OtlpMetricSemanticLabels.SERVICE_INSTANCE_ID -> {
                if (criteria.serviceInstanceId() == null) {
                    throw exception;
                }
                yield false;
            }
            case OtlpMetricSemanticLabels.HTTP_ROUTE -> {
                if (criteria.endpoint() == null) {
                    throw exception;
                }
                yield false;
            }
            default -> throw exception;
        };
    }

    private Set<String> metricColumns(GreptimeSqlQueryExecutor executor) {
        List<Map<String, Object>> columns = executor.executeStrict("DESCRIBE greptime_physical_table");
        if (columns == null || columns.isEmpty()) {
            throw new IllegalStateException("Greptime returned an empty native metrics schema");
        }
        Set<String> names = new HashSet<>();
        for (Map<String, Object> column : columns) {
            if (column == null || !(column.get("Column") instanceof String name) || name.isBlank()) {
                throw new IllegalStateException("Greptime returned an unexpected native metrics schema");
            }
            names.add(name);
        }
        return names;
    }

    private boolean nativeMetricsTablePending(RuntimeException exception) {
        String error = greptimeError(exception, 4001);
        if (error != null) {
            return error.startsWith("Failed to plan SQL: Table not found: ") && error.endsWith(".greptime_physical_table");
        }
        // On the first write GreptimeDB exposes just timestamp and value before installing labels.
        // Wait for the next scoped poll. Never drop the workspace filter or mask a labelled table's schema errors.
        return UNLABELLED_METRICS_ERROR.equals(greptimeError(exception, 3000));
    }

    private String greptimeError(RuntimeException exception, int code) {
        for (Throwable cause = exception; cause != null; cause = cause.getCause()) {
            if (cause instanceof HttpClientErrorException http && http.getStatusCode().value() == 400) {
                var body = JsonUtil.fromJsonQuietly(http.getResponseBodyAsString());
                if (body == null || !body.path("code").isIntegralNumber() || body.path("code").asInt() != code) {
                    return null;
                }
                return body.path("error").asText("");
            }
        }
        return null;
    }

    private GreptimeSqlQueryExecutor executorOrNull() {
        try {
            return executorProvider.getIfAvailable();
        } catch (RuntimeException exception) {
            return null;
        }
    }

    private DetectionSnapshot unavailableSnapshot(DetectionErrorCode reason) {
        EnumMap<Signal, SignalObservation> observations = new EnumMap<>(Signal.class);
        for (Signal signal : Signal.values()) {
            observations.put(signal, SignalObservation.unavailable(reason));
        }
        return new DetectionSnapshot(observations);
    }

    private Long latestTimestamp(List<Map<String, Object>> rows) {
        if (rows == null || rows.isEmpty() || rows.getFirst() == null) {
            return null;
        }
        Map<String, Object> row = rows.getFirst();
        if (!row.containsKey(LAST_RECEIVED_AT)) {
            throw new IllegalArgumentException("Greptime detection query returned an unexpected schema");
        }
        Object value = row.get(LAST_RECEIVED_AT);
        return value == null ? null : timestampMillis(value);
    }

    private long timestampMillis(Object value) {
        if (value instanceof Number number) {
            return numericTimestampMillis(number.longValue());
        }
        if (value instanceof Instant instant) {
            return instant.toEpochMilli();
        }
        if (value instanceof Timestamp timestamp) {
            return timestamp.toInstant().toEpochMilli();
        }
        if (value instanceof Date date) {
            return date.getTime();
        }
        if (value instanceof OffsetDateTime offsetDateTime) {
            return offsetDateTime.toInstant().toEpochMilli();
        }
        if (value instanceof ZonedDateTime zonedDateTime) {
            return zonedDateTime.toInstant().toEpochMilli();
        }
        if (value instanceof LocalDateTime localDateTime) {
            return localDateTime.toInstant(ZoneOffset.UTC).toEpochMilli();
        }
        return timestampTextMillis(String.valueOf(value));
    }

    private long timestampTextMillis(String value) {
        String text = value.trim();
        try {
            return numericTimestampMillis(Long.parseLong(text));
        } catch (NumberFormatException ignored) {
            // Greptime SQL commonly returns an ISO timestamp instead of epoch milliseconds.
        }
        try {
            return Instant.parse(text).toEpochMilli();
        } catch (DateTimeParseException ignored) {
            // Offset and SQL timestamp forms are handled below.
        }
        try {
            return OffsetDateTime.parse(text).toInstant().toEpochMilli();
        } catch (DateTimeParseException ignored) {
            // Continue with Greptime's SQL timestamp representation.
        }
        try {
            return Timestamp.valueOf(text).toLocalDateTime().toInstant(ZoneOffset.UTC).toEpochMilli();
        } catch (IllegalArgumentException exception) {
            throw new IllegalArgumentException("Greptime returned an invalid detection timestamp", exception);
        }
    }

    private long numericTimestampMillis(long value) {
        if (value >= NANOSECOND_EPOCH_MIN_ABSOLUTE || value <= -NANOSECOND_EPOCH_MIN_ABSOLUTE) {
            return Math.floorDiv(value, 1_000_000L);
        }
        if (value >= MICROSECOND_EPOCH_MIN_ABSOLUTE || value <= -MICROSECOND_EPOCH_MIN_ABSOLUTE) {
            return Math.floorDiv(value, 1_000L);
        }
        return value;
    }
}
