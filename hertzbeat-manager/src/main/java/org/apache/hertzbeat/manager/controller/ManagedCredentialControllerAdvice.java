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
import static org.apache.hertzbeat.manager.controller.ManagedCredentialController.ADMIN_REQUIRED;

import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.credential.ManagedCredentialService.CredentialException;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.server.ResponseStatusException;

/** Only expose public error codes, including when the request body cannot be parsed. */
@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(assignableTypes = ManagedCredentialController.class)
public class ManagedCredentialControllerAdvice {

    @ExceptionHandler(CredentialException.class)
    public ResponseEntity<Message<Void>> domain(CredentialException failure) {
        String code = failure.getMessage();
        return switch (code) {
            case ADMIN_REQUIRED -> denied();
            case "CREDENTIAL_NOT_FOUND", "CREDENTIAL_BINDING_NOT_FOUND" -> error(404, code);
            case "CREDENTIAL_VERSION_CONFLICT" -> error(409, code);
            case "INVALID_CREDENTIAL", "INVALID_CREDENTIAL_TARGET", "INVALID_CREDENTIAL_REFERENCE",
                    "INVALID_CREDENTIAL_BINDING", "CREDENTIAL_VALUE_REQUIRED", "CREDENTIAL_REVOKED",
                    "CREDENTIAL_BINDING_REVOKED", "CREDENTIAL_TARGET_MISMATCH", "CREDENTIAL_UNAVAILABLE",
                    "CREDENTIAL_ENCRYPTION_UNAVAILABLE" -> error(400, code);
            case null, default -> error(500, "CREDENTIAL_UNAVAILABLE");
        };
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> denied() {
        return error(403, ADMIN_REQUIRED);
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, IllegalArgumentException.class})
    public ResponseEntity<Message<Void>> invalid() {
        return error(400, "INVALID_CREDENTIAL");
    }

    private static ResponseEntity<Message<Void>> error(int status, String code) {
        return ResponseEntity.status(status).body(Message.fail(FAIL_CODE, code));
    }
}
