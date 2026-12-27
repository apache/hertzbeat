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

package org.apache.hertzbeat.manager.service.impl;

import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.apache.hertzbeat.alert.service.DataSourceService;
import org.apache.hertzbeat.alert.service.LogWindowReader;
import org.apache.hertzbeat.common.observability.dto.log.LogAnalysis;
import org.apache.hertzbeat.common.observability.dto.log.LogFacets;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.manager.service.logs.LogErrorIssueService;
import org.apache.hertzbeat.observability.logs.controller.LogFacetQueryParameters;
import org.apache.hertzbeat.observability.logs.service.LogQueryService;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.springframework.stereotype.Service;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.MapperFeature;
import tools.jackson.databind.json.JsonMapper;

/** Executes the Explore population and measure through the same scoped analysis reader. */
@Service
public class ScopedLogWindowReader implements LogWindowReader {
    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).build();
    private static final Set<String> FILTERS = Set.of("serviceName", "serviceNamespace", "environment", "entityId", "entityType",
            "collectorId", "instance", "endpoint", "resourceFilter", "attributeFilter", "traceId", "spanId", "severityNumber",
            "severityText", "severityCategory", "search", "searchSyntax", "logGroupSelection", "logNumericRange", "hideInternal", "hideNoise");
    private final LogErrorIssueService issues;

    private final LogQueryService logs;
    private final ObservabilityQueryAdmissionService admission;

    public ScopedLogWindowReader(LogQueryService logs, ObservabilityQueryAdmissionService admission, LogErrorIssueService issues) {
        this.issues = issues;
        this.logs = logs;
        this.admission = admission;
    }

    /** Persisted query inputs and window duration, independent of the request clock. */
    private record Condition(int version, Map<String, String> input, long windowMs, LogAnalysis.Measure measure,
                             String comparator, Double threshold, String issueState, String issueMeasure, String release, String filter) {
        boolean validKind() {
            if (version == 1) return issueState == null && issueMeasure == null && release == null && filter == null;
            return version == 2 && issueState != null && Set.of("new", "active").contains(issueState)
                    && issueMeasure != null && Set.of("occurrences", "users", "sessions").contains(issueMeasure)
                    && measure == null && ">".equals(comparator) && threshold >= 0 && threshold == Math.rint(threshold)
                    && threshold <= Integer.MAX_VALUE && (release == null || release.length() <= 256) && (filter == null || filter.length() <= 256);
        }

        LogQueryService.FacetQuery query(String workspace, long end) {
            if (workspace == null || workspace.isBlank() || TelemetrySourceContext.isSelf()) {
                throw new IllegalArgumentException("A log monitor requires its external workspace.");
            }
            if (end <= windowMs) {
                throw new IllegalArgumentException("Invalid log monitor window.");
            }
            var window = new LogFacets.Window(end - windowMs, end);
            var parameters = new HashMap<>(input);
            parameters.put("start", Long.toString(window.start()));
            parameters.put("end", Long.toString(window.end()));
            return LogFacetQueryParameters.facetQuery(workspace, parameters);
        }
    }

    private static Condition parse(String expression) {
        try {
            if (expression != null && expression.length() <= DataSourceService.MAX_QUERY_LENGTH) {
                Condition plan = JSON.readValue(expression, Condition.class);
                if (plan != null && plan.windowMs() > 0 && plan.windowMs() <= 86_400_000L && plan.threshold() != null && Double.isFinite(plan.threshold()) && plan.validKind()
                        && WindowThresholdComparison.OPERATORS.contains(plan.comparator()) && plan.input() != null
                        && FILTERS.containsAll(plan.input().keySet()) && !plan.input().containsValue(null)) {
                    return plan;
                }
            }
        } catch (RuntimeException ignored) {
            // Return a consistent validation error without including the operator's query.
        }
        throw new IllegalArgumentException("Invalid log monitor condition.");
    }

    @Override
    public void validate(String workspace, String expression) {
        parse(expression).query(workspace, System.currentTimeMillis());
    }

    @Override
    public Reading read(String workspace, String expression, long end) {
        return read(workspace, expression, end, 0);
    }

    @Override
    public Reading read(String workspace, String expression, long end, long ruleUpdatedMs) {
        var plan = parse(expression);
        var query = plan.query(workspace, end);
        var window = new LogFacets.Window(query.start(), query.end());
        if (plan.version() == 2) {
            long cutoff = Math.max(ruleUpdatedMs, query.start());
            long sinceNs = cutoff > Long.MAX_VALUE / 1_000_000L ? Long.MAX_VALUE : cutoff * 1_000_000L;
            return Reading.grouped(window, admission.execute("logs", () -> issues.monitor(query, plan.release(), plan.filter(),
                    plan.issueState(), plan.issueMeasure(), sinceNs, plan.threshold().longValue())));
        }
        var request = new LogAnalysis.Request(null, "groups", 1, plan.measure() == null ? "count-desc" : "measure-desc", 1, plan.measure());
        var result = admission.execute("logs", () -> logs.analysis(query, request));
        if (result == null || !window.equals(result.window()) || !Objects.equals(plan.measure(), result.measure()) || result.truncated()
                || result.matchingTotal() > 0 && (result.groups().size() != 1 || !"all".equals(result.groups().getFirst().kind())
                || result.groups().getFirst().count() != result.matchingTotal())) {
            throw new TelemetryStorageUnavailableException();
        }
        Number value = result.matchingTotal();
        if (plan.measure() != null) {
            var measured = result.groups().isEmpty() ? new LogAnalysis.Measurement("no_samples", 0, null)
                    : result.groups().getFirst().measurement();
            if (!"ready".equals(measured.state())) {
                return new Reading(window, measured.state(), null, null);
            }
            value = measured.value();
        }
        return new Reading(window, "ready", value, WindowThresholdComparison.matches(plan.comparator(), value.doubleValue(), plan.threshold()));
    }
}
