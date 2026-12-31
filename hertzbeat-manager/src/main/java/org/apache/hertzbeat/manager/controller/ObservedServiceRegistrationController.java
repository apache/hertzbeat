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

import com.usthe.sureness.util.SurenessContextHolder;
import jakarta.validation.Valid;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceRegistrationService;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceRegistrationService.ApplyRequest;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceRegistrationService.Entry;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceRegistrationService.PreviewRequest;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceRegistrationService.Result;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Explicit batch registration in the authenticated resource catalog. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/entities/services/observations/register")
public class ObservedServiceRegistrationController {
    private final ObservedServiceRegistrationService registration;

    @ModelAttribute
    public void requireAdmin() {
        var subject = SurenessContextHolder.getBindSubject();
        if (subject == null || !subject.hasRole("admin")) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Service registration requires admin");
        }
    }

    @PostMapping("/preview")
    public Message<List<Entry>> preview(@Valid @RequestBody PreviewRequest request) {
        return Message.success(registration.preview(request));
    }

    @PostMapping("/apply")
    public Message<List<Result>> apply(@Valid @RequestBody ApplyRequest request) {
        return Message.success(registration.apply(request));
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Message<Void>> registrationFailure(ResponseStatusException failure) {
        String reason = failure.getReason() == null ? "Service registration unavailable" : failure.getReason();
        return ResponseEntity.status(failure.getStatusCode()).body(Message.fail(FAIL_CODE, reason));
    }
}
