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

import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.service.metrics.MetricReferenceTableStore;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Import and discover metric join tables owned by the authenticated workspace. */
@RestController
@RequestMapping("/api/metrics/reference-tables")
@RequiredArgsConstructor
public class MetricReferenceTableController {
    private final MetricReferenceTableStore tables;

    @GetMapping
    public Message<MetricReferenceTableStore.Page> list(@RequestParam(required = false) String after) {
        return Message.success(tables.list(MetricCatalogAccess.workspace(), after));
    }

    @GetMapping("/{name}")
    public Message<MetricReferenceTableStore.Summary> read(@PathVariable String name) {
        return Message.success(tables.read(MetricCatalogAccess.workspace(), name));
    }

    @PostMapping
    public Message<MetricReferenceTableStore.Summary> save(@RequestBody MetricReferenceTableStore.Import request) {
        return Message.success(tables.save(MetricCatalogAccess.owner("external"), request));
    }

    @DeleteMapping("/{name}")
    public Message<Void> delete(@PathVariable String name, @RequestParam UUID revision) {
        tables.delete(MetricCatalogAccess.owner("external"), name, revision);
        return Message.success(null);
    }

    @ExceptionHandler({IllegalArgumentException.class, HttpMessageNotReadableException.class})
    public ResponseEntity<Message<Void>> invalid() {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, "invalid_metric_reference_table"));
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> status(ResponseStatusException error) {
        return ResponseEntity.status(error.getStatusCode()).body(Message.fail(FAIL_CODE, error.getReason()));
    }
}
