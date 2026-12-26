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

import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.service.metrics.MetricTagConfiguration;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Catalog administrator workflow on external OTLP metrics in the authenticated workspace. */
@RestController
@RequestMapping("/api/metrics/catalog/tag-policy")
@RequiredArgsConstructor
public class MetricTagPolicyController {
    private final MetricTagConfiguration tags;
    private final ObservabilityQueryAdmissionService admission;

    @PostMapping("/estimate")
    public Message<MetricTagConfiguration.Estimate> estimate(@RequestBody MetricTagConfiguration.Draft draft,
            @RequestParam(defaultValue = "external") String source) {
        String owner = MetricCatalogAccess.owner(source);
        return Message.success(admission.execute("metrics", () -> tags.estimate(owner, draft)));
    }

    @PostMapping("/apply")
    public Message<Void> apply(@RequestBody MetricTagConfiguration.Draft draft, @RequestParam(defaultValue = "external") String source) {
        String owner = MetricCatalogAccess.owner(source);
        admission.execute("metrics", () -> {
            tags.apply(owner, draft);
            return null;
        });
        return Message.success(null);
    }

    @ExceptionHandler({IllegalArgumentException.class, HttpMessageNotReadableException.class})
    public ResponseEntity<Message<Void>> invalid() {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, "metric_tag_request_invalid"));
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> status(ResponseStatusException failure) {
        return ResponseEntity.status(failure.getStatusCode()).body(Message.fail(FAIL_CODE, failure.getReason()));
    }
}
