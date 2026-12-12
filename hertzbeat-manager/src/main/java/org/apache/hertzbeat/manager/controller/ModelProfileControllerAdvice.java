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

import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.server.ResponseStatusException;

/** Safe public codes; provider data and credential errors are never serialized. */
@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(assignableTypes = {ModelProfileController.class, ModelVerificationController.class})
public class ModelProfileControllerAdvice {
    @ExceptionHandler(ModelProfileService.ProfileException.class)
    public ResponseEntity<Message<Void>> domain(ModelProfileService.ProfileException error) {
        String code = error.code();
        int status = code.endsWith("NOT_FOUND") ? 404 : code.endsWith("CONFLICT") ? 409 : 400;
        return ResponseEntity.status(status).body(Message.fail(FAIL_CODE, code));
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> denied(ResponseStatusException error) {
        return ResponseEntity.status(error.getStatusCode()).body(Message.fail(FAIL_CODE, "MODEL_ADMIN_REQUIRED"));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Message<Void>> malformed() {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, "INVALID_MODEL_PROFILE"));
    }
}
