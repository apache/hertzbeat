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
import org.apache.hertzbeat.manager.service.entity.OpenCostService;
import org.apache.hertzbeat.manager.service.entity.ServiceCostAllocation;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Service cost evidence for the current workspace and selected service window. */
@RestController
@RequestMapping("/api/entities/services/observations/costs")
@RequiredArgsConstructor
public class ServiceCostController {
    private final OpenCostService costs;

    @GetMapping("/configuration")
    public Message<Boolean> configuration() {
        return Message.success(costs.configured());
    }

    @GetMapping
    public Message<ServiceCostAllocation> allocation(@RequestParam long start, @RequestParam long end,
            @RequestParam String serviceName, @RequestParam(required = false) String serviceNamespace,
            @RequestParam(required = false) String environment) {
        return Message.success(costs.allocation(start, end, serviceName, serviceNamespace, environment));
    }
}
