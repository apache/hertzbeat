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

import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.service.entity.ServiceFrontendImpactService;
import org.apache.hertzbeat.warehouse.repository.GreptimeFrontendImpact.Result;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Browser observations linked to a selected backend service. */
@RestController
@RequiredArgsConstructor
public class ServiceFrontendImpactController {
    private final ServiceFrontendImpactService impact;

    /** Reads browser requests and recorded outcomes in the authenticated workspace. */
    @GetMapping("/api/entities/services/observations/context/frontend-impact")
    public Message<Result> read(@RequestParam long start, @RequestParam long end, @RequestParam String serviceName,
                                @RequestParam(required = false) String serviceNamespace, @RequestParam(required = false) String environment,
                                @RequestParam(required = false) String journey, @RequestParam(required = false) String operation,
                                @RequestParam(required = false) String view) {
        return Message.success(impact.read(start, end, serviceName, serviceNamespace, environment, journey, operation, view));
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Message<Void>> status(ResponseStatusException exception) {
        return ResponseEntity.status(exception.getStatusCode()).body(Message.fail(FAIL_CODE, exception.getReason()));
    }
}
