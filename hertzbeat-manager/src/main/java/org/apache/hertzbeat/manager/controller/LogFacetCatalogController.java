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
import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.manager.service.logs.LogFacetCatalogStore;
import org.apache.hertzbeat.observability.logs.catalog.LogFacetDefinition;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** The shared facet dictionary is scoped to the authenticated log workspace, separately from personal display settings. */
@RestController
@RequestMapping("/api/logs/facets/catalog")
public class LogFacetCatalogController {
    private final LogFacetCatalogStore store;

    public LogFacetCatalogController(LogFacetCatalogStore store) {
        this.store = store;
    }

    /** Reports edit capability for the same credential that read the dictionary. */
    public record View(String workspaceId, boolean editable, long revision, List<LogFacetDefinition> definitions) { }

    @GetMapping
    public Message<View> read() {
        String workspace = workspace();
        return view(workspace, store.read(workspace));
    }

    @PutMapping
    public Message<View> update(@RequestBody LogFacetCatalogStore.Catalog change) {
        String workspace = workspace();
        if (!editable()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "log_facet_admin_required");
        }
        return view(workspace, store.save(workspace, change));
    }

    private static Message<View> view(String workspace, LogFacetCatalogStore.Catalog catalog) {
        return Message.success(new View(workspace, editable(), catalog.revision(), catalog.definitions()));
    }

    private static boolean editable() {
        var subject = SurenessContextHolder.getBindSubject();
        if (subject == null || !subject.hasRole("admin")) {
            return false;
        }
        Object scope = subject.getPrincipalMap() == null ? null : subject.getPrincipalMap().getPrincipal(AuthTokenScopes.CLAIM_TOKEN_SCOPE);
        return scope == null || AuthTokenScopes.UI_SESSION.equals(scope) || AuthTokenScopes.API_ADMIN.equals(scope);
    }

    private static String workspace() {
        String trusted = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (trusted == null || !trusted.equals(AuthTokenRequestContext.currentWorkspaceId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "log_facet_workspace_required");
        }
        return trusted;
    }

    @ExceptionHandler({IllegalArgumentException.class, HttpMessageNotReadableException.class})
    public ResponseEntity<Message<Void>> invalid() {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, "invalid_log_facet_definition"));
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> status(ResponseStatusException ex) {
        return ResponseEntity.status(ex.getStatusCode()).body(Message.fail(FAIL_CODE, ex.getReason()));
    }
}
