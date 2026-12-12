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

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.manager.service.MonitorService;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

/** Serves private visual evidence for authenticated monitor viewers. */
@RestController
public class BrowserInspectionArtifactController {

    private static final Pattern RUN_ID = Pattern.compile("^([1-9][0-9]{0,18})-([a-f0-9]{32})$");
    private static final String APP = "browser-visual-inspection";

    private final MonitorService monitorService;
    private final BrowserInspectionArtifactStorage artifactStorage;

    public BrowserInspectionArtifactController(MonitorService monitorService,
                                               BrowserInspectionArtifactStorage artifactStorage) {
        this.monitorService = monitorService;
        this.artifactStorage = artifactStorage;
    }

    @GetMapping(path = "/api/monitor/{monitorId}/browser-visual-inspections/runs/{runId}/screenshot")
    public ResponseEntity<Resource> screenshot(@PathVariable long monitorId, @PathVariable String runId) {
        Matcher matcher = RUN_ID.matcher(runId);
        if (!matcher.matches()) return ResponseEntity.notFound().build();
        if (!Long.toString(monitorId).equals(matcher.group(1))) return ResponseEntity.notFound().build();
        Monitor monitor = monitorService.getMonitor(monitorId);
        if (monitor == null || !APP.equals(monitor.getApp())) return ResponseEntity.notFound().build();
        try {
            Path imagePath = artifactStorage.find(monitorId, runId);
            if (imagePath == null) return ResponseEntity.notFound().build();
            Resource image = new FileSystemResource(imagePath);
            return ResponseEntity.ok()
                    .contentType(MediaType.IMAGE_PNG)
                    .contentLength(Files.size(imagePath))
                    .cacheControl(CacheControl.noStore())
                    .header("X-Content-Type-Options", "nosniff")
                    .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"inspection.png\"")
                    .body(image);
        } catch (java.io.IOException unavailable) {
            return ResponseEntity.notFound().build();
        }
    }
}
