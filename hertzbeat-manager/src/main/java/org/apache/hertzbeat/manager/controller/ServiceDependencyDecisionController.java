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

import jakarta.validation.Valid;
import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.service.entity.ServiceDependencyDecisionService;
import org.apache.hertzbeat.manager.service.entity.ServiceDependencyDecisionService.Change;
import org.apache.hertzbeat.manager.service.entity.ServiceDependencyDecisionService.Decision;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Operator corrections for the caller-inferred service dependency map. */
@RestController
@RequestMapping("/api/entities/services/dependency-decisions")
public class ServiceDependencyDecisionController {

    private final ServiceDependencyDecisionService decisions;

    public ServiceDependencyDecisionController(ServiceDependencyDecisionService decisions) {
        this.decisions = decisions;
    }

    @GetMapping
    public Message<List<Decision>> read(@RequestParam String serviceName,
                                        @RequestParam(required = false) String serviceNamespace,
                                        @RequestParam(required = false) String environment) {
        return Message.success(decisions.read(serviceName, serviceNamespace, environment));
    }

    @PutMapping
    public Message<Decision> change(@Valid @RequestBody Change request) {
        return Message.success(decisions.change(request));
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Message<Void>> decisionFailure(ResponseStatusException failure) {
        return ResponseEntity.status(failure.getStatusCode()).body(Message.fail(FAIL_CODE, failure.getReason()));
    }
}
