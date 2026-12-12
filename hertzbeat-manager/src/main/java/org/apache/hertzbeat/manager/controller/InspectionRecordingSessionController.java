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
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingSessions;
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

/** Saves a target session only on an explicit request from the current recording document. */
@RestController
@RequestMapping("/api/inspection-workflows/recordings")
public class InspectionRecordingSessionController {
    private final InspectionRecordingSessions sessions;

    public InspectionRecordingSessionController(InspectionRecordingSessions sessions) { this.sessions = sessions; }

    @ModelAttribute
    public void noStore(jakarta.servlet.http.HttpServletResponse response) { response.setHeader("Cache-Control", "no-store"); }

    @PostMapping("/{id}/session")
    public Message<InspectionRecordingStore.View> save(@PathVariable String id, @RequestBody InspectionRecordingSessions.Save input) {
        InspectionWorkflowController.requireAdmin();
        var subject = SurenessContextHolder.getBindSubject();
        var principal = subject == null ? null : subject.getPrincipal();
        var owner = new InspectionRecordingStore.Owner(principal == null ? null : principal.toString(),
                AuthTokenRequestContext.currentAuthenticatedWorkspaceId());
        return Message.success(sessions.save(owner, id, input));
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

    @ExceptionHandler({IllegalArgumentException.class, HttpMessageNotReadableException.class})
    public ResponseEntity<Message<Void>> invalid() { return failure(400, "INVALID_RECORDING_SESSION"); }

    private static ResponseEntity<Message<Void>> failure(int status, String code) {
        return ResponseEntity.status(status).header("Cache-Control", "no-store")
                .body(Message.fail(org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE, code));
    }
}
