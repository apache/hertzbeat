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

import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.Collection;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Reports only non-secret readiness details for the in-process browser Collector. */
@RestController
@RequestMapping("/api/browser-visual-inspections/runtime-status")
public class BrowserInspectionRuntimeStatusController {

    private final BrowserInspectionRuntimeGateway gateway;

    public BrowserInspectionRuntimeStatusController(BrowserInspectionRuntimeGateway gateway) {
        this.gateway = gateway;
    }

    @GetMapping
    public Message<BrowserInspectionRuntimeGateway.GatewayProbe> get() {
        requireAdmin();
        return Message.success(gateway.probe());
    }

    private static void requireAdmin() {
        SubjectSum subject = SurenessContextHolder.getBindSubject();
        if (subject == null || !(subject.getRoles() instanceof Collection<?> roles)
                || roles.stream().map(String::valueOf).noneMatch(role -> "admin".equalsIgnoreCase(role))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Administrator access is required.");
        }
    }

}
