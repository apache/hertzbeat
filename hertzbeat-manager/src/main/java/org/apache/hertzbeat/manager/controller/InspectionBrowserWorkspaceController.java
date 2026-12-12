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
import java.util.List;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Attaches only to an existing executor scope on the in-process Collector; never creates a login browser. */
@RestController
@RequestMapping("/api/inspection-workflows/runs/{runId}/browser-workspaces")
public class InspectionBrowserWorkspaceController {
    private final InspectionBrowserFlows flows;

    public InspectionBrowserWorkspaceController(InspectionBrowserFlows flows) { this.flows = flows; }

    @GetMapping
    public ResponseEntity<Message<List<String>>> list(@PathVariable String runId) {
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(Message.success(flows.workspaces(runId, owner())));
    }

    @PostMapping("/{scope}/commands")
    public ResponseEntity<Message<BrowserWorkspaceReply>> command(@PathVariable String runId, @PathVariable String scope,
                                                                @RequestBody Input input) {
        Owner owner = owner();
        var command = new BrowserWorkspaceCommand(input.id(), input.action(), input.target(), input.frameId(), input.value(), input.originAware(), input.origin(), input.documentId());
        var reply = flows.runWorkspace(runId, scope, owner, input.clientId(), command);
        Message<BrowserWorkspaceReply> message = reply.error() == null ? Message.success(reply)
                : Message.fail(org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE, reply.error());
        if (reply.error() != null) message.setData(reply);
        return ResponseEntity.status(reply.error() == null ? 200 : 409).header("Cache-Control", "no-store")
                .body(message);
    }

    private static Owner owner() {
        return new Owner(actor(), AuthTokenRequestContext.currentAuthenticatedWorkspaceId());
    }

    static String actor() {
        InspectionWorkflowController.requireAdmin();
        var principal = SurenessContextHolder.getBindSubject().getPrincipal();
        if (principal == null || principal.toString().isBlank()) throw new InspectionBrowserFlows.WorkspaceException(403, "WORKSPACE_OWNER_REQUIRED");
        return principal.toString();
    }

    @ExceptionHandler(InspectionBrowserFlows.WorkspaceException.class)
    public ResponseEntity<Message<Void>> workspaceError(InspectionBrowserFlows.WorkspaceException error) {
        return error(error.status(), error.getMessage());
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> denied(ResponseStatusException error) { return error(403, "INSPECTION_ADMIN_REQUIRED"); }

    @ExceptionHandler({IllegalArgumentException.class, HttpMessageNotReadableException.class})
    public ResponseEntity<Message<Void>> invalid() { return error(400, "INVALID_WORKSPACE_COMMAND"); }

    private static ResponseEntity<Message<Void>> error(int status, String code) {
        return ResponseEntity.status(status).header("Cache-Control", "no-store")
                .body(Message.fail(org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE, code));
    }

    /** Client ID distinguishes browser tabs; the authenticated principal is always server-derived. */
    public record Input(String clientId, String id, String action, String target, String frameId, String value,
                         Boolean originAware, String origin, String documentId) {
        public Input(String clientId, String id, String action, String target, String frameId, String value) {
            this(clientId, id, action, target, frameId, value, null, null, null);
        }

        @Override public String toString() { return "BrowserWorkspaceInput[redacted]"; }
    }
}
