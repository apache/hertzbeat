/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.traces.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import io.opentelemetry.api.trace.SpanId;

import org.apache.hertzbeat.common.observability.dto.trace.TraceAnalytics;
import org.apache.hertzbeat.common.observability.dto.trace.TraceListItemDto;
import org.apache.hertzbeat.common.observability.dto.trace.TraceOperationSet;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.observability.traces.service.EntityTraceQueryService;
import org.springframework.util.StringUtils;

import java.util.List;
import java.util.Map;

/** Validated v2 request and executed bounded-query receipt; legacy contracts remain separate. */
public record TraceOperationQuery(
        String contract,
        String requestId,
        String shape,
        String population,
        TraceAnalytics.Window window,
        Scope scope,
        TraceOperationSet operationSet,
        Options options) {
    public static final String CONTRACT = "trace-operation-set/v1";

    public TraceOperationQuery {
        if (!CONTRACT.equals(contract)
                || requestId == null
                || !requestId.matches("[A-Za-z0-9._:-]{1,128}")
                || window == null
                || scope == null
                || options == null
                || !List.of("list", "spans", "facets", "histogram", "groups").contains(shape)) {
            throw new ObservabilityQueryRequestException();
        }
        TraceAnalytics.population(population);
        if ("list".equals(shape) && !"matched_traces".equals(population)
                || "spans".equals(shape) && !"matched_spans".equals(population)) {
            throw new ObservabilityQueryRequestException();
        }
        options.validate(shape);
    }

    /** Existing fixed selectors; client workspace is never accepted. */
    public record Scope(
            Long entityId,
            String entityType,
            String traceId,
            String spanId,
            boolean errorOnly,
            String serviceName,
            String serviceNamespace,
            String environment,
            String collectorId,
            String instance,
            String endpoint,
            String resourceFilter,
            String attributeFilter,
            String operationName,
            Long minDurationMs,
            Long maxDurationMs,
            String spanScope,
            boolean hideInternal) {
        public Scope {
            if (StringUtils.hasText(entityType)
                            && !StringUtils.trimWhitespace(entityType).matches("[A-Za-z0-9_.:-]+")
                    || entityId != null && entityId <= 0
                    || minDurationMs != null
                            && (minDurationMs < 0 || minDurationMs > Long.MAX_VALUE / 1_000_000L)
                    || maxDurationMs != null
                            && (maxDurationMs < 0 || maxDurationMs > Long.MAX_VALUE / 1_000_000L)
                    || minDurationMs != null
                            && maxDurationMs != null
                            && minDurationMs > maxDurationMs
                    || traceId != null && !traceId.matches("[A-Za-z0-9][A-Za-z0-9._:-]{0,127}")
                    || spanId != null && !SpanId.isValid(spanId)
                    || spanScope != null
                            && !List.of("all", "root", "entrypoint", "entrypoint-spans", "entry")
                                    .contains(spanScope)) {
                throw new ObservabilityQueryRequestException();
            }
        }
    }

    /** Validated shape options and normalized executed acknowledgement. */
    public record Options(
            String field, int limit, int bucketCount, int pageIndex, int pageSize, String sort) {
        private void validate(String shape) {
            if (pageIndex < 0
                    || pageSize < 1
                    || pageSize > ("list".equals(shape) ? 1000 : 100)
                    || limit < 1
                    || limit > 100
                    || bucketCount < 1
                    || bucketCount > 60) {
                throw new ObservabilityQueryRequestException();
            }
            if ("facets".equals(shape) || "groups".equals(shape)) {
                TraceAnalytics.field(field);
            }
            if ("list".equals(shape)) {
                EntityTraceQueryService.parseTraceSort(sort);
            } else if ("spans".equals(shape)
                            && !List.of("newest", "oldest", "duration_desc").contains(sort)
                    || "groups".equals(shape)
                            && !List.of("count-desc", "error-count-desc").contains(sort)) {
                throw new ObservabilityQueryRequestException();
            }
        }

        public Map<String, Object> applied(String shape) {
            return switch (shape) {
                case "list", "spans" ->
                        Map.of("pageIndex", pageIndex, "pageSize", pageSize, "sort", sort);
                case "facets" -> Map.of("field", field, "limit", limit);
                case "groups" -> Map.of("field", field, "limit", limit, "orderBy", sort);
                case "histogram" -> Map.of("bucketCount", bucketCount);
                default -> throw new ObservabilityQueryRequestException();
            };
        }
    }

    public static Map<String, Object> identity() {
        return Map.of(
                "field",
                "span.operationName",
                "source",
                "physical.span_name",
                "normalization",
                "identity",
                "caseSensitive",
                true);
    }

    /** Receipt created after actual same-span execution. */
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Applied(
            Map<String, Object> operationIdentity,
            Map<String, Object> operationSet,
            String stage,
            Map<String, Object> options,
            Map<String, Object> effectiveScope,
            TraceAnalytics.Window window,
            String population,
            TraceAnalytics.Coverage coverage) {}

    /** Versioned result; unavailable retrieval has no applied-success receipt. */
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Result(
            String contract,
            String requestId,
            String shape,
            Applied applied,
            TraceAnalytics.Evidence<?> evidence) {}

    /** Filtered trace population counted before paging. */
    public record ListData(
            List<TraceListItemDto> content,
            long totalElements,
            int pageIndex,
            int pageSize,
            String sort,
            @JsonInclude(JsonInclude.Include.NON_NULL) Boolean outsideRetention) {}
}
