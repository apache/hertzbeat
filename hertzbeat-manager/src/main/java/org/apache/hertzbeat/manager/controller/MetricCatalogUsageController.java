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
import org.apache.hertzbeat.manager.service.metrics.MetricCatalogUsage;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Metric usage in dashboard and alert definitions visible to the authenticated catalog reader. */
@RestController
@RequiredArgsConstructor
public class MetricCatalogUsageController {
    private final MetricCatalogUsage usage;

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> rejected(ResponseStatusException error) {
        return ResponseEntity.status(error.getStatusCode()).body(Message.fail(FAIL_CODE, error.getReason()));
    }

    @GetMapping("/api/metrics/catalog/usage")
    public Message<MetricCatalogUsage.Page> references(@RequestParam("metric") String metric, @RequestParam("kind") String kind,
                                                      @RequestParam(value = "after", defaultValue = "0") long after) {
        String workspace = MetricCatalogAccess.workspace();
        if (after < 0 || !metric.matches("[A-Za-z_:][A-Za-z0-9_:]{0,255}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        return Message.success(switch (kind) {
            case "dashboards" -> usage.dashboards(workspace, metric, after);
            case "alerts" -> usage.rules(workspace, metric, after);
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        });
    }
}
