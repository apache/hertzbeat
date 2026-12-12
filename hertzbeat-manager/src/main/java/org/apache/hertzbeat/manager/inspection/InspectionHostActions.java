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
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.function.BooleanSupplier;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionStep;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeRunner;
import org.apache.hertzbeat.collector.runtime.browser.BrowserSemanticSteps;
import org.apache.hertzbeat.manager.controller.BrowserInspectionArtifactStorage;
import org.apache.hertzbeat.manager.inspection.runtime.GraphonProcessDriver;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/** Finite host action set. Credentials remain in the Java/Node boundary, never in Graphon state. */
@Service
public class InspectionHostActions implements GraphonProcessDriver.ActionHandler {
    private static final Gson GSON = new Gson();
    private static final long BROWSER_CLEANUP_RESERVE_MS = 3500;
    private final InspectionWorkflowStore workflows;
    private final InspectionActionStore receipts;
    private final ModelProfileService models;
    private final BrowserInspectionArtifactStorage screenshots;
    private final ObjectProvider<InspectionLanguageAction> language;
    private final boolean testMailReceiver;
    private final InspectionReadCheck readCheck;
    private final InspectionMailDelivery mail;
    private final InspectionReportService reports;

    private InspectionBrowserFlows flows;
    private org.apache.hertzbeat.manager.inspection.domain.BrowserRunAuthorization authorization;
    private InspectionTargetNotification targetNotification;

    @org.springframework.beans.factory.annotation.Autowired
    public void setTargetNotification(InspectionTargetNotification notification) { targetNotification = notification; }

    @org.springframework.beans.factory.annotation.Autowired
    public void setAuthorization(org.apache.hertzbeat.manager.inspection.domain.BrowserRunAuthorization authorization) { this.authorization = authorization; }

    @org.springframework.beans.factory.annotation.Autowired
    public void setFlows(InspectionBrowserFlows flows) { this.flows = flows; }

    public InspectionHostActions(InspectionWorkflowStore workflows, InspectionActionStore receipts,
            ModelProfileService models, BrowserInspectionArtifactStorage screenshots,
            ObjectProvider<InspectionLanguageAction> language, InspectionReadCheck readCheck, InspectionMailDelivery mail, InspectionReportService reports,
            @Value("${hertzbeat.inspection.test-mail-receiver:false}") boolean testMailReceiver) {
        this.workflows = workflows;
        this.receipts = receipts;
        this.models = models;
        this.screenshots = screenshots;
        this.language = language;
        this.readCheck = readCheck;
        this.mail = mail;
        this.reports = reports;
        this.testMailReceiver = testMailReceiver;
    }

    @Override
    public GraphonProcessDriver.ActionResult execute(JsonObject request, BooleanSupplier cancelled) throws Exception {
        String runId = text(request, "runId");
        String nodeRun = text(request, "nodeRunId");
        String action = text(request, "action");
        var run = workflows.run(runId);
        if (!"RUNNING".equals(run.status()) || cancelled.getAsBoolean()) return failed("CANCELLED");
        JsonObject detail = new JsonObject();
        copyInvocation(request, detail);
        detail.addProperty("modelProfile", text(request, "modelProfile"));
        detail.addProperty("workflowRef", text(request, "workflowRef"));
        detail.addProperty("collector", "main-default-collector");
        if (!receipts.claim(runId, nodeRun, text(request, "nodeId"), action, detail)) return failed("ACTION_OUTCOME_UNKNOWN");
        boolean mailHandoffCompleted = false;
        try {
            JsonObject parameters = request.getAsJsonObject("parameters");
            JsonObject inputs = request.getAsJsonObject("inputs");
            JsonObject outputs = new JsonObject();
            switch (action) {
                case "browserOpen", "browserLogin", "browserReady", "browserCheck" -> {
                    String url = InspectionPublicVariables.expand(text(parameters, "url"), inputs, 2048);
                    String revision = text(request, "modelProfile");
                    var profile = revision.isBlank() ? null : models.view(revision);
                    var model = revision.isBlank() ? null : models.resolve(revision, "VISION");
                    List<BrowserInspectionStep> steps = (parameters.has("steps") ? parameters.getAsJsonArray("steps")
                            : new com.google.gson.JsonArray()).asList().stream()
                            .map(step -> expandStep(step.getAsJsonObject(), inputs)).toList();
                    long remaining = run.timeoutMs() - (System.currentTimeMillis() - run.createdAt());
                    long nodeTimeout = parameters.has("timeoutMs") ? parameters.get("timeoutMs").getAsLong() : 30_000;
                    long timeout = Math.min(120_000, Math.min(remaining - BROWSER_CLEANUP_RESERVE_MS, nodeTimeout));
                    var budget = new JsonObject();
                    budget.addProperty("runDeadline", run.createdAt() + run.timeoutMs());
                    budget.addProperty("runRemainingMs", Math.max(0, remaining));
                    budget.addProperty("nodeTimeoutMs", nodeTimeout);
                    budget.addProperty("cleanupReserveMs", BROWSER_CLEANUP_RESERVE_MS);
                    budget.addProperty("actionTimeoutMs", Math.max(0, timeout));
                    detail.add("budget", budget);
                    if (timeout < 1000) throw new IllegalArgumentException("TIMED_OUT");
                    var selected = model == null ? null : new BrowserRuntimeRunner.ModelSnapshot(model.getBaseUrl(), model.getModel(),
                            profile.modelFamily(), model.getApiKey(), revision, model.getProtocol(),
                            null, null);
                    var expanded = parameters.deepCopy();
                    expanded.addProperty("url", url);
                    expanded.add("steps", GSON.toJsonTree(steps));
                    if ("browserCheck".equals(action) && revision.isBlank()
                            && !BrowserSemanticSteps.modelFree(expanded.get("steps"))) {
                        throw new IllegalArgumentException("MODEL_PROFILE_REQUIRED");
                    }
                    var admission = authorization == null || !"browserOpen".equals(action) ? null : authorization.admission(runId,
                            run.workflowId(), text(request, "workflowRef"), text(request, "nodeId"), url);
                    BooleanSupplier modelCancelled = revision.isBlank() ? cancelled
                            : () -> cancelled.getAsBoolean() || !modelAvailable(revision);
                    String phase = action.substring("browser".length()).toLowerCase(java.util.Locale.ROOT);
                    var result = authorization == null ? flows.execute(runId, text(request, "executionScopeId"), text(request, "workflowRef"), phase,
                            expanded, selected, run.createdAt() + run.timeoutMs(), timeout, modelCancelled)
                            : flows.executeManaged(runId, text(request, "executionScopeId"), text(request, "workflowRef"), phase, expanded, selected,
                                    run.createdAt() + run.timeoutMs(), timeout, modelCancelled, admission);
                    if (model != null) model.setApiKey(null);
                    if ("browserOpen".equals(action) || "browserCheck".equals(action)) {
                        String replayProfile = org.apache.hertzbeat.collector.runtime.browser.BrowserReplayProfile.read(expanded);
                        detail.addProperty("replayProfile", replayProfile == null ? "default" : replayProfile);
                    }
                    detail.add("browser", GSON.toJsonTree(result));
                    copyLoginEvidence(runId, detail.getAsJsonObject("browser"));
                    boolean modelFree = "browserCheck".equals(action) && BrowserSemanticSteps.modelFree(expanded.get("steps"))
                            || "browserLogin".equals(action) && revision.isBlank();
                    if (modelFree ? !"REAL_BROWSER".equals(result.executionMode()) || (result.modelRequestsUsed() == null ? result.passed() : result.modelRequestsUsed() != 0)
                            : !"REAL_MODEL".equals(result.executionMode())) throw new IllegalArgumentException("REAL_MODEL_RUNTIME_REQUIRED");
                    String artifact = "";
                    if (result.screenshotAvailable() && ("browserCheck".equals(action) || !result.passed())) {
                        var file = screenshots.find(1, result.screenshotRunId());
                        if (file != null) artifact = receipts.write(runId, Files.readAllBytes(file), "png");
                    }
                    outputs.addProperty("passed", result.passed());
                    outputs.addProperty("artifactRef", artifact);
                    outputs.addProperty("durationMs", result.durationMs());
                    if (steps.stream().anyMatch(step -> "extract".equals(step.type()))) outputs.addProperty("text", result.steps().stream().filter(step -> "extract".equals(step.type()))
                            .map(org.apache.hertzbeat.collector.runtime.browser.BrowserStepResult::extractedText)
                            .filter(java.util.Objects::nonNull).reduce((first, last) -> last).orElse(""));
                    detail.add("outputs", outputs);
                    boolean businessResult = result.passed() || "BUSINESS_ASSERTION_FAILURE".equals(result.failureKind());
                    receipts.finish(runId, nodeRun, businessResult ? "COMPLETED" : "FAILED", detail);
                    return new GraphonProcessDriver.ActionResult(businessResult, outputs, result.failureKind());
                }
                case "browserClose" -> {
                    if (!flows.closeScope(runId, text(request, "executionScopeId"))) throw new IllegalArgumentException("BROWSER_CLEANUP_FAILED");
                }
                case "readCheck" -> outputs = readCheck.execute(parameters, System.currentTimeMillis());
                case "language" -> {
                    var adapter = language.getIfAvailable();
                    if (adapter == null) throw new IllegalArgumentException("LANGUAGE_ADAPTER_UNAVAILABLE");
                    String prompt = InspectionPublicVariables.expand(text(parameters, "prompt"), inputs, 8000);
                    if (prompt.isBlank() || prompt.length() > 8000) throw new IllegalArgumentException("INVALID_LANGUAGE_PROMPT");
                    if (InspectionSecretBoundary.sensitiveText(prompt)) throw InspectionWorkflowStore.error("WORKFLOW_SECRET_FIELD_NOT_ALLOWED");
                    String input = inputs == null ? "{}" : inputs.toString();
                    if (input.length() > 16_384) throw new IllegalArgumentException("LANGUAGE_INPUT_LIMIT");
                    outputs.addProperty("text", adapter.generate(text(request, "modelProfile"), prompt + "\nInput data:\n" + input, cancelled));
                }
                case "report" -> {
                    JsonObject report = reports.snapshot(runId, nodeRun);
                    String json = receipts.write(runId, report.toString().getBytes(StandardCharsets.UTF_8), "json");
                    String html = receipts.write(runId, reports.file(runId, report), "html");
                    detail.addProperty("htmlArtifactRef", html);
                    detail.addProperty("jsonArtifactRef", json);
                    outputs.addProperty("artifactRef", "html".equals(text(parameters, "format")) ? html : json);
                }
                case "save" -> {
                    String artifact = text(inputs, "artifactRef");
                    var file = receipts.read(runId, artifact);
                    outputs.addProperty("artifactRef", artifact);
                    outputs.addProperty("saved", Files.isRegularFile(file));
                }
                case "mail" -> {
                    boolean test = "test".equals(text(parameters, "delivery"));
                    if (test && !testMailReceiver) throw new IllegalArgumentException("REAL_MAIL_DELIVERY_NOT_ENABLED");
                    String artifact = text(inputs, "artifactRef");
                    var file = receipts.read(runId, artifact);
                    long receiver = parameters.has("receiverId") ? parameters.get("receiverId").getAsLong() : 0;
                    var delivery = mail.deliver(test, receiver, runId + "." + nodeRun, file, cancelled);
                    mailHandoffCompleted = !"FAILED".equals(delivery.state());
                    detail.add("delivery", GSON.toJsonTree(delivery));
                    detail.addProperty("receiverId", receiver);
                    outputs.addProperty("receiptRef", receipts.write(runId, GSON.toJson(delivery).getBytes(StandardCharsets.UTF_8), "json"));
                    outputs.addProperty("delivery", delivery.state());
                    detail.add("outputs", outputs);
                    boolean accepted = "ACCEPTED".equals(delivery.state());
                    receipts.finish(runId, nodeRun, accepted ? "COMPLETED" : delivery.state(), detail);
                    return new GraphonProcessDriver.ActionResult(accepted, outputs, delivery.errorCode());
                }
                default -> throw new IllegalArgumentException("ACTION_ADAPTER_UNAVAILABLE");
            }
            detail.add("outputs", outputs);
            receipts.finish(runId, nodeRun, "COMPLETED", detail);
            return new GraphonProcessDriver.ActionResult(true, outputs, null);
        } catch (Exception failure) {
            String code = mailHandoffCompleted ? "MAIL_OUTCOME_UNKNOWN" : safeCode(failure);
            detail.addProperty("errorCode", code);
            receipts.finish(runId, nodeRun, mailHandoffCompleted || cancelled.getAsBoolean() ? "UNKNOWN" : "FAILED", detail);
            return failed(code);
        }
    }

    @Override
    public void settle(String runId) { receipts.settle(runId); }

    @Override
    public void settle(String runId, String rootStatus) { receipts.settle(runId, rootStatus); }

    @Override
    public void invocation(JsonObject frame) {
        var detail = new JsonObject();
        copyInvocation(frame, detail);
        detail.addProperty("workflowRef", text(frame, "workflowRef"));
        detail.addProperty("callType", text(frame, "callType"));
        detail.addProperty("callerNodeId", text(frame, "callerNodeId"));
        detail.addProperty("outcome", text(frame, "outcome"));
        String run = text(frame, "runId");
        String receipt = "invocation-" + text(frame, "invocationId");
        if ("STARTED".equals(text(frame, "state"))) {
            if (!receipts.claim(run, receipt, text(frame, "callerNodeId"), "control", detail)) {
                throw new IllegalArgumentException("INVOCATION_IDENTITY_INVALID");
            }
        } else receipts.finish(run, receipt, text(frame, "state"), detail);
    }

    private static void copyInvocation(JsonObject source, JsonObject target) {
        for (String key : java.util.List.of("invocationId", "parentInvocationId", "executionScopeId")) {
            if (source.has(key)) target.addProperty(key, text(source, key));
        }
    }

    @Override public boolean release(String runId) { return flows == null || flows.close(runId); }

    @Override public void terminal(String runId, String status, String errorCode) {
        if (targetNotification != null) targetNotification.terminal(runId, status, errorCode);
    }

    public void recoverInterrupted() { receipts.recoverInterrupted(); }

    private boolean modelAvailable(String revision) {
        try {
            return !models.view(revision).credentialRevoked();
        } catch (RuntimeException unavailable) {
            return false;
        }
    }

    private static BrowserInspectionStep expandStep(JsonObject step, JsonObject inputs) {
        BrowserSemanticSteps.parse(step, false);
        var expanded = step.deepCopy();
        for (String field : List.of("target", "value", "navigation")) {
            if (expanded.has(field)) expanded.addProperty(field, InspectionPublicVariables.expand(
                    expanded.get(field).getAsString(), inputs, "navigation".equals(field) ? 2048 : 1000));
        }
        for (String field : List.of("locator", "destination")) {
            if (!expanded.has(field)) continue;
            var locator = expanded.getAsJsonObject(field);
            locator.addProperty("name", InspectionPublicVariables.expand(locator.get("name").getAsString(), inputs, 200));
            if (locator.has("frames")) {
                for (var frame : locator.getAsJsonArray("frames")) {
                    var value = frame.getAsJsonObject();
                    value.addProperty("name", InspectionPublicVariables.expand(value.get("name").getAsString(), inputs, 200));
                }
            }
        }
        return BrowserSemanticSteps.parse(expanded, false);
    }

    private static GraphonProcessDriver.ActionResult failed(String code) {
        return new GraphonProcessDriver.ActionResult(false, new JsonObject(), code);
    }

    private static String safeCode(Exception failure) {
        String message = failure.getMessage();
        return message != null && message.matches("[A-Z][A-Z0-9_]{1,80}") ? message : "HOST_ACTION_FAILED";
    }

    private static String text(JsonObject value, String key) {
        return value != null && value.has(key) && value.get(key).isJsonPrimitive() ? value.get(key).getAsString() : "";
    }

    private void copyLoginEvidence(String runId, JsonObject browserResult) {
        var copied = new java.util.HashMap<String, String>();
        for (var value : InspectionReportProjection.array(browserResult, "steps")) {
            JsonObject evidence = InspectionReportProjection.child(value.getAsJsonObject(), "evidence");
            String ref = InspectionReportProjection.text(evidence, "screenshotRef");
            if (ref.isBlank()) continue;
            try {
                if (!copied.containsKey(ref) && copied.size() < 2) {
                    var file = screenshots.find(1, ref);
                    if (file != null) copied.put(ref, receipts.write(runId, Files.readAllBytes(file), "png"));
                }
                if (copied.containsKey(ref)) evidence.addProperty("screenshotRef", copied.get(ref));
                else {
                    evidence.remove("screenshotRef");
                    evidence.addProperty("screenshotStatus", "CAPTURE_FAILED");
                }
            } catch (IOException unavailable) {
                evidence.remove("screenshotRef");
                evidence.addProperty("screenshotStatus", "CAPTURE_FAILED");
            }
        }
    }

}
