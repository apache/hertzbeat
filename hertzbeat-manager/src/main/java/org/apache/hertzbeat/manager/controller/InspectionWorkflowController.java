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

import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.Collection;
import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Independent workflow catalog. Publishing never starts a browser, model call, timer or delivery. */
@RestController
@RequestMapping("/api/inspection-workflows")
public class InspectionWorkflowController {
    private final InspectionWorkflowStore store;
    private org.apache.hertzbeat.manager.inspection.domain.BrowserFlowAuthorization authorization;
    private org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess domainAccess;

    @org.springframework.beans.factory.annotation.Autowired
    public void setAuthorization(org.apache.hertzbeat.manager.inspection.domain.BrowserFlowAuthorization authorization,
            org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess domainAccess) {
        this.authorization = authorization;
        this.domainAccess = domainAccess;
    }

    public InspectionWorkflowController(InspectionWorkflowStore store) { this.store = store; }

    @GetMapping
    public Message<List<InspectionWorkflowStore.Draft>> list() {
        requireAdmin();
        return Message.success(store.list());
    }

    @GetMapping("/{id}")
    public Message<InspectionWorkflowStore.Draft> draft(@PathVariable String id) {
        requireAdmin();
        return Message.success(store.draft(id));
    }

    @PostMapping
    public Message<InspectionWorkflowStore.Draft> create(@RequestBody DraftWrite write) {
        requireAdmin();
        return Message.success(store.saveDraft(null, write.name(), write.expectedVersion(), InspectionWorkflowStore.object(write.definitionJson())));
    }

    @PostMapping("/{id}/draft")
    public Message<InspectionWorkflowStore.Draft> save(@PathVariable String id, @RequestBody DraftWrite write) {
        requireAdmin();
        return Message.success(store.saveDraft(id, write.name(), write.expectedVersion(), InspectionWorkflowStore.object(write.definitionJson())));
    }

    @PostMapping("/{id}/versions")
    public Message<InspectionWorkflowStore.Published> publish(@PathVariable String id, @RequestBody PublishWrite write) {
        requireAdmin();
        return Message.success(store.exclusive(() -> {
            var draft = store.draft(id);
            if (draft.draftVersion() != write.expectedDraftVersion()) throw new InspectionWorkflowStore.WorkflowException("WORKFLOW_VERSION_CONFLICT");
            if (authorization != null) authorization.requireAuthorized(domainAccess.owner(), id,
                    InspectionWorkflowStore.object(draft.definitionJson()), new com.google.gson.JsonObject());
            return store.publish(id, write.expectedDraftVersion());
        }));
    }

    @GetMapping("/versions/{reference}")
    public Message<InspectionWorkflowStore.Published> version(@PathVariable String reference) {
        requireAdmin();
        return Message.success(store.version(reference));
    }

    @GetMapping("/{id}/runs")
    public Message<List<InspectionWorkflowStore.Run>> runs(@PathVariable String id) {
        requireAdmin();
        return Message.success(store.runs(id));
    }

    @GetMapping("/runs/{id}")
    public Message<InspectionWorkflowStore.Run> run(@PathVariable String id) {
        requireAdmin();
        return Message.success(store.run(id));
    }

    @GetMapping("/runs/{id}/events")
    public Message<List<InspectionWorkflowStore.Event>> events(@PathVariable String id) {
        requireAdmin();
        return Message.success(store.events(id));
    }

    static void requireAdmin() {
        SubjectSum subject = SurenessContextHolder.getBindSubject();
        if (subject == null || !(subject.getRoles() instanceof Collection<?> roles)
                || roles.stream().map(String::valueOf).noneMatch(role -> "admin".equalsIgnoreCase(role))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "INSPECTION_ADMIN_REQUIRED");
        }
    }

    /** Draft data contains typed configuration and credential references, never resolved secrets. */
    public record DraftWrite(String name, int expectedVersion, String definitionJson) { }

    /** Publishes exactly the editor revision reviewed by the operator. */
    public record PublishWrite(int expectedDraftVersion) { }
}
