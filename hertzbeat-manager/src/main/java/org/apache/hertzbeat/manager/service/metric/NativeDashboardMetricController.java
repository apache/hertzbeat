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

package org.apache.hertzbeat.manager.service.metric;

import static org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE;

import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Read-only native monitor catalog and samples for dashboard authoring. */
@RestController
@RequestMapping("/api/signal/dashboard-monitors")
public class NativeDashboardMetricController {
    private final NativeDashboardMetricService metrics;

    public NativeDashboardMetricController(NativeDashboardMetricService metrics) {
        this.metrics = metrics;
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Message<Void>> status(ResponseStatusException exception) {
        return ResponseEntity.status(exception.getStatusCode()).body(Message.fail(FAIL_CODE, exception.getReason()));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    ResponseEntity<Message<Void>> invalidQuery() {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, "Invalid monitor metric query"));
    }

    @GetMapping
    public Message<List<NativeDashboardMetricService.Target>> search(@RequestParam(required = false) String app,
            @RequestParam(defaultValue = "") String search, @RequestParam(defaultValue = "0") int page) {
        return Message.success(metrics.search(app, search, page));
    }

    @GetMapping("/{id}")
    public Message<NativeDashboardMetricService.Target> target(@PathVariable long id) {
        return Message.success(NativeDashboardMetricService.Target.of(metrics.owned(id)));
    }

    @GetMapping("/{id}/catalog")
    public Message<List<NativeDashboardMetricService.Group>> catalog(@PathVariable long id) {
        return Message.success(metrics.catalog(id));
    }

    @GetMapping("/{id}/samples")
    public Message<NativeDashboardMetricService.Sample> samples(@PathVariable long id, @RequestParam String app,
            @RequestParam String group, @RequestParam String field, @RequestParam(required = false) String dimension,
            @RequestParam long start, @RequestParam long end) {
        return Message.success(metrics.query(id, app, group, field, dimension, start, end));
    }
}
