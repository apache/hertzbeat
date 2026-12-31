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

package org.apache.hertzbeat.observability.traces.controller;

import jakarta.servlet.http.HttpServletRequest;

import org.apache.hertzbeat.common.observability.dto.trace.TraceAnalytics;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySource;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.observability.traces.dto.TraceOperationQuery;
import org.apache.hertzbeat.observability.traces.dto.TraceOperationQueryDecoder;
import org.apache.hertzbeat.observability.traces.service.EntityTraceQueryService;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.util.Map;

/**
 * Strict read-only POST, protected by the same authentication, workspace and query admission chain.
 */
@RestController
public class TraceOperationQueryController {
    private final EntityTraceQueryService service;
    private final ObservabilityQueryAdmissionService admission;

    public TraceOperationQueryController(
            EntityTraceQueryService service, ObservabilityQueryAdmissionService admission) {
        this.service = service;
        this.admission = admission;
    }

    @PostMapping(
            path = "/api/traces/query-v2",
            consumes = "application/json",
            produces = "application/json")
    public TraceOperationQuery.Result query(HttpServletRequest request) throws IOException {
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (workspace == null || !workspace.equals(AuthTokenRequestContext.currentWorkspaceId())) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        if (request.getParameterMap().keySet().stream().anyMatch(key -> !"source".equals(key))
                || (request.getParameterValues("source") != null
                && request.getParameterValues("source").length != 1)) {
            throw new ObservabilityQueryRequestException();
        }
        try {
            TelemetrySource.parse(request.getParameter("source"));
        } catch (IllegalArgumentException invalid) {
            throw new ObservabilityQueryRequestException();
        }
        var query = TraceOperationQueryDecoder.decode(request.getInputStream());
        if (TelemetrySourceContext.isSelf() && query.scope().hideInternal()) {
            throw new ObservabilityQueryRequestException();
        }
        String display = request.getHeader("X-HertzBeat-Span-Display");
        if (display != null && (!"spans".equals(query.shape()) || !TraceAnalytics.SPAN_DISPLAY_V2.equals(display))) {
            throw new ObservabilityQueryRequestException();
        }
        return admission.execute("traces", () -> {
            var result = service.queryOperationSet(query);
            if (display != null) {
                return new TraceOperationQuery.Result(result.contract(), result.requestId(), result.shape(), result.applied(),
                        service.includeSpanDisplay(workspace, result.evidence()));
            }
            return result;
        });
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Map<String, String>> missingAuthentication(
            ResponseStatusException exception) {
        return ResponseEntity.status(exception.getStatusCode())
                .body(Map.of("errorCode", "authentication_required"));
    }

    @ExceptionHandler(ObservabilityQueryRequestException.class)
    public ResponseEntity<Map<String, String>> invalid() {
        return ResponseEntity.badRequest()
                .body(Map.of("errorCode", ObservabilityQueryRequestException.ERROR_CODE));
    }
}
