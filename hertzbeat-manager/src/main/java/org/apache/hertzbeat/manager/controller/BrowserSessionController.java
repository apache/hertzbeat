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

import com.google.gson.Gson;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.credential.BrowserSessionOperators;
import org.apache.hertzbeat.manager.credential.BrowserSessionStore;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Admin-only session metadata and operator control. No API exports stored authentication state. */
@RestController
@RequestMapping("/api/browser-sessions")
public class BrowserSessionController {
    private final BrowserSessionStore sessions;
    private final BrowserSessionOperators operators;
    private final org.apache.hertzbeat.manager.credential.ManagedCredentialService credentials;
    private org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess domainAccess;

    @org.springframework.beans.factory.annotation.Autowired
    public void setDomainAccess(org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess access) { domainAccess = access; }

    public BrowserSessionController(BrowserSessionStore sessions, BrowserSessionOperators operators,
                                    org.apache.hertzbeat.manager.credential.ManagedCredentialService credentials) {
        this.sessions = sessions;
        this.operators = operators;
        this.credentials = credentials;
    }

    @GetMapping
    public Message<Catalog> list() {
        actor();
        return Message.success(new Catalog(sessions.encryptionReady(), sessions.list()));
    }

    @PostMapping
    public Message<BrowserSessionStore.View> create(@RequestBody BrowserSessionStore.Write write) {
        String principal = actor();
        if (write != null && write.credentialRef() != null && !write.credentialRef().isBlank()) {
            credentials.authorize(write.credentialRef(), write.credentialBindingRef(), write.loginUrl());
        }
        return Message.success(sessions.create(principal, write));
    }

    @PostMapping("/{id}/open")
    public Message<BrowserSessionOperators.Opened> open(@PathVariable String id, @RequestBody(required = false) OperatorTab tab) {
        return Message.success(operators.open(domainAccess.owner(), id, tab == null ? null : tab.clientId()));
    }

    @PostMapping("/{id}/revoke")
    public Message<Void> revoke(@PathVariable String id) {
        operators.revoke(actor(), id);
        return Message.success();
    }

    @PostMapping("/operators/{id}/command")
    public ResponseEntity<Message<Map>> command(@PathVariable String id, @RequestBody BrowserSessionOperators.Input input) {
        var result = operators.command(domainAccess.owner(), id, input);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(Message.success(new Gson().fromJson(result, Map.class)));
    }

    @PostMapping("/operators/{id}/finish")
    public Message<BrowserSessionStore.View> finish(@PathVariable String id) {
        return Message.success(operators.finish(domainAccess.owner(), id).publicMetadata());
    }

    @PostMapping("/operators/{id}/cancel")
    public Message<Void> cancel(@PathVariable String id) {
        operators.cancel(domainAccess.owner(), id);
        return Message.success();
    }

    private String actor() {
        ModelProfileController.requireAdmin();
        var principal = SurenessContextHolder.getBindSubject().getPrincipal();
        if (principal == null) throw new IllegalArgumentException("SESSION_OWNER_REQUIRED");
        return principal.toString();
    }

    /** Secret-free metadata. */
    public record Catalog(boolean encryptionReady, List<BrowserSessionStore.View> sessions) { }

    /** Transient tab binding for the remote login attempt. */
    public record OperatorTab(String clientId) { }
}
