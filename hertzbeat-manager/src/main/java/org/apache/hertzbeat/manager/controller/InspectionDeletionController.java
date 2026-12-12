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

import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.inspection.InspectionDeletionJournal;
import org.apache.hertzbeat.manager.inspection.InspectionDeletionService;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Administrator-only inspection lifecycle endpoints. */
@RestController
@RequestMapping("/api/inspection-workflows")
public class InspectionDeletionController {
    private final InspectionDeletionService deletion;

    public InspectionDeletionController(InspectionDeletionService deletion) { this.deletion = deletion; }

    @GetMapping("/{id}/deletion-preview")
    public Message<InspectionDeletionService.Preview> preview(@PathVariable String id) {
        InspectionWorkflowController.requireAdmin();
        return Message.success(deletion.preview(id));
    }

    @PostMapping("/{id}/delete")
    public Message<InspectionDeletionJournal.Job> delete(@PathVariable String id, @RequestBody DeleteWorkflow request) {
        InspectionWorkflowController.requireAdmin();
        if (request == null || request.token() == null) throw new InspectionWorkflowStore.WorkflowException("INVALID_DELETE_REQUEST");
        return Message.success(deletion.deleteWorkflow(request.requestId(), id, request.token(), request.stopSchedule()));
    }

    @GetMapping("/{id}/versions")
    public Message<List<InspectionDeletionService.Version>> versions(@PathVariable String id) {
        InspectionWorkflowController.requireAdmin();
        return Message.success(deletion.versions(id));
    }

    @GetMapping("/{id}/history")
    public Message<InspectionDeletionService.History> history(@PathVariable String id,
            @org.springframework.web.bind.annotation.RequestParam(defaultValue = "1") int page) {
        InspectionWorkflowController.requireAdmin();
        return Message.success(deletion.history(id, page));
    }

    @PostMapping("/versions/{reference}/retire")
    public Message<Void> retire(@PathVariable String reference) {
        InspectionWorkflowController.requireAdmin();
        deletion.retireVersion(reference);
        return Message.success();
    }

    @PostMapping("/runs/delete")
    public Message<InspectionDeletionJournal.Job> runs(@RequestBody DeleteRuns request) {
        InspectionWorkflowController.requireAdmin();
        if (request == null) throw new InspectionWorkflowStore.WorkflowException("INVALID_DELETE_REQUEST");
        return Message.success(deletion.deleteRuns(request.requestId(), request.runIds()));
    }

    @GetMapping("/deletions")
    public Message<List<InspectionDeletionJournal.Job>> pending() {
        InspectionWorkflowController.requireAdmin();
        return Message.success(deletion.pending());
    }

    @PostMapping("/deletions/{id}/retry")
    public Message<InspectionDeletionJournal.Job> retry(@PathVariable String id) {
        InspectionWorkflowController.requireAdmin();
        return Message.success(deletion.retry(id));
    }

    /** Confirmed workflow deletion request. */
    public record DeleteWorkflow(String requestId, String token, boolean stopSchedule) { }

    /** Bounded execution-history deletion request. */
    public record DeleteRuns(String requestId, List<String> runIds) { }
}
