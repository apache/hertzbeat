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

package org.apache.hertzbeat.observability.logs.controller;

import java.util.Map;
import org.apache.hertzbeat.common.observability.dto.log.LogFacets;
import org.apache.hertzbeat.common.observability.dto.log.LogSeverityCategory;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes;
import org.apache.hertzbeat.observability.logs.query.LogAttributeFilterParser;
import org.apache.hertzbeat.observability.logs.query.LogFilterQueryException;
import org.apache.hertzbeat.observability.logs.query.LogGroupSelectionParser;
import org.apache.hertzbeat.observability.logs.query.LogNumericRangeParser;
import org.apache.hertzbeat.observability.logs.query.LogSearchParser;
import org.apache.hertzbeat.observability.logs.service.LogQueryService;
import org.apache.hertzbeat.observability.shared.query.CollectorResourceScope;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.observability.shared.query.TelemetryQueryContextScope;
import org.springframework.util.StringUtils;

/** Canonical facet scope for HTTP requests that inspect stored log populations. */
public final class LogFacetQueryParameters {

    private LogFacetQueryParameters() { }

    /** Parse the full operator scope after the caller binds its authenticated workspace. */
    public static LogQueryService.FacetQuery facetQuery(String workspace, Map<String, String> parameters) {
        try {
            LogSearchParser.validateQuery(parameters.get("searchSyntax"), parameters.get("search"));
            LogGroupSelectionParser.parse(parameters.get("logGroupSelection"));
            LogNumericRangeParser.parse(parameters.get("logNumericRange"));
            long start = Long.parseLong(parameters.get("start"));
            long end = Long.parseLong(parameters.get("end"));
            new LogFacets.Window(start, end);
            Long entityId = parameters.containsKey("entityId") ? Long.valueOf(parameters.get("entityId")) : null;
            if (entityId != null && entityId <= 0) {
                throw new ObservabilityQueryRequestException();
            }
            var filters = scopeFilters(entityId, parameters.get("entityType"), parameters.get("collectorId"),
                    parameters.get("instance"), parameters.get("endpoint"), parameters.get("resourceFilter"),
                    parameters.get("attributeFilter"));
            Integer severity = parameters.containsKey("severityNumber") ? Integer.valueOf(parameters.get("severityNumber")) : null;
            if (severity != null && (severity < 1 || severity > 24)) {
                throw new ObservabilityQueryRequestException();
            }
            return new LogQueryService.FacetQuery(workspace, entityId, start, end, parameters.get("traceId"),
                    parameters.get("spanId"), severity, parameters.get("severityText"),
                    parseSeverityCategory(parameters.get("severityCategory")), parameters.get("search"),
                    parameters.get("serviceName"), parameters.get("serviceNamespace"), parameters.get("environment"),
                    filters.resourceFilter(), filters.attributeFilter(), facetBoolean(parameters, "hideInternal"),
                    facetBoolean(parameters, "hideNoise"), parameters.get("searchSyntax"), parameters.get("logGroupSelection"), parameters.get("logNumericRange"));
        } catch (LogFilterQueryException exception) {
            throw exception;
        } catch (IllegalArgumentException exception) {
            throw new ObservabilityQueryRequestException();
        }
    }

    private static boolean facetBoolean(Map<String, String> parameters, String key) {
        String value = parameters.getOrDefault(key, "false");
        if (!"true".equalsIgnoreCase(value) && !"false".equalsIgnoreCase(value)) {
            throw new ObservabilityQueryRequestException();
        }
        boolean enabled = Boolean.parseBoolean(value);
        if (enabled && "hideInternal".equals(key)
                && TelemetrySourceContext.isSelf()) {
            throw new ObservabilityQueryRequestException();
        }
        return enabled;
    }

    static LogSeverityCategory parseSeverityCategory(String value) {
        try {
            return LogSeverityCategory.parse(value);
        } catch (IllegalArgumentException ex) {
            throw new ObservabilityQueryRequestException();
        }
    }

    private static String mergeEntityContextResourceFilter(Long entityId, String entityType, String resourceFilter) {
        String normalizedResourceFilter = StringUtils.trimWhitespace(resourceFilter);
        String scopedResourceFilter = normalizedResourceFilter;
        if (entityId != null && entityId > 0 && (StringUtils.hasText(scopedResourceFilter)
                ? !scopedResourceFilter.contains(OtlpResourceSemanticAttributes.HERTZBEAT_ENTITY_ID)
                : true)) {
            String entityIdFilter = OtlpResourceSemanticAttributes.HERTZBEAT_ENTITY_ID + "=\"" + entityId + "\"";
            scopedResourceFilter = StringUtils.hasText(scopedResourceFilter)
                    ? scopedResourceFilter + " and " + entityIdFilter
                    : entityIdFilter;
        }
        String normalizedEntityType = StringUtils.trimWhitespace(entityType);
        if (!StringUtils.hasText(normalizedEntityType) || !normalizedEntityType.matches("[A-Za-z0-9_.:-]+")) {
            return scopedResourceFilter;
        }
        if (StringUtils.hasText(scopedResourceFilter)
                && scopedResourceFilter.contains(OtlpResourceSemanticAttributes.HERTZBEAT_ENTITY_TYPE)) {
            return scopedResourceFilter;
        }
        String entityTypeFilter = OtlpResourceSemanticAttributes.HERTZBEAT_ENTITY_TYPE + "=\"" + normalizedEntityType + "\"";
        return StringUtils.hasText(scopedResourceFilter)
                ? scopedResourceFilter + " and " + entityTypeFilter
                : entityTypeFilter;
    }

    static ScopedFilters scopeFilters(Long entityId, String entityType, String collectorId, String instance,
                                       String endpoint, String resourceFilter, String attributeFilter) {
        LogAttributeFilterParser.parse(resourceFilter);
        LogAttributeFilterParser.parse(attributeFilter);
        TelemetryQueryContextScope queryContextScope = new TelemetryQueryContextScope(instance, endpoint);
        String collectorScopedResourceFilter = CollectorResourceScope.apply(
                mergeEntityContextResourceFilter(entityId, entityType, resourceFilter), collectorId);
        return new ScopedFilters(
                queryContextScope.applyResourceFilter(collectorScopedResourceFilter),
                queryContextScope.applyAttributeFilter(attributeFilter));
    }

    record ScopedFilters(String resourceFilter, String attributeFilter) {
    }
}
