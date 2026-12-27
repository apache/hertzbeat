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
import org.apache.hertzbeat.alert.dao.SingleAlertDao;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.service.metric.NativeDashboardMetricService;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Loads bounded alert events for the current workspace. */
@RestController
public record DashboardAlertEventController(SingleAlertDao alerts) {

    /** Event in the Perses millisecond time domain. */
    public record Event(long start, String title) {
    }

    /** Timeline and its coverage for the requested window. */
    public record Timeline(List<Event> events, boolean truncated) {
    }

    @GetMapping("/api/signal/dashboard-alert-events")
    public Message<Timeline> events(@RequestParam long start, @RequestParam long end) {
        if (start < 1 || end <= start || end - start > 86_400_000L) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid alert event window");
        }
        var rows = alerts.findTop201ByWorkspaceIdAndStartAtBetweenOrderByStartAtAscIdAsc(
                NativeDashboardMetricService.workspace(), start, end);
        return Message.success(new Timeline(rows.stream().limit(200).map(row -> {
            String title = row.getContent();
            return new Event(row.getStartAt(), title == null || title.isBlank() ? "#" + row.getId()
                    : title.substring(0, Math.min(title.length(), 512)));
        }).toList(), rows.size() > 200));
    }
}
