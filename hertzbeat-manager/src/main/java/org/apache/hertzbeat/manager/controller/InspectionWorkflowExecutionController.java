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

import java.io.IOException;
import java.nio.file.Files;
import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.inspection.InspectionActionStore;
import org.apache.hertzbeat.manager.inspection.InspectionGraphExecutionService;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Explicit manual execution, cancellation and run-owned evidence. No periodic trigger is registered. */
@RestController
@RequestMapping("/api/inspection-workflows")
public class InspectionWorkflowExecutionController {
    private final InspectionWorkflowStore store;
    private final InspectionActionStore actions;
    private final org.apache.hertzbeat.manager.inspection.InspectionReportService reports;
    private final ObjectProvider<InspectionGraphExecutionService> executor;
    private org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess domainAccess;

    @org.springframework.beans.factory.annotation.Autowired
    public void setDomainAccess(org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess access) { domainAccess = access; }

    public InspectionWorkflowExecutionController(InspectionWorkflowStore store, InspectionActionStore actions,
                                                  ObjectProvider<InspectionGraphExecutionService> executor,
                                                  org.apache.hertzbeat.manager.inspection.InspectionReportService reports) {
        this.store = store;
        this.actions = actions;
        this.executor = executor;
        this.reports = reports;
    }

    @PostMapping("/versions/{reference}/runs")
    public Message<InspectionWorkflowStore.Run> execute(@PathVariable String reference, @RequestBody Execute request) {
        InspectionWorkflowController.requireAdmin();
        return Message.success(executor().submit(domainAccess.owner(), reference, InspectionWorkflowStore.object(request.inputsJson()), request.timeoutMs(), "INTERACTIVE"));
    }

    @PostMapping("/runs/{id}/cancel")
    public Message<InspectionWorkflowStore.Run> cancel(@PathVariable String id) {
        InspectionWorkflowController.requireAdmin();
        executor().cancel(id);
        return Message.success(store.run(id));
    }

    @PostMapping("/draft-runs")
    public Message<InspectionWorkflowStore.Run> trial(@RequestBody DraftTrial request) {
        InspectionWorkflowController.requireAdmin();
        return Message.success(executor().submitDraft(domainAccess.owner(), request.clientRequestId(), request.workflowId(), request.name(), request.expectedDraftVersion(),
                InspectionWorkflowStore.object(request.definitionJson()), InspectionWorkflowStore.object(request.inputsJson()), request.timeoutMs(), request.startReviewId()));
    }

    /** Current editor content, independent of publication and schedule writes. */
    public record DraftTrial(String clientRequestId, String workflowId, String name, int expectedDraftVersion, String definitionJson,
                             String inputsJson, int timeoutMs, String startReviewId) {
        public DraftTrial(String clientRequestId, String workflowId, String name, int expectedDraftVersion, String definitionJson,
                String inputsJson, int timeoutMs) {
            this(clientRequestId, workflowId, name, expectedDraftVersion, definitionJson, inputsJson, timeoutMs, null);
        }
    }

    @GetMapping("/runs/{id}/actions")
    public Message<List<InspectionActionStore.Receipt>> actions(@PathVariable String id) {
        InspectionWorkflowController.requireAdmin();
        store.run(id);
        return Message.success(actions.list(id));
    }

    @GetMapping("/runs/{id}/trajectory")
    public ResponseEntity<String> trajectory(@PathVariable String id) {
        InspectionWorkflowController.requireAdmin();
        return ResponseEntity.ok().header("Content-Type", "application/json")
                .header("Cache-Control", "no-store").body(reports.trajectory(id).toString());
    }

    @GetMapping("/runs/{id}/report-data")
    public ResponseEntity<String> reportData(@PathVariable String id) {
        InspectionWorkflowController.requireAdmin();
        return ResponseEntity.ok().header("Content-Type", "application/json")
                .header("Cache-Control", "no-store").body(reports.snapshot(id, null).toString());
    }

    @GetMapping("/runs/{id}/report")
    public ResponseEntity<byte[]> report(@PathVariable String id,
            @RequestParam(value = "locale", defaultValue = "en-US") String locale) {
        InspectionWorkflowController.requireAdmin();
        return ResponseEntity.ok().header("Content-Type", "text/html; charset=utf-8")
                .header("X-Content-Type-Options", "nosniff")
                .header("Cache-Control", "no-store")
                .header("Content-Security-Policy", "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'")
                .body(reports.readable(id, java.util.Locale.forLanguageTag(locale)));
    }

    @GetMapping("/runs/{id}/artifact")
    public ResponseEntity<byte[]> artifact(@PathVariable String id, @RequestParam("file") String artifact) throws IOException {
        InspectionWorkflowController.requireAdmin();
        store.run(id);
        var path = actions.read(id, artifact);
        String type = artifact.endsWith(".png") ? "image/png" : artifact.endsWith(".json") ? "application/json"
                : artifact.endsWith(".html") ? "text/html; charset=utf-8" : "message/rfc822";
        return ResponseEntity.ok().header("Content-Type", type).header("X-Content-Type-Options", "nosniff")
                .header("Content-Security-Policy", "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'")
                .header("Cache-Control", "no-store").header("Content-Disposition", "attachment; filename=\"" + artifact + "\"")
                .body(Files.readAllBytes(path));
    }

    private InspectionGraphExecutionService executor() {
        var service = executor.getIfAvailable();
        if (service == null) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "GRAPH_RUNTIME_NOT_CONFIGURED");
        return service;
    }

    /** Explicit execution of a published version. */
    public record Execute(String inputsJson, int timeoutMs) { }
}
