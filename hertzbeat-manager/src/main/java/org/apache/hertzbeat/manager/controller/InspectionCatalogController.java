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

import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.inspection.InspectionCatalogQuery;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowScheduler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Read-only operator catalog; the draft picker retains its separate contract. */
@RestController
@RequestMapping("/api/inspection-workflows/catalog")
public class InspectionCatalogController {
    private final InspectionCatalogQuery query;
    private final InspectionWorkflowScheduler scheduler;

    public InspectionCatalogController(InspectionCatalogQuery query, InspectionWorkflowScheduler scheduler) {
        this.query = query;
        this.scheduler = scheduler;
    }

    @GetMapping
    public Message<View> list(@RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "10") int size,
                              @RequestParam(defaultValue = "") String search) {
        InspectionWorkflowController.requireAdmin();
        return Message.success(new View(query.page(page, size, search), scheduler.enabled()));
    }

    /** Catalog page and the effective scheduler availability. */
    public record View(InspectionCatalogQuery.Page catalog, boolean dispatchEnabled) { }
}
