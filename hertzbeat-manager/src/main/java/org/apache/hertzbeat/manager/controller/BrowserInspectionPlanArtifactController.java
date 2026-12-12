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

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.apache.hertzbeat.manager.inspection.BrowserInspectionPlanExecutionService;
import org.apache.hertzbeat.manager.inspection.BrowserInspectionPlanRun;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

/** Serves an artifact only when its plan/run identity matches the persisted execution record. */
@RestController
public class BrowserInspectionPlanArtifactController {

    private final BrowserInspectionPlanExecutionService execution;
    private final BrowserInspectionArtifactStorage artifacts;

    public BrowserInspectionPlanArtifactController(BrowserInspectionPlanExecutionService execution,
                                                   BrowserInspectionArtifactStorage artifacts) {
        this.execution = execution;
        this.artifacts = artifacts;
    }

    @GetMapping("/api/browser-inspections/plans/{planId}/runs/{runId}/screenshot")
    public ResponseEntity<Resource> screenshot(@PathVariable long planId, @PathVariable String runId) {
        BrowserInspectionPlanRun run;
        try {
            run = execution.requireRun(planId, runId);
        } catch (org.springframework.web.server.ResponseStatusException missing) {
            return ResponseEntity.notFound().build();
        }
        if (!runId.equals(run.getId()) || !"COMPLETE".equals(run.getArtifactStatus())
                || run.getScreenshotRunId() == null) return ResponseEntity.notFound().build();
        try {
            Path imagePath = artifacts.find(planId, run.getScreenshotRunId());
            if (imagePath == null) return ResponseEntity.notFound().build();
            return ResponseEntity.ok().contentType(MediaType.IMAGE_PNG).contentLength(Files.size(imagePath))
                    .cacheControl(CacheControl.noStore()).header("X-Content-Type-Options", "nosniff")
                    .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"inspection.png\"")
                    .body(new FileSystemResource(imagePath));
        } catch (IOException missingArtifact) {
            return ResponseEntity.notFound().build();
        }
    }
}
