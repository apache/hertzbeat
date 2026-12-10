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

package org.apache.hertzbeat.manager.controller;

import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainApprovals;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy;
import org.springframework.http.ResponseEntity;
import org.springframework.http.MediaType;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MissingRequestHeaderException;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Dedicated approval routes reuse existing workbench admission and preserve owner and writer isolation. */
@RestController
public class BrowserDomainPolicyController {
    private static final String SESSION = "/api/browser-domain-approvals/recordings/{id}";
    private static final String RULES = "/api/browser-domain-policies/{collector}/rules";
    private static final String RUN = "/api/browser-domain-approvals/runs/{runId}/scopes/{scope}";
    private static final String OPERATOR = "/api/browser-domain-approvals/sessions/{id}";
    private final BrowserDomainApprovals approvals;

    public BrowserDomainPolicyController(BrowserDomainApprovals approvals) { this.approvals = approvals; }

    private org.apache.hertzbeat.manager.inspection.domain.BrowserDirectRecordingPolicy directPolicy;

    @org.springframework.beans.factory.annotation.Autowired
    public void setDirectPolicy(org.apache.hertzbeat.manager.inspection.domain.BrowserDirectRecordingPolicy directPolicy) {
        this.directPolicy = directPolicy;
    }

    @PostMapping(value = "/api/browser-domain-policies/direct-recording/review", consumes = MediaType.APPLICATION_JSON_VALUE)
    public Message<org.apache.hertzbeat.manager.inspection.domain.BrowserDirectRecordingPolicy.Review> directReview(
            jakarta.servlet.http.HttpServletRequest request) {
        return Message.success(directPolicy.review(BrowserDomainPolicyHttp.directReview(BrowserDomainPolicyHttp.body(request))));
    }

    @PostMapping(value = "/api/browser-domain-policies/direct-recording/revoke", consumes = MediaType.APPLICATION_JSON_VALUE)
    public Message<org.apache.hertzbeat.manager.inspection.domain.BrowserDirectRecordingPolicy.Review> directRevoke(
            jakarta.servlet.http.HttpServletRequest request) {
        var input = BrowserDomainPolicyHttp.directRevoke(BrowserDomainPolicyHttp.body(request));
        return Message.success(directPolicy.revoke(input.origin(), input.ruleId(), input.expectedPolicyRevision()));
    }

    @ModelAttribute
    public void noStore(jakarta.servlet.http.HttpServletResponse response) { response.setHeader("Cache-Control", "no-store"); }

    @GetMapping(SESSION + "/pending")
    public Message<BrowserDomainPolicyHttp.PendingView> pending(@PathVariable String id,
            @RequestHeader(BrowserDomainPolicyHttp.CLIENT_HEADER) String client) {
        return Message.success(approvals.pending(id, client));
    }

    @PostMapping(value = SESSION + "/decisions/{requestId}", consumes = MediaType.APPLICATION_JSON_VALUE)
    public Message<BrowserDomainPolicyHttp.DecisionView> decide(@PathVariable String id, @PathVariable String requestId,
            @RequestHeader(BrowserDomainPolicyHttp.CLIENT_HEADER) String client, jakarta.servlet.http.HttpServletRequest request) {
        return Message.success(approvals.decide(id, client, requestId,
                BrowserDomainPolicyHttp.decision(BrowserDomainPolicyHttp.body(request))));
    }

    @GetMapping(RUN + "/pending")
    public Message<BrowserDomainPolicyHttp.PendingView> runPending(@PathVariable String runId, @PathVariable String scope) {
        return Message.success(approvals.runPending(runId, scope));
    }

    @PostMapping(value = RUN + "/decisions/{requestId}", consumes = MediaType.APPLICATION_JSON_VALUE)
    public Message<BrowserDomainPolicyHttp.DecisionView> runDecide(@PathVariable String runId, @PathVariable String scope,
            @PathVariable String requestId, jakarta.servlet.http.HttpServletRequest request) {
        return Message.success(approvals.runDecision(runId, scope, requestId, BrowserDomainPolicyHttp.decision(BrowserDomainPolicyHttp.body(request))));
    }

    @GetMapping(OPERATOR + "/pending")
    public Message<BrowserDomainPolicyHttp.PendingView> operatorPending(@PathVariable String id) {
        return Message.success(approvals.operatorPending(id));
    }

    @PostMapping(value = OPERATOR + "/decisions/{requestId}", consumes = MediaType.APPLICATION_JSON_VALUE)
    public Message<BrowserDomainPolicyHttp.DecisionView> operatorDecide(@PathVariable String id, @PathVariable String requestId,
            jakarta.servlet.http.HttpServletRequest request) {
        return Message.success(approvals.operatorDecision(id, requestId, BrowserDomainPolicyHttp.decision(BrowserDomainPolicyHttp.body(request))));
    }

    @GetMapping(RULES)
    public Message<BrowserDomainPolicy.Rules> rules(@PathVariable String collector) { return Message.success(approvals.rules(collector)); }

    @PutMapping(value = RULES, consumes = MediaType.APPLICATION_JSON_VALUE)
    public Message<BrowserDomainPolicy.Rules> put(@PathVariable String collector, jakarta.servlet.http.HttpServletRequest request) {
        return Message.success(approvals.put(collector, BrowserDomainPolicyHttp.write(BrowserDomainPolicyHttp.body(request))));
    }

    @DeleteMapping(value = RULES, consumes = MediaType.APPLICATION_JSON_VALUE)
    public Message<BrowserDomainPolicy.Rules> remove(@PathVariable String collector, jakarta.servlet.http.HttpServletRequest request) {
        return Message.success(approvals.remove(collector, BrowserDomainPolicyHttp.delete(BrowserDomainPolicyHttp.body(request))));
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> denied(ResponseStatusException failure) {
        return failure(failure.getStatusCode().value(), failure.getReason());
    }

    @ExceptionHandler(InspectionBrowserFlows.WorkspaceException.class)
    public ResponseEntity<Message<Void>> workspace(InspectionBrowserFlows.WorkspaceException failure) {
        int status = failure.status() == 404 ? 410 : failure.status() == 409 ? 403 : failure.status();
        return failure(status, status == 410 ? "BROWSER_DOMAIN_SESSION_CLOSED" : "BROWSER_DOMAIN_FORBIDDEN");
    }

    @ExceptionHandler(InspectionWorkflowStore.WorkflowException.class)
    public ResponseEntity<Message<Void>> document(InspectionWorkflowStore.WorkflowException failure) {
        return failure(failure.getMessage().contains("NOT_FOUND") ? 404 : 403, "BROWSER_DOMAIN_FORBIDDEN");
    }

    @ExceptionHandler(BrowserDomainPolicy.PolicyException.class)
    public ResponseEntity<Message<Void>> policy(BrowserDomainPolicy.PolicyException failure) {
        String code = failure.getMessage();
        int status = code.contains("UNAVAILABLE") || code.contains("CORRUPT") || code.contains("UNCONFIRMED") ? 503
                : code.contains("SESSION_EXPIRED") || code.contains("SESSION_REVOKED") || code.contains("PENDING_INVALID")
                    || code.contains("INTENT_EXPIRED") || code.contains("INTENT_STALE") ? 410
                : code.contains("CONFLICT") ? 409 : code.contains("FORBIDDEN") || code.contains("WORKBENCH_REQUIRED") ? 403 : 400;
        return failure(status, code);
    }

    @ExceptionHandler({IllegalArgumentException.class, MissingRequestHeaderException.class, HttpMessageNotReadableException.class})
    public ResponseEntity<Message<Void>> invalid() { return failure(400, "BROWSER_DOMAIN_REQUEST_INVALID"); }

    private static ResponseEntity<Message<Void>> failure(int status, String code) {
        return ResponseEntity.status(status).header("Cache-Control", "no-store").body(Message.fail(CommonConstants.FAIL_CODE, code));
    }
}
