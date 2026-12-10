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

import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess;
import org.apache.hertzbeat.manager.inspection.domain.BrowserFlowAuthorization;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Separate explicit review and commit actions preserve an ordinary saved draft when future access is declined. */
@RestController
@RequestMapping("/api/inspection-workflows")
public class BrowserFlowAuthorizationController {
    private final BrowserFlowAuthorization authorization;
    private final BrowserDomainHttpAccess access;
    private org.apache.hertzbeat.manager.inspection.domain.BrowserDomainApprovals approvals;

    @org.springframework.beans.factory.annotation.Autowired
    public void setApprovals(org.apache.hertzbeat.manager.inspection.domain.BrowserDomainApprovals approvals) { this.approvals = approvals; }

    public BrowserFlowAuthorizationController(BrowserFlowAuthorization authorization, BrowserDomainHttpAccess access) {
        this.authorization = authorization;
        this.access = access;
    }

    @org.springframework.web.bind.annotation.ModelAttribute
    public void noStore(jakarta.servlet.http.HttpServletResponse response) { response.setHeader("Cache-Control", "no-store"); }

    @PostMapping("/{id}/authorization-review")
    public Message<BrowserFlowAuthorization.Review> review(@PathVariable String id, @RequestBody ReviewInput input) {
        return Message.success(authorization.review(access.owner(), id, input.expectedDraftVersion(), input.sourceRecordingId()));
    }

    @PostMapping("/{id}/authorizations")
    public Message<BrowserFlowAuthorization.Authorized> authorize(@PathVariable String id, @RequestBody AuthorizeInput input) {
        var owner = access.owner();
        var result = authorization.authorize(owner, id, input.clientRequestId(), input.reviewId(), input.expectedPolicyRevision(), input.decisions());
        approvals.synchronizeTargets(owner, id);
        return Message.success(result);
    }

    @DeleteMapping("/{id}/authorizations/{ruleId}")
    public Message<BrowserFlowAuthorization.Authorized> revoke(@PathVariable String id, @PathVariable String ruleId, @RequestBody RevokeInput input) {
        var owner = access.owner();
        var result = authorization.revoke(owner, id, ruleId, input.expectedPolicyRevision());
        approvals.synchronizeTargets(owner, id);
        return Message.success(result);
    }

    @PostMapping("/start-review")
    public Message<BrowserFlowAuthorization.StartReview> start(@RequestBody StartInput input) {
        return Message.success(authorization.startReview(access.owner(), input.workflowId(), input.expectedDraftVersion(),
                InspectionWorkflowStore.object(input.definitionJson()), InspectionWorkflowStore.object(input.inputsJson())));
    }

    /** An optional source handle transfers only owner-checked observed dependency metadata. */
    public record ReviewInput(int expectedDraftVersion, String sourceRecordingId) { }

    /** Immutable server receipt plus explicit future choices; no client authority fields. */
    public record AuthorizeInput(String clientRequestId, String reviewId, String expectedPolicyRevision, List<BrowserFlowAuthorization.Selection> decisions) { }

    /** Optimistic revocation fence. */
    public record RevokeInput(String expectedPolicyRevision) { }

    /** Root summary uses exactly the executable definition and public input substitutions. */
    public record StartInput(String workflowId, int expectedDraftVersion, String definitionJson, String inputsJson) { }
}
