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
import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.service.dashboard.DashboardActionTargets;
import org.apache.hertzbeat.manager.service.dashboard.DashboardHttpActions;
import org.apache.hertzbeat.manager.service.metric.NativeDashboardMetricService;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

/** Previews and explicit sends for a single selected dashboard row. */
@RestController
@RequestMapping("/api/signal/dashboard-actions")
public record DashboardActionController(DashboardHttpActions actions, DashboardActionTargets targets) {

    /** Unsaved test definition and selected row. */
    public record Draft(JsonNode action, JsonNode row) {
    }

    /** Reference to an exact persisted revision. */
    public record Saved(String dashboardKey, long revision, String panelId, int actionIndex, JsonNode row) {
    }

    @GetMapping("/targets")
    public Message<List<DashboardActionTargets.Choice>> choices() {
        return Message.success(targets.choices(workspace()));
    }

    @PostMapping("/preview")
    public Message<DashboardHttpActions.Preview> preview(@RequestBody Draft draft) {
        return Message.success(actions.prepare(workspace(), draft.action(), draft.row()).preview());
    }

    @PostMapping("/test")
    public Message<DashboardHttpActions.Receipt> test(@RequestBody Draft draft) {
        return Message.success(actions.send(actions.prepare(workspace(), draft.action(), draft.row())));
    }

    @PostMapping("/saved-preview")
    public Message<DashboardHttpActions.Preview> savedPreview(@RequestBody Saved saved) {
        return Message.success(resolve(saved).preview());
    }

    @PostMapping("/execute")
    public Message<DashboardHttpActions.Receipt> execute(@RequestBody Saved saved) {
        return Message.success(actions.send(resolve(saved)));
    }

    private DashboardHttpActions.Prepared resolve(Saved saved) {
        return actions.saved(workspace(), saved.dashboardKey(), saved.revision(), saved.panelId(), saved.actionIndex(), saved.row());
    }

    private String workspace() {
        if (!SignalDashboardController.canEditSharedAsset(SurenessContextHolder.getBindSubject())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        return NativeDashboardMetricService.workspace();
    }
}
