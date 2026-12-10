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
import java.util.Map;

/** Display aliases for old authoring seeds; saved user titles remain unchanged. */
final class InspectionNodeTitle {
    private static final Map<String, String[]> LEGACY = Map.of(
            "plan-login", new String[]{"login", "Open page", "login"},
            "plan-group", new String[]{"stepGroup", "Browser actions", "stepGroup"},
            "plan-check", new String[]{"naturalCheck", "Visual assertion", "naturalCheck"},
            "plan-condition", new String[]{"condition", "Condition", "condition"},
            "plan-report", new String[]{"report", "Pass report", "passReport"},
            "plan-fail-report", new String[]{"report", "Failure report", "failureReport"});

    private InspectionNodeTitle() { }

    static String key(JsonObject node) {
        JsonObject data = InspectionReportProjection.child(node, "data");
        if ("custom".equals(InspectionReportProjection.text(data, "titleSource"))) return "";
        String explicit = InspectionReportProjection.text(data, "titleKey");
        if (explicit.matches("inspection\\.node\\.[a-zA-Z]+")) return explicit;
        String[] legacy = LEGACY.get(InspectionReportProjection.text(node, "id"));
        String title = InspectionReportProjection.text(data, "title");
        String type = InspectionReportProjection.text(node, "type");
        if (legacy != null && type.equals(legacy[0]) && title.equals(legacy[1])) return "inspection.node." + legacy[2];
        return title.isBlank() ? "inspection.node." + type : "";
    }
}
