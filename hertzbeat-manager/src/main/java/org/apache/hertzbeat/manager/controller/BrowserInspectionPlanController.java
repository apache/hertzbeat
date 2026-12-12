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
import org.apache.hertzbeat.manager.inspection.BrowserInspectionPlan;
import org.apache.hertzbeat.manager.inspection.BrowserInspectionPlanService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Authenticated CRUD API for versioned inspection plans independent from Monitor storage. */
@RestController
@RequestMapping("/api/browser-inspections/plans")
public class BrowserInspectionPlanController {

    private final BrowserInspectionPlanService plans;

    public BrowserInspectionPlanController(BrowserInspectionPlanService plans) {
        this.plans = plans;
    }

    @GetMapping
    public Message<List<PlanView>> list() {
        return Message.success(plans.list().stream().map(PlanView::from).toList());
    }

    @GetMapping("/{planId}")
    public Message<PlanView> get(@PathVariable long planId) {
        return Message.success(PlanView.from(plans.require(planId)));
    }

    @PostMapping
    public Message<PlanView> create(@RequestBody BrowserInspectionPlanService.PlanWrite body) {
        return Message.success(PlanView.from(plans.save(null, body)));
    }

    @PutMapping("/{planId}")
    public Message<PlanView> update(@PathVariable long planId,
                                    @RequestBody BrowserInspectionPlanService.PlanWrite body) {
        return Message.success(PlanView.from(plans.save(planId, body)));
    }

    /** Public plan fields; secret values are rejected by the write contract and never included. */
    public record PlanView(long id, String name, String targetUrl, int schemaVersion, int planVersion, int timeoutMs,
                           String workflowJson, long createdAt, long updatedAt) {
        static PlanView from(BrowserInspectionPlan plan) {
            return new PlanView(plan.getId(), plan.getName(), plan.getTargetUrl(), plan.getSchemaVersion(),
                    plan.getPlanVersion(), plan.getTimeoutMs(), plan.getWorkflowJson(), plan.getCreatedAt(),
                    plan.getUpdatedAt());
        }
    }
}
