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

import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.service.entity.ServiceProfileFlameGraph;
import org.apache.hertzbeat.manager.service.entity.ServiceProfileInsights;
import org.apache.hertzbeat.manager.service.entity.ServiceProfilingService;
import org.apache.hertzbeat.manager.service.entity.ServiceRetainedProfileSeries;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Profile reads for the same authenticated, exact identity as the service directory. */
@RestController
@RequestMapping("/api/entities/services/observations/profiling")
@RequiredArgsConstructor
public class ServiceProfilingController {
    private final ServiceProfilingService profiles;

    @GetMapping
    public Message<ServiceProfilingService.Inventory> inventory(@RequestParam long start, @RequestParam long end,
            @RequestParam String serviceName, @RequestParam(required = false) String serviceNamespace,
            @RequestParam(required = false) String environment) {
        return Message.success(profiles.inventory(start, end, serviceName, serviceNamespace, environment));
    }

    @GetMapping("/stacks")
    public Message<ServiceProfileFlameGraph> stacks(@RequestParam long start, @RequestParam long end,
            @RequestParam String serviceName, @RequestParam(required = false) String serviceNamespace,
            @RequestParam(required = false) String environment, @RequestParam String type) {
        return Message.success(profiles.flameGraph(start, end, serviceName, serviceNamespace, environment, type));
    }

    @GetMapping("/insights")
    public Message<ServiceProfileInsights.Result> insights(@RequestParam long start, @RequestParam long end,
            @RequestParam String serviceName, @RequestParam(required = false) String serviceNamespace,
            @RequestParam(required = false) String environment) {
        return Message.success(profiles.insights(start, end, serviceName, serviceNamespace, environment));
    }

    @GetMapping("/retained-series")
    public Message<ServiceRetainedProfileSeries> retainedSeries(@RequestParam long start, @RequestParam long end,
            @RequestParam String serviceName, @RequestParam(required = false) String serviceNamespace,
            @RequestParam(required = false) String environment, @RequestParam String type) {
        return Message.success(profiles.retainedSeries(start, end, serviceName, serviceNamespace, environment, type));
    }
}
