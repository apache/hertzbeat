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

import static org.apache.hertzbeat.manager.inspection.InspectionReportProjection.array;
import static org.apache.hertzbeat.manager.inspection.InspectionReportProjection.child;
import static org.apache.hertzbeat.manager.inspection.InspectionReportProjection.object;
import static org.apache.hertzbeat.manager.inspection.InspectionReportProjection.safeText;
import static org.apache.hertzbeat.manager.inspection.InspectionReportProjection.text;

import com.google.gson.Gson;
import org.apache.hertzbeat.collector.runtime.browser.BrowserLoginEvidence;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.util.List;
import java.util.Set;


/** Operational login evidence is a separate view, never added to business report artifacts. */
final class InspectionTrajectoryProjection {
    private static final Gson GSON = new Gson();
    private static final Set<String> TYPES = Set.of("login-navigation", "login-challenge-check", "login-candidates", "login-selection",
            "login-discovery", "login-validation", "login-controls", "login-credential-release", "login-account-fill",
            "login-password-fill", "login-submit", "login-sanitization", "login-success-check", "login", "login-discovery-dom", "login-discovery-visual", "session-reuse", "open", "ready");

    private InspectionTrajectoryProjection() { }

    static JsonObject create(InspectionWorkflowStore.Run run, String name, List<InspectionActionStore.Receipt> receipts) {
        JsonObject view = InspectionReportProjection.create(run, name, receipts, null);
        view.addProperty("format", "HERTZBEAT_TRAJECTORY");
        var snapshot = object(run.snapshotJson());
        for (var receipt : receipts) {
            var detail = object(receipt.detailJson());
            if (InspectionReportProjection.isInvocationLifecycle(receipt, detail)) {
                var lifecycle = InspectionReportProjection.base(receipt, text(detail, "workflowRef"));
                lifecycle.addProperty("title", "");
                lifecycle.addProperty("errorCode", safeText(text(detail, "errorCode")));
                array(view, "deliveries").add(lifecycle);
                continue;
            }
            if (!Set.of("browserOpen", "browserLogin", "browserReady").contains(receipt.action())) continue;
            String reference = text(detail, "workflowRef");
            var item = InspectionReportProjection.base(receipt, reference);
            var node = InspectionReportProjection.editorNode(snapshot, reference, receipt.nodeId());
            item.addProperty("title", safeText(text(child(node, "data"), "title")));
            item.addProperty("titleKey", InspectionNodeTitle.key(node));
            InspectionReportProjection.check(item, receipt, detail, InspectionReportProjection.parameters(snapshot, reference, receipt.nodeId()));
            // Older workers report their configured adapter even for navigation and readiness.
            if (Set.of("browserOpen", "browserReady").contains(receipt.action()) && "REAL_MODEL".equals(text(item, "executionMode"))) {
                if (new JsonPrimitive(0).equals(item.get("modelRequestsUsed"))) {
                    item.addProperty("executionMode", "REAL_BROWSER");
                } else if (!item.has("modelRequestsUsed") && Set.of("TIMEOUT", "CANCELLED").contains(text(item, "stage"))) {
                    // A stopped worker can leave only the Collector's adapter setting.
                    item.remove("executionMode");
                }
            }
            item.addProperty("outcome", receipt.state());
            array(view, "checks").add(item);
        }
        for (var element : array(view, "checks")) {
            JsonObject entry = element.getAsJsonObject();
            var receipt = receipts.stream().filter(item -> item.nodeRunId().equals(text(entry, "nodeRunId"))).findFirst();
            if (receipt.isEmpty()) continue;
            JsonArray recorded = array(child(object(receipt.get().detailJson()), "browser"), "steps");
            boolean detailed = java.util.stream.StreamSupport.stream(recorded.spliterator(), false)
                    .anyMatch(item -> item.isJsonObject() && item.getAsJsonObject().has("evidence"));
            JsonArray steps = new JsonArray();
            for (var item : recorded) {
                JsonObject actual = item.getAsJsonObject();
                if (!TYPES.contains(text(actual, "type"))) continue;
                if (detailed && Set.of("login", "login-discovery-dom", "login-discovery-visual").contains(text(actual, "type"))) continue;
                JsonObject step = new JsonObject();
                for (String key : List.of("index", "type", "status", "durationMs")) if (actual.has(key)) step.add(key, actual.get(key));
                step.addProperty("instruction", "");
                step.addProperty("observed", "");
                step.addProperty("errorCode", safeText(text(actual, "failureKind")));
                var evidence = BrowserLoginEvidence.parseStored(actual);
                if (evidence != null) step.add("evidence", GSON.toJsonTree(evidence));
                steps.add(step);
            }
            steps.addAll(array(entry, "steps"));
            entry.add("steps", steps);
        }
        return view;
    }
}
