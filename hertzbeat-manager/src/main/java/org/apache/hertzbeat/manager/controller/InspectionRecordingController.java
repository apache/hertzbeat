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
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import org.apache.hertzbeat.collector.runtime.browser.BrowserPageCommand;
import org.apache.hertzbeat.collector.runtime.browser.BrowserPageReply;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows;
import org.apache.hertzbeat.manager.inspection.InspectionDirectRecording;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingRuntime;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectReader;
import tools.jackson.databind.cfg.CoercionAction;
import tools.jackson.databind.cfg.CoercionInputShape;
import tools.jackson.databind.json.JsonMapper;

/** Owner-scoped recording documents attach to existing executor scopes; creating a document never executes a workflow. */
@RestController
@RequestMapping("/api/inspection-workflows/recordings")
public class InspectionRecordingController {
    private final InspectionRecordingStore store;
    private final InspectionRecordingRuntime runtime;
    private final InspectionDirectRecording direct;

    public InspectionRecordingController(InspectionRecordingStore store, InspectionRecordingRuntime runtime,
                                        InspectionDirectRecording direct) {
        this.store = store;
        this.runtime = runtime;
        this.direct = direct;
    }

    @ModelAttribute
    public void noStore(jakarta.servlet.http.HttpServletResponse response) { response.setHeader("Cache-Control", "no-store"); }

    @PostMapping
    public Message<InspectionRecordingStore.View> create(@RequestBody InspectionRecordingStore.Create input) {
        return Message.success(store.create(owner(), input));
    }

    @GetMapping("/executors")
    public Message<List<InspectionDirectRecording.Executor>> executors() {
        owner();
        return Message.success(direct.executors());
    }

    @PostMapping("/direct")
    public Message<InspectionRecordingStore.View> startDirect(@RequestBody InspectionDirectRecording.Start input) {
        return Message.success(direct.start(owner(), input));
    }

    @PostMapping("/{id}/close")
    public Message<InspectionRecordingStore.View> closeDirect(@PathVariable String id, @RequestBody Revision input) {
        return Message.success(direct.close(owner(), id, input.clientId(), input.expectedRevision()));
    }

    @GetMapping("/{id}")
    public Message<InspectionRecordingStore.View> get(@PathVariable String id) { return Message.success(direct.get(owner(), id)); }

    @PostMapping("/{id}/restart")
    public Message<InspectionRecordingStore.View> restart(@PathVariable String id, @RequestBody InspectionDirectRecording.Restart input) {
        return Message.success(direct.restart(owner(), id, input));
    }

    @GetMapping("/{id}/scopes")
    public Message<List<String>> scopes(@PathVariable String id) { return Message.success(runtime.scopes(owner(), id)); }

    @PostMapping("/{id}/claim")
    public Message<InspectionRecordingStore.View> claim(@PathVariable String id, @RequestBody Revision input) {
        return Message.success(runtime.claim(owner(), id, input.expectedRevision(), input.clientId()));
    }

    @PostMapping("/{id}/edit")
    public Message<InspectionRecordingStore.View> edit(@PathVariable String id, @RequestBody InspectionRecordingStore.Edit input) {
        return Message.success(runtime.edit(owner(), id, input));
    }

    @PostMapping("/{id}/assertion")
    public Message<InspectionRecordingStore.View> assertion(@PathVariable String id, @RequestBody InspectionRecordingStore.Assertion input) {
        return Message.success(runtime.assertion(owner(), id, input));
    }

    @PostMapping("/{id}/ready")
    public Message<InspectionRecordingStore.View> ready(@PathVariable String id, @RequestBody Revision input) {
        return Message.success(runtime.ready(owner(), id, input.expectedRevision(), input.clientId()));
    }

    @PostMapping("/{id}/reopen")
    public Message<InspectionRecordingStore.View> reopen(@PathVariable String id, @RequestBody Revision input) {
        return Message.success(runtime.reopen(owner(), id, input.expectedRevision(), input.clientId()));
    }

    @PostMapping("/{id}/interrupt")
    public Message<InspectionRecordingStore.View> interrupt(@PathVariable String id, @RequestBody Revision input) {
        return Message.success(runtime.interrupt(owner(), id, input.expectedRevision(), input.clientId()));
    }

    @PostMapping("/{id}/commands")
    public Message<InspectionRecordingRuntime.Result> command(@PathVariable String id, @RequestBody Command input) {
        return Message.success(runtime.command(owner(), id, input.clientId(), input.scope(),
                new BrowserWorkspaceCommand(input.id(), input.action(), input.target(), input.frameId(), input.value(), input.originAware(), input.origin(), input.documentId())));
    }

    @PostMapping(value = "/{id}/page", consumes = {MediaType.APPLICATION_JSON_VALUE, "application/*+json"})
    @io.swagger.v3.oas.annotations.parameters.RequestBody(required = true, content = @Content(schema = @Schema(implementation = Page.class)))
    public Message<BrowserPageReply> page(@PathVariable String id, HttpServletRequest request) {
        var owner = owner();
        var input = Page.read(request);
        return Message.success(runtime.page(owner, id, input.clientId(), input.scope(),
                new BrowserPageCommand(input.id(), input.action(), input.frameId(), input.interaction())));
    }

    @PostMapping("/{id}/acknowledge")
    public Message<InspectionRecordingStore.View> acknowledge(@PathVariable String id, @RequestBody Receipt input) {
        return Message.success(runtime.acknowledge(owner(), id, input.returnId(), input.checkpointId()));
    }

    private static InspectionRecordingStore.Owner owner() {
        InspectionWorkflowController.requireAdmin();
        var subject = SurenessContextHolder.getBindSubject();
        var principal = subject == null ? null : subject.getPrincipal();
        return new InspectionRecordingStore.Owner(principal == null ? null : principal.toString(),
                AuthTokenRequestContext.currentAuthenticatedWorkspaceId());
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
    public ResponseEntity<Message<Void>> rejected(ResponseStatusException rejection) {
        if (rejection.getStatusCode() == HttpStatus.CONTENT_TOO_LARGE) return failure(413, "RECORDING_PAGE_REQUEST_TOO_LARGE");
        return failure(403, "INSPECTION_ADMIN_REQUIRED");
    }

    @ExceptionHandler({IllegalArgumentException.class, HttpMessageNotReadableException.class})
    public ResponseEntity<Message<Void>> invalid() { return failure(400, "INVALID_RECORDING_COMMAND"); }

    private static ResponseEntity<Message<Void>> failure(int status, String code) {
        return ResponseEntity.status(status).header("Cache-Control", "no-store")
                .body(Message.fail(org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE, code));
    }

    /** Compare-and-swap fences previous documents; the executor client identity never appears in the API. */
    public record Revision(int expectedRevision, String clientId) { }

    /** A durable editor checkpoint is the receipt; acknowledging it never saves, publishes or executes the Flow. */
    public record Receipt(String returnId, String checkpointId) { }

    /** A transient request against the writer's current page. */
    public record Page(String clientId, String scope, String id, String action, String frameId, BrowserPageCommand.Interaction interaction) {
        private static final ObjectReader READER = JsonMapper.builder()
                .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .withCoercionConfig(String.class, config -> config.setCoercion(CoercionInputShape.Integer, CoercionAction.Fail)
                        .setCoercion(CoercionInputShape.Float, CoercionAction.Fail).setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail))
                .build().readerFor(Page.class);

        private static Page read(HttpServletRequest request) {
            String body = BrowserDomainPolicyHttp.body(request);
            try {
                Page input = READER.readValue(body);
                if (input != null) return input;
            } catch (JacksonException malformed) {
                // Jackson diagnostics may contain raw input. Only a fixed error leaves this boundary.
            }
            throw new IllegalArgumentException("INVALID_WORKSPACE_COMMAND");
        }

        @Override public String toString() { return "RecordingPageRequest[redacted]"; }
    }

    /** Authentication values exist only for the duration of this request. */
    public record Command(String clientId, String scope, String id, String action, String target, String frameId, String value,
                         Boolean originAware, String origin, String documentId) {
        public Command(String clientId, String scope, String id, String action, String target, String frameId, String value) {
            this(clientId, scope, id, action, target, frameId, value, null, null, null);
        }

        @Override public String toString() { return "RecordingCommand[redacted]"; }
    }
}
