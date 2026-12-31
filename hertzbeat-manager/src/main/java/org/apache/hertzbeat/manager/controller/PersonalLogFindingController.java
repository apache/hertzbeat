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
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.service.impl.PersonalLogFindingService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Personal Log Explorer findings. */
@RestController
@RequestMapping("/api/log-findings")
@RequiredArgsConstructor
public class PersonalLogFindingController {
    private final PersonalLogFindingService findings;

    @GetMapping(params = {"!key", "!revision"})
    public Message<PersonalLogFindingService.Page> list(@RequestParam(defaultValue = "0") int page) {
        return Message.success(findings.list(WorkspaceDocumentAccess.workspace(false), reader(), page));
    }

    @GetMapping(params = {"key", "revision"})
    public Message<PersonalLogFindingService.Source> source(@RequestParam UUID key, @RequestParam long revision) {
        return Message.success(findings.source(WorkspaceDocumentAccess.workspace(false), reader(), key, revision));
    }

    @PutMapping("/{key}")
    public Message<PersonalLogFindingService.Finding> save(@PathVariable UUID key, @RequestBody PersonalLogFindingService.Edit edit) {
        return Message.success(findings.save(WorkspaceDocumentAccess.workspace(false), reader(), key, edit));
    }

    @DeleteMapping("/{key}")
    public Message<Void> remove(@PathVariable UUID key, @RequestParam long revision) {
        findings.remove(WorkspaceDocumentAccess.workspace(false), reader(), key, revision);
        return Message.success();
    }

    private static String reader() {
        return SurenessContextHolder.getBindSubject().getPrincipal().toString();
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> rejected(ResponseStatusException exception) {
        return ResponseEntity.status(exception.getStatusCode()).body(Message.fail(FAIL_CODE, exception.getReason()));
    }
}
