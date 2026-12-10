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

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import java.util.HashSet;
import org.apache.hertzbeat.alert.util.CryptoUtils;
import org.apache.hertzbeat.manager.inspection.domain.BrowserRunAuthorization;
import org.springframework.stereotype.Service;

/** Stops never advance the graph; unattended target failures reuse only already configured result receivers. */
@Service
public final class InspectionTargetNotification {
    private static final Gson JSON = new Gson();
    private final BrowserRunAuthorization authorization;
    private final InspectionWorkflowStore workflows;
    private final InspectionActionStore actions;
    private final InspectionReportService reports;
    private final InspectionMailDelivery mail;

    public InspectionTargetNotification(BrowserRunAuthorization authorization, InspectionWorkflowStore workflows, InspectionActionStore actions,
                                        InspectionReportService reports, InspectionMailDelivery mail) {
        this.authorization = authorization;
        this.workflows = workflows;
        this.actions = actions;
        this.reports = reports;
        this.mail = mail;
    }

    public void terminal(String runId, String status, String errorCode) {
        if (!"FAILED".equals(status) || errorCode == null || !errorCode.matches("BROWSER_TARGET_[A-Z_]{1,64}")) return;
        try {
            if (!"UNATTENDED".equals(authorization.manifest(runId).executionMode())) return;
            var run = workflows.run(runId);
            var snapshot = InspectionWorkflowStore.object(run.snapshotJson());
            var receivers = new HashSet<String>();
            for (var definition : snapshot.getAsJsonObject("definitions").entrySet()) {
                for (var item : definition.getValue().getAsJsonObject().getAsJsonObject("graph").getAsJsonArray("nodes")) {
                    var data = item.getAsJsonObject().getAsJsonObject("data");
                    if (!"hb.action".equals(text(data, "type")) || !"mail".equals(text(data, "action"))) continue;
                    var parameters = data.getAsJsonObject("parameters");
                    boolean test = "test".equals(text(parameters, "delivery"));
                    long receiver = parameters.has("receiverId") ? parameters.get("receiverId").getAsLong() : 0;
                    if (!test && receiver <= 0 || receivers.size() >= 16 || !receivers.add(test + ":" + receiver)) continue;
                    deliver(runId, errorCode, test, receiver);
                }
            }
        } catch (RuntimeException unavailable) {
            // The durable failed run remains the source of truth; a terminal hook cannot rewrite its execution result or retry delivery.
        }
    }

    private void deliver(String runId, String errorCode, boolean test, long receiver) {
        String identity = "target-result-" + CryptoUtils.sha256Hex(test + ":" + receiver).substring(0, 24);
        var detail = new JsonObject();
        detail.addProperty("errorCode", errorCode);
        detail.addProperty("receiverId", receiver);
        detail.addProperty("terminalNotification", true);
        if (!actions.claim(runId, identity, identity, "mail", detail)) return;
        boolean attempted = false;
        try {
            var report = reports.snapshot(runId, null);
            String artifact = actions.write(runId, reports.file(runId, report), "html");
            detail.addProperty("htmlArtifactRef", artifact);
            attempted = true;
            var delivery = mail.deliver(test, receiver, runId + "." + identity, actions.read(runId, artifact), () -> false);
            detail.add("delivery", JSON.toJsonTree(delivery));
            actions.finish(runId, identity, "ACCEPTED".equals(delivery.state()) ? "COMPLETED" : delivery.state(), detail);
        } catch (Exception unavailable) {
            detail.addProperty("errorCode", attempted ? "MAIL_OUTCOME_UNKNOWN" : "REPORT_UNAVAILABLE");
            actions.finish(runId, identity, attempted ? "UNKNOWN" : "FAILED", detail);
        }
    }

    private static String text(JsonObject object, String key) {
        return object != null && object.has(key) && object.get(key).isJsonPrimitive() ? object.get(key).getAsString() : "";
    }
}
