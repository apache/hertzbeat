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

import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.manager.service.logs.LogResourceContextService;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.apache.hertzbeat.warehouse.repository.InvestigationQueryRepository.LogQuery;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Authenticated, bounded related-resource reads for the log inspector. */
@RestController
@RequiredArgsConstructor
public class LogResourceContextController {
    private static final Pattern UID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._:-]{0,127}");
    private final LogResourceContextService service;
    private final ObservabilityQueryAdmissionService admission;

    @GetMapping("/api/logs/context/resources")
    public Message<LogResourceContextService.Result> resources(@RequestParam String logRecordUid, @RequestParam long start, @RequestParam long end) {
        String workspace = AuthTokenRequestContext.currentWorkspaceId();
        if (!StringUtils.hasText(workspace)) throw new TelemetryStorageUnavailableException();
        if (!UID.matcher(logRecordUid).matches()) throw new ObservabilityQueryRequestException();
        LogQuery query;
        try {
            Math.multiplyExact(end, 1_000_000L);
            query = new LogQuery(AuthTokenScopes.normalizeWorkspaceId(workspace), logRecordUid, start, end);
        } catch (IllegalArgumentException | ArithmeticException invalid) {
            throw new ObservabilityQueryRequestException();
        }
        return Message.success(admission.execute("logs", () -> service.read(query)));
    }
}
