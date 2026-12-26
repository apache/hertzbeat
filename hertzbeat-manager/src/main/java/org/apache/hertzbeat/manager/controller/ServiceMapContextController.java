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

import static org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE;

import java.util.List;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.dao.EntityMonitorBindDao.MonitorLink;
import org.apache.hertzbeat.manager.service.entity.ServiceMapContextService;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceInsights;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceLogInsights;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceVersionComparison.Comparison;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Context for one authenticated, fully scoped service. */
@RestController
@RequestMapping("/api/entities/services/observations/context")
@RequiredArgsConstructor
public class ServiceMapContextController {
    private final ServiceMapContextService service;

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Message<Void>> status(ResponseStatusException exception) {
        return ResponseEntity.status(exception.getStatusCode()).body(Message.fail(FAIL_CODE, exception.getReason()));
    }

    @GetMapping
    public Message<ServiceMapContextService.Context> inspect(@RequestParam long start, @RequestParam long end,
            @RequestParam String serviceName, @RequestParam(required = false) String serviceNamespace,
            @RequestParam(required = false) String environment) {
        return Message.success(service.inspect(start, end, serviceName, serviceNamespace, environment));
    }

    @GetMapping("/comparison")
    public Message<Comparison> compare(@RequestParam long start, @RequestParam long end, @RequestParam String serviceName,
            @RequestParam(required = false) String serviceNamespace, @RequestParam(required = false) String environment,
            @RequestParam String baselineVersion, @RequestParam String comparisonVersion) {
        return Message.success(service.compare(start, end, serviceName, serviceNamespace, environment, baselineVersion, comparisonVersion));
    }

    @GetMapping("/insights")
    public Message<GreptimeServiceInsights.Result> insights(@RequestParam long start, @RequestParam long end, @RequestParam String serviceName,
            @RequestParam(required = false) String serviceNamespace, @RequestParam(required = false) String environment) {
        return Message.success(service.insights(start, end, serviceName, serviceNamespace, environment));
    }

    @GetMapping("/log-insights")
    public Message<GreptimeServiceLogInsights.Result> logInsights(@RequestParam long start, @RequestParam long end, @RequestParam String serviceName,
            @RequestParam(required = false) String serviceNamespace, @RequestParam(required = false) String environment) {
        return Message.success(service.logInsights(start, end, serviceName, serviceNamespace, environment));
    }

    @GetMapping("/monitors")
    public Message<List<MonitorLink>> objectiveMonitors(@RequestParam long start, @RequestParam long end, @RequestParam String serviceName,
            @RequestParam(required = false) String serviceNamespace, @RequestParam(required = false) String environment,
            @RequestParam(required = false) String search) {
        return Message.success(service.objectiveMonitors(start, end, serviceName, serviceNamespace, environment, search));
    }

    @PutMapping
    public Message<ServiceMapContextService.Settings> update(@RequestParam long start, @RequestParam long end,
            @RequestParam String serviceName, @RequestParam(required = false) String serviceNamespace,
            @RequestParam(required = false) String environment, @RequestBody ServiceMapContextService.Settings settings) {
        return Message.success(service.save(start, end, serviceName, serviceNamespace, environment, settings));
    }
}
