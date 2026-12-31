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

package org.apache.hertzbeat.observability.logs.metrics;

import static org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE;

import com.usthe.sureness.util.SurenessContextHolder;
import java.util.Optional;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Workspace-scoped configuration for metrics generated from external logs. */
@RestController
@RequestMapping("/api/logs/generated-metrics")
public class LogMetricController {
    private final LogMetricPolicy policy;
    private final Optional<LogMetricWriter> writer;

    LogMetricController(LogMetricPolicy policy, Optional<LogMetricWriter> writer) {
        this.policy = policy;
        this.writer = writer;
    }

    @GetMapping
    public Message<LogMetricPolicy.State> read() {
        return Message.success(policy.read(workspace(), false));
    }

    @PutMapping
    public Message<LogMetricPolicy.State> save(@RequestBody LogMetricPolicy.Change change) {
        String workspace = workspace();
        var subject = SurenessContextHolder.getBindSubject();
        var scope = subject == null || subject.getPrincipalMap() == null ? null
                : subject.getPrincipalMap().getPrincipal(AuthTokenScopes.CLAIM_TOKEN_SCOPE);
        if (subject == null || !subject.hasRole("admin") || scope != null && !AuthTokenScopes.API_ADMIN.equals(scope)
                && !AuthTokenScopes.UI_SESSION.equals(scope)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Log metric administration required");
        }
        if (writer.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Metric storage unavailable");
        }
        return Message.success(policy.save(workspace, change));
    }

    private static String workspace() {
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (workspace == null || !workspace.equals(AuthTokenRequestContext.currentWorkspaceId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Authenticated workspace required");
        }
        return workspace;
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Message<Void>> invalid() {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, "Invalid log metric definition"));
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> status(ResponseStatusException ex) {
        return ResponseEntity.status(ex.getStatusCode()).body(Message.fail(FAIL_CODE, ex.getReason()));
    }
}
