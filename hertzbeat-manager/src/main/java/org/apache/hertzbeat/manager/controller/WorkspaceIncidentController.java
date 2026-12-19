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
import static org.apache.hertzbeat.manager.controller.WorkspaceDocumentAccess.workspace;

import com.usthe.sureness.util.SurenessContextHolder;
import java.io.IOException;
import java.io.InputStream;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.service.impl.IncidentGraphEvidence;
import org.apache.hertzbeat.manager.service.impl.WorkspaceIncidentService;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Private incident directory and explicit graph declarations in the caller's authenticated workspace. */
@RestController
@RequestMapping("/api/incidents")
@RequiredArgsConstructor
public class WorkspaceIncidentController {
    private final WorkspaceIncidentService incidents;

    @GetMapping
    public Message<WorkspaceIncidentService.Directory> list(@RequestParam(defaultValue = "0") int page) {
        return Message.success(incidents.list(metricWorkspace(), page));
    }

    @GetMapping("/{key}")
    public Message<WorkspaceIncidentService.Document> get(@PathVariable UUID key) {
        return Message.success(incidents.get(metricWorkspace(), key));
    }

    @PutMapping(value = "/{key}", consumes = "application/json")
    public Message<WorkspaceIncidentService.Document> declare(@PathVariable UUID key, InputStream body) throws IOException {
        String owner = metricWorkspace();
        String creator = SurenessContextHolder.getBindSubject().getPrincipal().toString();
        return Message.success(incidents.declare(owner, creator, key, IncidentGraphEvidence.readDeclaration(body)));
    }

    private static String metricWorkspace() {
        String owner = workspace(false);
        if (!SurenessContextHolder.getBindSubject().hasRole("admin")) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        return owner;
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> rejected(ResponseStatusException exception) {
        return ResponseEntity.status(exception.getStatusCode()).body(Message.fail(FAIL_CODE, exception.getReason()));
    }
}
