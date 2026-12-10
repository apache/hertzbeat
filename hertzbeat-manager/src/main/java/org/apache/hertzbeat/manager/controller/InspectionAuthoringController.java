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
import org.apache.hertzbeat.manager.inspection.InspectionAuthoringContract;
import org.apache.hertzbeat.manager.inspection.InspectionAuthoringService;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Read-only model assistance; applying a proposal remains an explicit editor action. */
@RestController
@RequestMapping("/api/inspection-authoring")
public class InspectionAuthoringController {
    private final InspectionAuthoringService service;

    public InspectionAuthoringController(InspectionAuthoringService service) { this.service = service; }

    @PostMapping("/proposals")
    public Message<InspectionAuthoringContract.Proposal> propose(@RequestBody InspectionAuthoringContract.Write write) {
        InspectionWorkflowController.requireAdmin();
        return Message.success(service.propose(write));
    }
}
