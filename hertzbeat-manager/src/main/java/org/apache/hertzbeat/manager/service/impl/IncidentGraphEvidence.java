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

import static org.apache.hertzbeat.manager.service.impl.ExploreEvidenceDocument.JSON;
import static org.apache.hertzbeat.manager.service.impl.WorkspaceIncidentService.require;

import java.io.IOException;
import java.io.InputStream;
import java.util.HashSet;
import java.util.Objects;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;

/** Verifies every retained native measurement against the same admitted, workspace-scoped console used by Explore. */
@Service
@RequiredArgsConstructor
public class IncidentGraphEvidence {
    private static final Set<String> EMPTY_REASONS = Set.of("no_matching_metrics", "current_time_range_no_data");
    private static final int MAX_BYTES = 512 * 1024;
    private final CollectorScopedMetricsQueryService metrics;
    private final ObservabilityQueryAdmissionService admission;
    private final PersesDashboardDocumentValidator validator;

    public static WorkspaceIncidentService.Declaration readDeclaration(InputStream stream) throws IOException {
        byte[] bytes = stream.readNBytes(MAX_BYTES + 1);
        if (bytes.length > MAX_BYTES) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE, "Graph exceeds the incident evidence limit");
        }
        try {
            JsonNode draft = JSON.readTree(bytes);
            require(draft != null && draft.propertyNames().equals(Set.of("title", "severity", "signal"))
                    && draft.path("title").isString() && draft.path("severity").isString());
            return new WorkspaceIncidentService.Declaration(draft.get("title").asString(), draft.get("severity").asString(), draft.get("signal"));
        } catch (JacksonException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid incident declaration", invalid);
        }
    }

    public void verify(String workspace, JsonNode signal) {
        require(signal.isObject() && signal.propertyNames().equals(Set.of("query", "quickTitle", "reads"))
                && (signal.path("quickTitle").isNull() || signal.path("quickTitle").isString() && signal.get("quickTitle").asString().length() <= 120));
        var query = signal.path("query");
        ExploreEvidenceDocument.validateMetricQuery(query, validator);
        boolean self = "self".equals(query.path("source").asString(""));
        if (self != TelemetrySourceContext.isSelf() || self && !workspace.equals(TelemetrySourceContext.capture().workspaceId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Graph source does not match authorized telemetry");
        }
        var reads = signal.path("reads");
        require(reads.isArray() && !reads.isEmpty() && reads.size() <= 16);
        var sources = new IncidentGraphSources(query);
        var authoredRows = new HashSet<JsonNode>();
        for (var read : reads) {
            require(read.isObject() && read.propertyNames().equals(Set.of("params", "query", "datasource", "queryMode", "frames"))
                    && read.path("query").isString() && read.path("datasource").isString()
                    && (read.path("queryMode").isNull() || read.path("queryMode").isString()) && read.path("frames").isArray());
            if (sources.accept(read.path("params"))) {
                authoredRows.add(read.path("params"));
            }
        }
        sources.requireComplete();
        boolean measuredAuthoredRow = false;
        for (var read : reads) {
            var request = IncidentGraphSources.request(workspace, read.get("params"));
            var result = admission.execute("metrics", () -> metrics.query(request));
            measuredAuthoredRow |= compare(read, result, request) && authoredRows.contains(read.get("params"));
        }
        if (!measuredAuthoredRow) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "No authored graph row has a measured sample");
        }
    }

    private static boolean compare(JsonNode read, OtlpMetricsConsoleDto actual, CollectorScopedMetricsQueryService.Request request) {
        if (actual == null || actual.getErrorMessage() != null || actual.getResults() == null
                || actual.getEmptyStateReason() != null && !EMPTY_REASONS.contains(actual.getEmptyStateReason())
                || !Objects.equals(actual.getResults().getStatus(), 200) || actual.getResults().getFrames() == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Metric source unavailable");
        }
        var frames = JSON.valueToTree(actual.getResults().getFrames());
        if (actual.getContext() == null || !Objects.equals(actual.getContext().getStart(), request.start())
                || !Objects.equals(actual.getContext().getEnd(), request.end()) || !Objects.equals(actual.getQuery(), read.get("query").asString())
                || !Objects.equals(actual.getDatasource(), read.get("datasource").asString())
                || !Objects.equals(actual.getQueryMode(), read.get("queryMode").asString(null))
                || !sameMeasurements(frames, read.get("frames"))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Graph evidence changed");
        }
        return frames.valueStream().anyMatch(IncidentGraphEvidence::hasMeasurement);
    }

    // JSON numbers have a single representation in the browser (for example a native 2.0 is submitted as 2).
    private static boolean sameMeasurements(JsonNode left, JsonNode right) {
        if (left.isNumber() && right.isNumber()) {
            return left.decimalValue().compareTo(right.decimalValue()) == 0;
        }
        if (left.isObject() && right.isObject()) {
            return left.propertyNames().equals(right.propertyNames())
                    && left.propertyNames().stream().allMatch(name -> sameMeasurements(left.get(name), right.get(name)));
        }
        if (left.isArray() && right.isArray() && left.size() == right.size()) {
            for (int index = 0; index < left.size(); index++) {
                if (!sameMeasurements(left.get(index), right.get(index))) {
                    return false;
                }
            }
            return true;
        }
        return left.equals(right);
    }

    private static boolean hasMeasurement(JsonNode frame) {
        var fields = frame.at("/schema/fields");
        for (int index = 0; index < fields.size(); index++) {
            int column = index;
            String type = fields.get(index).path("type").asString("");
            if ("number".equals(type) && frame.path("data").valueStream().anyMatch(row -> finite(row.path(column)))) {
                return true;
            }
            if ("histogram".equals(type) && frame.path("data").valueStream().anyMatch(row -> row.path(column).isObject())) {
                return true;
            }
        }
        return false;
    }

    private static boolean finite(JsonNode value) {
        try {
            return (value.isNumber() || value.isString()) && Double.isFinite(Double.parseDouble(value.asString()));
        } catch (NumberFormatException invalid) {
            return false;
        }
    }
}
