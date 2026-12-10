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

import org.apache.hertzbeat.common.entity.dto.Message;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.server.ResponseStatusException;

/** Never serialize operator input, private pipe messages or encryption exceptions into HTTP errors. */
@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(assignableTypes = BrowserSessionController.class)
public class BrowserSessionControllerAdvice {
    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> denied() { return error(403, "SESSION_ADMIN_REQUIRED"); }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Message<Void>> invalid() { return error(400, "INVALID_SESSION"); }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Message<Void>> failed(Exception failure) {
        boolean domain = failure instanceof IllegalArgumentException
                || failure instanceof org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.PolicyException
                || failure instanceof org.apache.hertzbeat.manager.credential.ManagedCredentialService.CredentialException;
        String code = domain ? failure.getMessage() : "SESSION_UNAVAILABLE";
        if (code == null || !code.matches("[A-Z_]{1,64}")) code = "SESSION_UNAVAILABLE";
        return error(code.endsWith("NOT_FOUND") ? 404 : code.endsWith("CONFLICT") || code.endsWith("BUSY") ? 409 : 400, code);
    }

    private ResponseEntity<Message<Void>> error(int status, String code) {
        return ResponseEntity.status(status).cacheControl(org.springframework.http.CacheControl.noStore())
                .body(Message.fail((byte) -1, code));
    }
}
