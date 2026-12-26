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

package org.apache.hertzbeat.observability.logs.archive;

import static org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE;

import com.usthe.sureness.util.SurenessContextHolder;
import java.util.Optional;
import java.util.UUID;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** The operator can choose inclusion rules inside the deployment-owned destination. */
@RestController
@RequestMapping("/api/logs/archives")
public class LogArchiveController {
    private final LogArchiveStore store;
    private final Optional<LogArchiveDestination> destination;
    private final LogArchiveSearch search;
    private final LogArchiveHistory history;

    LogArchiveController(LogArchiveStore store, Optional<LogArchiveDestination> destination, LogArchiveSearch search, LogArchiveHistory history) {
        this.store = store;
        this.destination = destination;
        this.search = search;
        this.history = history;
    }

    /** Identifies the destination and active policy visible to the authenticated workspace. */
    public record View(String workspace, String destination, LogArchiveStore.State policy) { }

    @GetMapping
    public Message<View> read() {
        String workspace = workspace();
        return view(workspace, store.read(workspace));
    }

    @PutMapping
    public Message<View> replace(@RequestBody LogArchiveStore.Rules change) {
        String workspace = writableWorkspace();
        if (destination.isEmpty() && change != null && change.rules() != null && !change.rules().isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "archive_destination_unconfigured");
        }
        try {
            return view(workspace, store.replace(workspace, change));
        } catch (IllegalArgumentException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid_archive_rules", invalid);
        }
    }

    private Message<View> view(String workspace, LogArchiveStore.State state) {
        return Message.success(new View(workspace, destination.map(LogArchiveDestination::location).orElse(null), state));
    }

    @GetMapping("/estimate")
    public Message<LogArchiveSearch.Estimate> estimate(@RequestParam String archive, @RequestParam String query,
                                                       @RequestParam long start, @RequestParam long end) {
        return Message.success(search.estimate(workspace(), new LogArchiveSearch.Query(archive, query, start, end)));
    }

    @PutMapping("/searches/{id}")
    public Message<LogArchiveHistory.View> search(@PathVariable UUID id, @RequestBody LogArchiveSearch.Query query) {
        return Message.success(history.create(writableWorkspace(), id, query));
    }

    @GetMapping("/searches")
    public Message<LogArchiveHistory.Page> list(@RequestParam(defaultValue = "0") int page) {
        return Message.success(history.list(workspace(), page));
    }

    @GetMapping("/searches/{id}")
    public Message<LogArchiveHistory.View> searchResult(@PathVariable UUID id) {
        return Message.success(history.read(workspace(), id));
    }

    @PutMapping("/searches/{id}/retention")
    public Message<LogArchiveHistory.View> retain(@PathVariable UUID id, @RequestBody LogArchiveHistory.Retention change) {
        return Message.success(history.retain(writableWorkspace(), id, change));
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> status(ResponseStatusException ex) {
        return ResponseEntity.status(ex.getStatusCode()).body(Message.fail(FAIL_CODE, ex.getReason()));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Message<Void>> invalid() {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, "invalid_archive_rules"));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Message<Void>> invalidSearch() {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, "invalid_archive_search"));
    }

    private static String writableWorkspace() {
        String workspace = workspace();
        var subject = SurenessContextHolder.getBindSubject();
        var scope = subject == null || subject.getPrincipalMap() == null ? null
                : subject.getPrincipalMap().getPrincipal(AuthTokenScopes.CLAIM_TOKEN_SCOPE);
        if (subject == null || !subject.hasRole("admin") || (scope != null && !AuthTokenScopes.API_ADMIN.equals(scope)
                && !AuthTokenScopes.UI_SESSION.equals(scope))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "archive_admin_required");
        }
        return workspace;
    }

    private static String workspace() {
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (workspace == null || !workspace.equals(AuthTokenRequestContext.currentWorkspaceId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "archive_workspace_required");
        }
        return workspace;
    }
}
