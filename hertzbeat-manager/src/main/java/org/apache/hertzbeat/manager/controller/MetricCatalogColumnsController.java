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
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.service.MonitorMetricLayoutConflictException;
import org.apache.hertzbeat.manager.service.impl.MetricCatalogColumns;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Current account and workspace's personal Metrics catalog preferences. */
@RestController
@RequestMapping("/api/metrics/layout/catalog/columns")
@RequiredArgsConstructor
public class MetricCatalogColumnsController {
    private final MetricCatalogColumns columns;

    @GetMapping
    public Message<MetricCatalogColumns.Document> get() {
        return Message.success(columns.get(creator(), MetricCatalogAccess.workspace()));
    }

    @PutMapping
    public Message<MetricCatalogColumns.Document> save(@RequestBody MetricCatalogColumns.Document request) {
        try {
            return Message.success(columns.save(creator(), MetricCatalogAccess.workspace(), request));
        } catch (IllegalArgumentException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid metric catalog columns", invalid);
        } catch (MonitorMetricLayoutConflictException conflict) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Metric catalog columns changed", conflict);
        }
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> rejected(ResponseStatusException exception) {
        return ResponseEntity.status(exception.getStatusCode()).body(Message.fail(FAIL_CODE, exception.getReason()));
    }

    private String creator() {
        var subject = SurenessContextHolder.getBindSubject();
        if (subject == null || subject.getPrincipal() == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        return subject.getPrincipal().toString();
    }
}
