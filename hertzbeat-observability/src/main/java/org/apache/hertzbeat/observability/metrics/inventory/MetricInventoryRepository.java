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

package org.apache.hertzbeat.observability.metrics.inventory;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Metadata;

/** Typed storage boundary for exact-scope metric-name discovery. */
public interface MetricInventoryRepository {

    Result findMetricNames(Query query);

    /** Enrich only names already discovered under an authorized row scope. */
    default Map<String, Metadata> findMetadata(List<String> authorizedNames) {
        return Map.of();
    }

    /** Read a declaration for a requested name only if this workspace has reported it. */
    default Optional<Metadata> findReportedMetadata(String workspaceId, String metric) {
        return Optional.empty();
    }

    default Labels findLabels(String metric, List<String> matchers, long start, long end, String label, int limit) {
        return new Labels("unavailable", false, List.of());
    }

    /** Discover suggestions for the union of fully scoped matcher conjunctions. */
    default Labels findLabelsMatchingAny(String metric, List<List<String>> alternatives, long start, long end, String label, int limit) {
        if (alternatives.size() == 1) {
            return findLabels(metric, alternatives.getFirst(), start, end, label, limit);
        }
        return new Labels("unavailable", false, List.of());
    }

    /** Bounded label discovery storage outcome. */
    record Labels(String state, boolean truncated, List<String> items) {
    }

    /** Exact metric inventory scope. */
    record Query(
            String workspaceId,
            String serviceName,
            String serviceNamespace,
            String environment,
            String collectorId,
            String instance,
            String endpoint,
            long start,
            long end,
            String search,
            int limit,
            boolean runtimeOnly,
            String after,
            Long unqueriedSince,
            boolean includeTypes
    ) {
        public Query(String workspaceId, String serviceName, String serviceNamespace, String environment,
                     String collectorId, String instance, String endpoint, long start, long end, String search, int limit,
                     boolean runtimeOnly, String after, Long unqueriedSince) {
            this(workspaceId, serviceName, serviceNamespace, environment, collectorId, instance, endpoint, start, end, search,
                    limit, runtimeOnly, after, unqueriedSince, false);
        }

        public Query(String workspaceId, String serviceName, String serviceNamespace, String environment,
                     String collectorId, String instance, String endpoint, long start, long end, String search, int limit,
                     boolean runtimeOnly, String after) {
            this(workspaceId, serviceName, serviceNamespace, environment, collectorId, instance, endpoint,
                    start, end, search, limit, runtimeOnly, after, null);
        }

        public Query(String workspaceId, String serviceName, String serviceNamespace, String environment,
                     String collectorId, String instance, String endpoint, long start, long end, String search, int limit,
                     boolean runtimeOnly) {
            this(workspaceId, serviceName, serviceNamespace, environment, collectorId, instance, endpoint,
                    start, end, search, limit, runtimeOnly, null);
        }

        public Query(String workspaceId, String serviceName, String serviceNamespace, String environment,
                     String collectorId, String instance, String endpoint, long start, long end, String search, int limit) {
            this(workspaceId, serviceName, serviceNamespace, environment, collectorId, instance, endpoint,
                    start, end, search, limit, false);
        }
    }

    /** Storage outcome that keeps valid empty results distinct from failures. */
    record Result(Status status, List<String> names, String errorMessage, Map<String, Long> lastSampleTimes,
                  Map<String, MetricInventoryTypes> observedTypes) {

        public static final String INVENTORY_UNAVAILABLE = "metric_inventory_unavailable";
        public static final String INVENTORY_SCHEMA_INCOMPATIBLE = "metric_inventory_schema_incompatible";

        public Result(Status status, List<String> names, String errorMessage) {
            this(status, names, errorMessage, Map.of());
        }

        public Result(Status status, List<String> names, String errorMessage, Map<String, Long> lastSampleTimes) {
            this(status, names, errorMessage, lastSampleTimes, Map.of());
        }

        public Result {
            status = Objects.requireNonNull(status, "status");
            lastSampleTimes = status == Status.SUCCESS ? Map.copyOf(lastSampleTimes) : Map.of();
            observedTypes = status == Status.SUCCESS ? Map.copyOf(observedTypes) : Map.of();
            switch (status) {
                case SUCCESS -> {
                    names = names == null ? List.of() : List.copyOf(names);
                    errorMessage = null;
                }
                case UNSUPPORTED -> {
                    names = List.of();
                    errorMessage = null;
                }
                case FAILURE -> {
                    names = List.of();
                    errorMessage = INVENTORY_SCHEMA_INCOMPATIBLE.equals(errorMessage)
                            ? INVENTORY_SCHEMA_INCOMPATIBLE : INVENTORY_UNAVAILABLE;
                }
                default -> throw new IllegalStateException("Unsupported metric inventory status");
            }
        }

        public static Result success(List<String> names) {
            return new Result(Status.SUCCESS, names == null ? List.of() : List.copyOf(names), null);
        }

        public static Result unsupported() {
            return new Result(Status.UNSUPPORTED, List.of(), null);
        }

        public static Result schemaIncompatible() {
            return new Result(Status.FAILURE, List.of(), INVENTORY_SCHEMA_INCOMPATIBLE);
        }

        public static Result failure() {
            return new Result(Status.FAILURE, List.of(), INVENTORY_UNAVAILABLE);
        }
    }

    /** Metric inventory execution status. */
    enum Status {
        SUCCESS,
        UNSUPPORTED,
        FAILURE
    }
}
