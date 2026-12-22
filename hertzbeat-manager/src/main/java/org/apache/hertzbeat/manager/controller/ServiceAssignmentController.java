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
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceCatalog;
import org.apache.hertzbeat.manager.service.entity.ServiceAssignmentService;
import org.apache.hertzbeat.manager.service.entity.ServiceAssignmentService.Change;
import org.apache.hertzbeat.manager.service.entity.ServiceAssignmentService.State;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Catalog assignment of one observed OpenTelemetry service. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/entities/services/observations")
public class ServiceAssignmentController {
    private final ServiceAssignmentService assignments;
    private final ObservedServiceCatalog catalog;

    @GetMapping
    public Message<ObservedServiceCatalog.Page> list(@RequestParam long start, @RequestParam long end,
            @RequestParam(required = false) String environment, @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        return Message.success(catalog.list(start, end, environment, page, size));
    }

    @GetMapping("/assignment")
    public Message<State> read(@RequestParam long start, @RequestParam long end, @RequestParam String serviceName,
            @RequestParam(required = false) String serviceNamespace, @RequestParam(required = false) String environment) {
        return Message.success(assignments.read(start, end, serviceName, serviceNamespace, environment));
    }

    @PutMapping("/assignment")
    public Message<State> change(@Valid @RequestBody Change request) {
        return Message.success(assignments.change(request));
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Message<Void>> assignmentFailure(ResponseStatusException failure) {
        String reason = failure.getReason() == null ? "Service observations unavailable" : failure.getReason();
        return ResponseEntity.status(failure.getStatusCode()).body(Message.fail(FAIL_CODE, reason));
    }
}
