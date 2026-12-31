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

package org.apache.hertzbeat.ai.gateway.metrics;

import java.time.Duration;
import java.util.Map;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Reviews one external metric question without executing or saving a query. */
@RestController
public class MetricAskController {
    private final MetricAskCatalog catalog;
    private final MetricAskModel model;
    private final ObservabilityQueryAdmissionService admission;
    private final boolean enabled;

    MetricAskController(MetricAskCatalog catalog, MetricAskModel model, ObservabilityQueryAdmissionService admission,
                        @Value("${hertzbeat.metrics.natural-language.enabled:true}") boolean enabled) {
        this.catalog = catalog;
        this.model = model;
        this.admission = admission;
        this.enabled = enabled;
    }

    @PostMapping("/api/metrics/query-proposal")
    public ResponseEntity<Message<MetricAskProposal>> propose(@RequestParam String source, @RequestBody Map<String, Object> input) {
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (workspace == null || !workspace.equals(AuthTokenRequestContext.currentWorkspaceId())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
        if (!enabled || !"external".equals(source)) {
            return ok(MetricAskProposal.status(enabled ? "unsupported" : "disabled"));
        }
        MetricAskProposal.Request request;
        try {
            request = MetricAskModel.JSON.convertValue(input, MetricAskProposal.Request.class);
        } catch (IllegalArgumentException invalid) {
            return ResponseEntity.badRequest().build();
        }
        if (request == null || request.scope() == null || request.question() == null || request.question().isBlank()
                || request.question().length() > 512 || request.scope().start() <= 0 || request.scope().end() <= request.scope().start()
                || request.currentMetric() != null && request.currentMetric().length() > 256
                || request.existingFilter() != null && request.existingFilter().length() > 1024) {
            return ResponseEntity.badRequest().build();
        }
        if (request.scope().end() - request.scope().start() > Duration.ofDays(1).toMillis()) {
            return ok(MetricAskProposal.status("narrow_scope"));
        }
        if (MetricAskQuestion.outsideRowGrammar(request.question())
                || request.scope().operationName() != null && !request.scope().operationName().isBlank()) {
            return ok(MetricAskProposal.status("unsupported"));
        }
        var question = MetricAskQuestion.parse(request.question());
        if (question.groups().size() > 4 || question.filters().size() > 4) {
            return ok(MetricAskProposal.status("unsupported"));
        }
        MetricAskCatalog.Evidence evidence;
        try {
            evidence = admission.execute("metrics", () -> catalog.read(workspace, request, question));
        } catch (ObservabilityQueryRequestException invalid) {
            return ok(MetricAskProposal.status("unsupported"));
        } catch (RuntimeException unavailable) {
            return ok(MetricAskProposal.status("inventory_unavailable"));
        }
        return ok("ready".equals(evidence.state()) ? model.generate(request.question(), question, evidence)
                : MetricAskProposal.status(evidence.state()));
    }

    private static ResponseEntity<Message<MetricAskProposal>> ok(MetricAskProposal proposal) {
        return ResponseEntity.ok(Message.success(proposal));
    }
}
