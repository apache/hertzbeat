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

package org.apache.hertzbeat.observability.shared.query;

import org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes;
import org.springframework.util.StringUtils;

/** Existing trace route scope extraction; no changed precedence or widened filters. */
public final class TraceQueryScopeResolver {
    private TraceQueryScopeResolver() {}

    public static ScopedFilters resolve(
            Long entityId,
            String entityType,
            String collectorId,
            String instance,
            String endpoint,
            String resourceFilter,
            String attributeFilter) {
        TelemetryQueryContextScope queryContextScope =
                new TelemetryQueryContextScope(instance, endpoint);
        String collectorScopedResourceFilter =
                CollectorResourceScope.apply(
                        mergeEntityContextResourceFilter(entityId, entityType, resourceFilter),
                        collectorId);
        return new ScopedFilters(
                queryContextScope.applyResourceFilter(collectorScopedResourceFilter),
                queryContextScope.applyAttributeFilter(attributeFilter));
    }

    private static String mergeEntityContextResourceFilter(
            Long entityId, String entityType, String resourceFilter) {
        String normalizedResourceFilter = StringUtils.trimWhitespace(resourceFilter);
        String scopedResourceFilter = normalizedResourceFilter;
        String normalizedEntityType = StringUtils.trimWhitespace(entityType);
        if (!StringUtils.hasText(normalizedEntityType)
                || !normalizedEntityType.matches("[A-Za-z0-9_.:-]+")) {
            return scopedResourceFilter;
        }
        if (StringUtils.hasText(scopedResourceFilter)
                && scopedResourceFilter.contains(
                        OtlpResourceSemanticAttributes.HERTZBEAT_ENTITY_TYPE)) {
            return scopedResourceFilter;
        }
        String entityTypeFilter =
                OtlpResourceSemanticAttributes.HERTZBEAT_ENTITY_TYPE
                        + "=\""
                        + normalizedEntityType
                        + "\"";
        return StringUtils.hasText(scopedResourceFilter)
                ? scopedResourceFilter + " and " + entityTypeFilter
                : entityTypeFilter;
    }

    /** Exact scope strings used by old and new trace execution. */
    public record ScopedFilters(String resourceFilter, String attributeFilter) {}
}
