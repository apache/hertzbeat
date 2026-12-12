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
import org.apache.hertzbeat.manager.credential.ManagedCredentialService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Administrator-only credential management. Secret values are write-only. */
@RestController
@RequestMapping("/api/managed-credentials")
public class ManagedCredentialController {

    static final String ADMIN_REQUIRED = "CREDENTIAL_ADMIN_REQUIRED";

    private final ManagedCredentialService credentials;

    public ManagedCredentialController(ManagedCredentialService credentials) {
        this.credentials = credentials;
    }

    @GetMapping
    public Message<ManagedCredentialService.Catalog> list() {
        AdminResourceAccess.requireAdmin(ADMIN_REQUIRED);
        return Message.success(credentials.list());
    }

    @GetMapping("/revisions/{reference}")
    public Message<ManagedCredentialService.View> revision(@PathVariable String reference) {
        AdminResourceAccess.requireAdmin(ADMIN_REQUIRED);
        return Message.success(credentials.revision(reference));
    }

    @PostMapping
    public Message<ManagedCredentialService.View> create(@RequestBody ManagedCredentialService.Write write) {
        return Message.success(credentials.save(actor(), null, write));
    }

    @PostMapping("/{id}/revisions")
    public Message<ManagedCredentialService.View> update(@PathVariable String id,
                                                        @RequestBody ManagedCredentialService.Write write) {
        return Message.success(credentials.save(actor(), id, write));
    }

    @PostMapping("/{id}/revoke")
    public Message<Void> revoke(@PathVariable String id, @RequestBody Revoke write) {
        credentials.revoke(actor(), id, write.expectedVersion());
        return Message.success();
    }

    @PostMapping("/revisions/{reference}/targets")
    public Message<ManagedCredentialService.TargetBinding> bindTarget(@PathVariable String reference,
                                                                     @RequestBody Target write) {
        return Message.success(credentials.bindTarget(actor(), reference, write.targetOrigin()));
    }

    @PostMapping("/revisions/{reference}/targets/{binding}/revoke")
    public Message<Void> revokeTarget(@PathVariable String reference, @PathVariable String binding) {
        credentials.revokeTarget(actor(), reference, binding);
        return Message.success();
    }

    private static String actor() {
        AdminResourceAccess.requireAdmin(ADMIN_REQUIRED);
        var principal = SurenessContextHolder.getBindSubject().getPrincipal();
        if (principal == null) {
            throw new ManagedCredentialService.CredentialException(ADMIN_REQUIRED);
        }
        return principal.toString();
    }

    /** Version the administrator intends to revoke. */
    public record Revoke(int expectedVersion) { }

    /** Origin authorized for a single credential revision. */
    public record Target(String targetOrigin) { }
}
