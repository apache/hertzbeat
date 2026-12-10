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

package org.apache.hertzbeat.manager.inspection;

import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.file.Files;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import org.springframework.stereotype.Service;

/** Read-only report views do not replace immutable run artifacts. */
@Service
public class InspectionReportService {
    private final InspectionWorkflowStore workflows;
    private final InspectionActionStore actions;

    public InspectionReportService(InspectionWorkflowStore workflows, InspectionActionStore actions) {
        this.workflows = workflows;
        this.actions = actions;
    }

    public JsonObject snapshot(String runId, String generatingNode) {
        var run = workflows.run(runId);
        String name = workflows.runVersion(run.workflowRef()).name();
        return InspectionReportProjection.create(run, name, actions.list(runId), generatingNode);
    }

    public JsonObject trajectory(String runId) {
        var run = workflows.run(runId);
        return InspectionTrajectoryProjection.create(run, workflows.runVersion(run.workflowRef()).name(), actions.list(runId));
    }

    public byte[] readable(String runId, Locale locale) {
        JsonObject report = snapshot(runId, null);
        return InspectionHtmlReport.render(report, images(runId, report), locale);
    }

    byte[] file(String runId, JsonObject report) {
        return InspectionHtmlReport.render(report, images(runId, report));
    }

    private Map<String, byte[]> images(String runId, JsonObject report) {
        var images = new LinkedHashMap<String, byte[]>();
        int total = 0;
        for (var value : InspectionReportProjection.array(report, "checks")) {
            String id = InspectionReportProjection.text(value.getAsJsonObject(), "screenshotRef");
            if (!id.endsWith(".png") || images.containsKey(id)) continue;
            try {
                byte[] bytes = Files.readAllBytes(actions.read(runId, id));
                if (total + bytes.length > 8 * 1024 * 1024) continue;
                images.put(id, bytes);
                total += bytes.length;
            } catch (IOException unavailable) { /* The renderer explicitly reports missing or expired evidence. */ }
        }
        return images;
    }
}
