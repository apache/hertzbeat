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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.manager.service.MonitorService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;

class BrowserInspectionArtifactControllerTest {

    @TempDir
    Path tempDir;

    @Test
    void streamsOnlyTheArtifactUnderItsOwningVisualInspectionMonitor() throws Exception {
        MonitorService monitors = monitors(Map.of(321L, Monitor.builder()
                .id(321L).app("browser-visual-inspection").build()));
        String runId = "321-0123456789abcdef0123456789abcdef";
        BrowserInspectionArtifactStorage storage = new BrowserInspectionArtifactStorage(tempDir, Path.of("artifacts"));
        Path screenshot = tempDir.resolve("artifacts").resolve("321").resolve(runId + ".png");
        Files.createDirectories(screenshot.getParent());
        Files.write(screenshot, new byte[]{(byte) 137, 80, 78, 71, 13, 10, 26, 10});
        BrowserInspectionArtifactController controller = new BrowserInspectionArtifactController(
                monitors, storage);

        var response = controller.screenshot(321L, runId);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals("image/png", response.getHeaders().getContentType().toString());
        assertTrue(response.getHeaders().getCacheControl().contains("no-store"));
        assertNotNull(response.getBody());
    }

    @Test
    void rejectsUnknownMonitorsMalformedRunIdsAndArtifactsOutsideTheMonitorDirectory() {
        MonitorService monitors = monitors(Map.of(322L, Monitor.builder().id(322L).app("api").build()));
        BrowserInspectionArtifactStorage storage = new BrowserInspectionArtifactStorage(tempDir, Path.of("artifacts"));
        BrowserInspectionArtifactController controller = new BrowserInspectionArtifactController(
                monitors, storage);

        assertEquals(HttpStatus.NOT_FOUND, controller.screenshot(322L, "../secret").getStatusCode());
        assertEquals(HttpStatus.NOT_FOUND,
                controller.screenshot(322L, "322-0123456789abcdef0123456789abcdef").getStatusCode());
        assertEquals(HttpStatus.NOT_FOUND,
                controller.screenshot(321L, "322-0123456789abcdef0123456789abcdef").getStatusCode());
    }

    private MonitorService monitors(Map<Long, Monitor> byId) {
        return (MonitorService) java.lang.reflect.Proxy.newProxyInstance(
                MonitorService.class.getClassLoader(), new Class<?>[]{MonitorService.class},
                (proxy, method, args) -> "getMonitor".equals(method.getName()) ? byId.get(args[0]) : null);
    }
}
