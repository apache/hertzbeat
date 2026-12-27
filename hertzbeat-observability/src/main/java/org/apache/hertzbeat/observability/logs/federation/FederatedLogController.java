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

package org.apache.hertzbeat.observability.logs.federation;

import static org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE;

import java.util.HashSet;
import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Read-only federation over an explicit set of independent external log views. */
@RestController
@RequestMapping("/api/logs/federated")
@EnableConfigurationProperties(FederatedLogSources.class)
public class FederatedLogController {
    private final FederatedLogSources sources;
    private final ClickHouseLogReader reader;

    FederatedLogController(FederatedLogSources sources, ClickHouseLogReader reader) {
        this.sources = sources;
        this.reader = reader;
    }

    @GetMapping("/sources")
    public Message<List<String>> sources() {
        return Message.success(sources.allowed(workspace()).keySet().stream().sorted().toList());
    }

    @GetMapping("/search")
    public Message<FederatedLogResult> search(@RequestParam("id") List<String> ids, @RequestParam long start, @RequestParam long end,
                                              @RequestParam(defaultValue = "") String service, @RequestParam(defaultValue = "") String status) {
        var allowed = sources.allowed(workspace());
        if (start < 0 || start >= end || end > Long.MAX_VALUE / 1_000_000L || end - start > 31L * 86_400_000
                || service.length() > 256 || status.length() > 256 || ids.isEmpty() || ids.size() > 4 || new HashSet<>(ids).size() != ids.size()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid_federated_query");
        }
        if (!allowed.keySet().containsAll(ids)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "unknown_federated_source");
        }
        var result = new FederatedLogResult.Builder();
        for (String id : ids) {
            var source = allowed.get(id);
            reader.read(source, start, end, service, status).forEach(row -> result.add(source, row));
        }
        return Message.success(result.finish());
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> error(ResponseStatusException ex) {
        return ResponseEntity.status(ex.getStatusCode()).body(Message.fail(FAIL_CODE, ex.getReason()));
    }

    private static String workspace() {
        String authenticated = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (authenticated == null || !authenticated.equals(AuthTokenRequestContext.currentWorkspaceId()) || TelemetrySourceContext.isSelf()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "federated_workspace_required");
        }
        return authenticated;
    }
}
