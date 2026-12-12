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

import static org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE;

import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.server.ResponseStatusException;

/** Stable workflow API errors without parser excerpts, node payloads or credential material. */
@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(assignableTypes = {InspectionEditorCheckpointController.class, InspectionWorkflowController.class,
        InspectionWorkflowExecutionController.class, InspectionCatalogController.class, InspectionScheduleController.class,
        InspectionAuthoringController.class, InspectionDeletionController.class, BrowserFlowAuthorizationController.class})
public class InspectionWorkflowControllerAdvice {
    @ExceptionHandler(org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.PolicyException.class)
    public ResponseEntity<Message<Void>> target(RuntimeException error) {
        String code = error.getMessage();
        int status = code.endsWith("NOT_FOUND") ? 404 : code.endsWith("FORBIDDEN") ? 403 : code.endsWith("UNAVAILABLE") ? 503 : 409;
        return ResponseEntity.status(status).body(Message.fail(FAIL_CODE, code));
    }

    @ExceptionHandler({InspectionWorkflowStore.WorkflowException.class, ModelProfileService.ProfileException.class, org.apache.hertzbeat.manager.variable.SharedVariableStore.VariableException.class})
    public ResponseEntity<Message<Void>> domain(RuntimeException error) {
        String code = error.getMessage();
        if ("TRIAL_REQUEST_RETIRED".equals(code) || "EDITOR_CHECKPOINT_CREATE_RETIRED".equals(code)) return ResponseEntity.status(410).body(Message.fail(FAIL_CODE, code));
        if ("TRIAL_RETIREMENT_UNAVAILABLE".equals(code) || "INSPECTION_DELETE_STORAGE_UNAVAILABLE".equals(code)) {
            return ResponseEntity.status(503).body(Message.fail(FAIL_CODE, code));
        }
        int status = code.endsWith("NOT_FOUND") ? 404 : code.endsWith("CONFLICT") || code.endsWith("ACTIVE") ? 409 : 400;
        return ResponseEntity.status(status).body(Message.fail(FAIL_CODE, code));
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> denied(ResponseStatusException error) {
        return ResponseEntity.status(error.getStatusCode()).body(Message.fail(FAIL_CODE, error.getStatusCode().value() == 403 ? "INSPECTION_ADMIN_REQUIRED" : "INSPECTION_RUNTIME_UNAVAILABLE"));
    }

    @ExceptionHandler(java.io.IOException.class)
    public ResponseEntity<Message<Void>> artifact(java.io.IOException failure) {
        boolean expired = "ARTIFACT_EXPIRED".equals(failure.getMessage());
        return ResponseEntity.status(expired ? 410 : 404).body(Message.fail(FAIL_CODE, expired ? "ARTIFACT_EXPIRED" : "ARTIFACT_UNAVAILABLE"));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Message<Void>> malformed() {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, "INVALID_WORKFLOW_REQUEST"));
    }

    @ExceptionHandler(org.apache.hertzbeat.manager.inspection.InspectionAuthoringContract.InvalidProposal.class)
    public ResponseEntity<Message<org.apache.hertzbeat.manager.inspection.InspectionAuthoringContract.Diagnostic>> authoring(
            org.apache.hertzbeat.manager.inspection.InspectionAuthoringContract.InvalidProposal error) {
        Message<org.apache.hertzbeat.manager.inspection.InspectionAuthoringContract.Diagnostic> message = Message.fail(FAIL_CODE, error.getMessage());
        message.setData(error.diagnostic());
        return ResponseEntity.badRequest().body(message);
    }
}
