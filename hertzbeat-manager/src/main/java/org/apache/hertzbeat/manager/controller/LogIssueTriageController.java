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

import com.usthe.sureness.util.SurenessContextHolder;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.manager.service.logs.LogIssueLifecycle;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** The actor, workspace and source are taken from the authenticated request. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/logs/error-issues/{id}/lifecycle")
public class LogIssueTriageController {
    private final LogIssueLifecycle store;

    /** Write capability accompanies the same authenticated read. */
    public record View(boolean editable, LogIssueLifecycle.Timeline timeline) { }

    @GetMapping
    public Message<View> get(@PathVariable UUID id, @RequestParam(defaultValue = "0") int page) {
        return Message.success(new View(actor() != null, store.timeline(workspace(), source(), id, page)));
    }

    @PutMapping
    public Message<View> put(@PathVariable UUID id, @RequestBody LogIssueLifecycle.Edit edit) {
        String writer = actor();
        if (writer == null) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "issue_write_required");
        String workspace = workspace();
        String source = source();
        store.edit(workspace, source, id, edit, writer);
        return Message.success(new View(true, store.timeline(workspace, source, id, 0)));
    }

    private static String actor() {
        var subject = SurenessContextHolder.getBindSubject();
        if (subject == null || !subject.hasRole("admin") || subject.getPrincipal() == null) return null;
        Object scope = subject.getPrincipalMap() == null ? null : subject.getPrincipalMap().getPrincipal(AuthTokenScopes.CLAIM_TOKEN_SCOPE);
        return scope == null || AuthTokenScopes.UI_SESSION.equals(scope) || AuthTokenScopes.API_ADMIN.equals(scope)
                ? String.valueOf(subject.getPrincipal()) : null;
    }

    private static String workspace() {
        String trusted = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (trusted == null || !trusted.equals(AuthTokenRequestContext.currentWorkspaceId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "issue_workspace_required");
        }
        return trusted;
    }

    private static String source() { return TelemetrySourceContext.isSelf() ? "self" : "external"; }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> status(ResponseStatusException ex) {
        return ResponseEntity.status(ex.getStatusCode()).body(Message.fail(FAIL_CODE, ex.getReason()));
    }
}
