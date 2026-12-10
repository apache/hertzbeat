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
import org.apache.hertzbeat.manager.inspection.InspectionScheduleStore;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowScheduler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Administrator-owned, fixed-release interval triggers. Saving a workflow never implicitly enables one. */
@RestController
@RequestMapping("/api/inspection-workflows/{id}/schedule")
public class InspectionScheduleController {
    private final InspectionScheduleStore store;
    private final InspectionWorkflowScheduler scheduler;
    private org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess domainAccess;

    @org.springframework.beans.factory.annotation.Autowired
    public void setDomainAccess(org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess access) { domainAccess = access; }

    public InspectionScheduleController(InspectionScheduleStore store, InspectionWorkflowScheduler scheduler) {
        this.store = store;
        this.scheduler = scheduler;
    }

    @org.springframework.web.bind.annotation.ModelAttribute
    public void noStore(jakarta.servlet.http.HttpServletResponse response) { response.setHeader("Cache-Control", "no-store"); }

    @GetMapping
    public Message<View> get(@PathVariable String id) {
        InspectionWorkflowController.requireAdmin();
        return Message.success(new View(store.get(id), scheduler.enabled(), store.occurrences(id)));
    }

    @PostMapping("/chatgpt-authorization-preview")
    public Message<InspectionScheduleStore.Preview> preview(
            @PathVariable String id, @RequestBody PreviewRequest request) {
        InspectionWorkflowController.requireAdmin();
        return Message.success(store.preview(domainAccess.owner(), id, new InspectionScheduleStore.Write(request.expectedVersion(), request.workflowRef(), true,
                request.intervalMs(), request.inputsJson(), request.timeoutMs())));
    }

    /** Fixed release to inspect, without creating authority or enabling a timer. */
    public record PreviewRequest(String workflowRef, int expectedVersion, long intervalMs, String inputsJson, int timeoutMs) { }

    @PostMapping
    public Message<View> save(@PathVariable String id, @RequestBody InspectionScheduleStore.Write write) {
        InspectionWorkflowController.requireAdmin();
        store.saveOwned(domainAccess.owner(), id, write, System.currentTimeMillis());
        return get(id);
    }

    /** Configuration, effective process switch and recent occurrence receipts. */
    public record View(InspectionScheduleStore.Schedule configuration, boolean dispatchEnabled,
                       List<InspectionScheduleStore.Occurrence> occurrences) { }
}
