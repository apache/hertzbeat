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

import java.util.Set;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.inspection.BrowserInspectionPlanAdapter;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.server.ResponseStatusException;

/** Preserve plan API HTTP semantics without returning request contents or private exception details. */
@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(assignableTypes = {BrowserInspectionPlanController.class, BrowserInspectionPlanRunController.class})
public class BrowserInspectionPlanControllerAdvice {
    private static final Set<String> STATUS_CODES = Set.of("PLAN_VERSION_CONFLICT", "PLAN_RUN_ACTIVE",
            "PLAN_RUN_NOT_ACTIVE", "PLAN_NOT_FOUND", "PLAN_RUN_NOT_FOUND", "LEGACY_INSPECTION_READ_ONLY");

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> status(ResponseStatusException error) {
        String code = error.getReason();
        return ResponseEntity.status(error.getStatusCode()).body(Message.fail(FAIL_CODE,
                code != null && STATUS_CODES.contains(code) ? code : "INSPECTION_REQUEST_REJECTED"));
    }

    @ExceptionHandler(BrowserInspectionPlanAdapter.PlanValidationException.class)
    public ResponseEntity<Message<Void>> invalidPlan(BrowserInspectionPlanAdapter.PlanValidationException error) {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, error.code()));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Message<Void>> malformedBody() {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, "INVALID_INSPECTION_REQUEST"));
    }
}
