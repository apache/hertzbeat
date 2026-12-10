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

import com.usthe.sureness.util.SurenessContextHolder;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRecordingFill;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows;
import org.apache.hertzbeat.manager.credential.ManagedCredentialService;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingCredentialFill;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

/** Public operations accept account references and transient display identifiers. */
@RestController
@RequestMapping("/api/inspection-workflows/recordings")
public class InspectionRecordingCredentialController {
    private final InspectionRecordingStore recordings;
    private final InspectionRecordingCredentialFill fills;

    public InspectionRecordingCredentialController(InspectionRecordingStore recordings, InspectionRecordingCredentialFill fills) {
        this.recordings = recordings;
        this.fills = fills;
    }

    @ModelAttribute
    public void noStore(jakarta.servlet.http.HttpServletResponse response) { response.setHeader("Cache-Control", "no-store"); }

    @PostMapping("/{id}/credential")
    public Message<InspectionRecordingStore.View> save(@PathVariable String id, @RequestBody InspectionRecordingStore.Credential input) {
        return Message.success(recordings.attachCredential(owner(), id, input));
    }

    @PostMapping("/{id}/credential/fill")
    public Message<Map<String, Boolean>> fill(@PathVariable String id, @RequestBody JsonNode input) {
        var owner = owner();
        if (input == null || !input.isObject()
                || !Set.of("clientId", "expectedRevision", "requestId", "frameId", "leaseId").equals(Set.copyOf(input.propertyNames()))
                || !input.path("expectedRevision").isIntegralNumber() || !input.path("expectedRevision").canConvertToInt()
                || input.path("expectedRevision").intValue() < 1 || !input.path("clientId").isString()
                || !input.path("requestId").isString() || !input.path("frameId").isString() || !input.path("leaseId").isString()) {
            throw new IllegalArgumentException("INVALID_RECORDING_FILL");
        }
        fills.fill(owner, id, input.get("clientId").stringValue(), input.get("expectedRevision").intValue(),
                new BrowserRecordingFill(input.get("requestId").stringValue(), input.get("frameId").stringValue(),
                        input.get("leaseId").stringValue()));
        return Message.success(Map.of("filled", true));
    }

    private static InspectionRecordingStore.Owner owner() {
        InspectionWorkflowController.requireAdmin();
        var subject = SurenessContextHolder.getBindSubject();
        var principal = subject == null ? null : subject.getPrincipal();
        return new InspectionRecordingStore.Owner(principal == null ? null : principal.toString(),
                AuthTokenRequestContext.currentAuthenticatedWorkspaceId());
    }

    @ExceptionHandler(InspectionBrowserFlows.WorkspaceException.class)
    public ResponseEntity<Message<Void>> unavailable(InspectionBrowserFlows.WorkspaceException failure) {
        return failure(failure.status(), failure.getMessage());
    }

    @ExceptionHandler(InspectionWorkflowStore.WorkflowException.class)
    public ResponseEntity<Message<Void>> conflict(InspectionWorkflowStore.WorkflowException failure) {
        return failure(failure.getMessage().contains("NOT_FOUND") ? 404 : 409, failure.getMessage());
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> denied() { return failure(403, "INSPECTION_ADMIN_REQUIRED"); }

    @ExceptionHandler(ManagedCredentialService.CredentialException.class)
    public ResponseEntity<Message<Void>> credential(ManagedCredentialService.CredentialException rejected) {
        return failure(409, rejected.getMessage());
    }

    @ExceptionHandler(BrowserDomainPolicy.PolicyException.class)
    public ResponseEntity<Message<Void>> domain() { return failure(409, "RECORDING_FILL_UNAVAILABLE"); }

    @ExceptionHandler({IllegalArgumentException.class, HttpMessageNotReadableException.class})
    public ResponseEntity<Message<Void>> invalid() { return failure(400, "INVALID_RECORDING_CREDENTIAL"); }

    private static ResponseEntity<Message<Void>> failure(int status, String code) {
        return ResponseEntity.status(status).header("Cache-Control", "no-store")
                .body(Message.fail(org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE, code));
    }
}
