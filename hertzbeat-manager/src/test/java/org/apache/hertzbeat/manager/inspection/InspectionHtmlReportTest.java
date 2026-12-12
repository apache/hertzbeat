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

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;

import com.google.gson.JsonObject;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.ResourceBundle;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class InspectionHtmlReportTest {
    @Test void snapshotStatusExplainsGenerationWithoutChangingRecordedState() {
        for (Locale locale : new Locale[]{Locale.US, Locale.SIMPLIFIED_CHINESE}) {
            var labels = ResourceBundle.getBundle("inspection-report", locale,
                    ResourceBundle.Control.getNoFallbackControl(ResourceBundle.Control.FORMAT_DEFAULT));
            for (String scope : new String[]{"REPORT_NODE_SNAPSHOT", "CURRENT_RECORDS", "UNKNOWN", ""}) {
                for (String status : new String[]{"RUNNING", "QUEUED", "SUCCEEDED", "FAILED", "CANCELLED", "UNKNOWN", ""}) {
                    var report = new JsonObject();
                    if (!scope.isEmpty()) report.addProperty("scope", scope);
                    if (!status.isEmpty()) report.addProperty("workflowStatus", status);
                    report.addProperty("name", "<script>alert('unsafe')</script>");
                    var original = report.deepCopy();
                    String html = new String(InspectionHtmlReport.render(report, Map.of(), locale), StandardCharsets.UTF_8);
                    boolean snapshot = "REPORT_NODE_SNAPSHOT".equals(scope);
                    assertEquals(snapshot, html.contains(labels.getString("executionAtGeneration")), scope + "/" + status);
                    assertEquals(snapshot && ("RUNNING".equals(status) || "QUEUED".equals(status)),
                            html.contains(labels.getString("snapshotNonFinal")), scope + "/" + status);
                    assertTrue(html.contains(labels.getString(snapshot ? "executionAtGeneration" : "execution") + ": "));
                    assertFalse(html.contains("<script>"));
                    assertTrue(html.contains("&lt;script&gt;"));
                    assertEquals(original, report, "Rendering must not rewrite source status or metadata");
                }
            }
        }
    }

    @Test void recordedBrowserActionsHaveLocalizedTypesWithoutChangingTheirOutcomes() {
        var types = new String[]{"navigate", "select", "check", "scroll", "key", "drag", "dragdrop",
                "assert", "assertText", "assertElement", "assertRequest"};
        for (Locale locale : new Locale[]{Locale.US, Locale.SIMPLIFIED_CHINESE}) {
            var labels = ResourceBundle.getBundle("inspection-report", locale,
                    ResourceBundle.Control.getNoFallbackControl(ResourceBundle.Control.FORMAT_DEFAULT));
            var report = com.google.gson.JsonParser.parseString("""
                    {"workflowStatus":"SUCCEEDED","checks":[{"outcome":"PASSED","steps":[]}]}
                    """).getAsJsonObject();
            var steps = report.getAsJsonArray("checks").get(0).getAsJsonObject().getAsJsonArray("steps");
            for (String type : types) {
                var step = new JsonObject();
                step.addProperty("type", type);
                step.addProperty("status", "PASSED");
                step.addProperty("instruction", "Known action " + type);
                steps.add(step);
            }
            var unknown = new JsonObject();
            unknown.addProperty("type", "unsupported-action");
            unknown.addProperty("status", "UNKNOWN");
            unknown.addProperty("instruction", "Unknown action");
            steps.add(unknown);
            String html = new String(InspectionHtmlReport.render(report, Map.of(), locale), StandardCharsets.UTF_8);
            for (String type : types) {
                assertTrue(labels.containsKey("state." + type), type);
                assertTrue(html.contains("<td>" + labels.getString("state." + type) + "</td>"), type);
                String status = type.startsWith("assert") ? "state.PASSED" : "state.COMPLETED";
                assertTrue(html.contains("Known action " + type + "</td><td>" + labels.getString(status)), type);
            }
            assertTrue(html.contains("<td>" + labels.getString("state.UNKNOWN") + "</td><td>Unknown action</td><td>"
                    + labels.getString("state.UNKNOWN")));
        }
    }

    @Test void browserBoundaryFailuresHaveSpecificLocalizedMessages() {
        for (Locale locale : new Locale[]{Locale.US, Locale.SIMPLIFIED_CHINESE}) {
            var labels = ResourceBundle.getBundle("inspection-report", locale,
                    ResourceBundle.Control.getNoFallbackControl(ResourceBundle.Control.FORMAT_DEFAULT));
            for (String code : new String[]{"FRAME_ORIGIN_NOT_ALLOWED", "NAVIGATION_ORIGIN_NOT_ALLOWED", "UNSUPPORTED_POPUP"}) {
                var report = com.google.gson.JsonParser.parseString(
                        "{\"checks\":[{\"outcome\":\"INCOMPLETE\",\"errorCode\":\"" + code + "\"}]}").getAsJsonObject();
                String html = new String(InspectionHtmlReport.render(report, Map.of(), locale), StandardCharsets.UTF_8);
                assertTrue(html.contains(labels.getString("error." + code)));
                assertFalse(html.contains(labels.getString("error.unknown")));
            }
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"en-US", "zh-CN"})
    void showsLocalizedWorkflowFailureBeforeAnyActionRuns(String language) {
        String code = "MODEL_CAPABILITY_OR_REVISION_UNAVAILABLE";
        var run = new InspectionWorkflowStore.Run("run", "flow", "flow@1", "FAILED", "{}", "{}", 5000,
                "{}", code, true, false, 1000, null, 1100L);
        var report = InspectionReportProjection.create(run, "Example", List.of(), null);
        assertEquals(code, report.get("errorCode").getAsString());
        assertTrue(report.getAsJsonArray("checks").isEmpty());
        assertTrue(report.getAsJsonArray("deliveries").isEmpty());
        var locale = Locale.forLanguageTag(language);
        var labels = ResourceBundle.getBundle("inspection-report", locale,
                ResourceBundle.Control.getNoFallbackControl(ResourceBundle.Control.FORMAT_DEFAULT));
        String html = new String(InspectionHtmlReport.render(report, Map.of(), locale), StandardCharsets.UTF_8);
        int technical = html.indexOf("<summary>" + labels.getString("technical") + "</summary>");
        assertTrue(technical > 0);
        String body = html.substring(0, technical);
        assertTrue(body.contains(labels.getString("error." + code)), language);
        assertFalse(body.contains(labels.getString("error.unknown")));
        assertFalse(body.contains(code));
    }

    @Test void modelCapabilityOrRevisionErrorHasSpecificLocalizedMessage() {
        String code = "MODEL_CAPABILITY_OR_REVISION_UNAVAILABLE";
        var report = com.google.gson.JsonParser.parseString("""
                {"workflowStatus":"FAILED","deliveries":[{"action":"language","state":"FAILED","errorCode":"%s"}]}
                """.formatted(code)).getAsJsonObject();
        String key = "error." + code;
        var english = ResourceBundle.getBundle("inspection-report", Locale.ROOT);
        var chinese = ResourceBundle.getBundle("inspection-report", Locale.SIMPLIFIED_CHINESE);
        assertNotEquals(english.getString(key), chinese.getString(key), key);
        for (var labels : new ResourceBundle[]{english, chinese}) {
            String reason = labels.getString(key);
            assertFalse(reason.isBlank());
            String html = new String(InspectionHtmlReport.render(report, Map.of(), labels.getLocale()), StandardCharsets.UTF_8);
            assertTrue(html.contains(labels.getString("state.FAILED") + " " + reason + "</td>"));
            assertFalse(html.contains(labels.getString("error.unknown")));
            assertFalse(html.contains(code));
        }
    }

    @Test void actionSuccessAndBusinessAssertionFailureHaveDifferentLabels() {
        var report = com.google.gson.JsonParser.parseString("""
                {"checks":[{"outcome":"FAILED","errorCode":"BUSINESS_ASSERTION_FAILURE","steps":[
                  {"type":"tap","status":"PASSED","instruction":"Run check","durationMs":10},
                  {"type":"assert","status":"FAILED","errorCode":"BUSINESS_ASSERTION_FAILURE"}
                ]}]}
                """).getAsJsonObject();
        String html = new String(InspectionHtmlReport.render(report, Map.of(), Locale.US), StandardCharsets.UTF_8);
        assertTrue(html.contains("Run check</td><td>Completed"));
        assertTrue(html.contains("Assertion failed"));
        assertFalse(html.contains("Execution failed"));
    }

    @Test void sessionReuseIsAnAuthenticationStepNotAnUnknownOutcome() {
        var report = com.google.gson.JsonParser.parseString("""
                {"workflowStatus":"COMPLETED","checks":[{"outcome":"PASSED","steps":[{"type":"session-reuse","status":"PASSED","durationMs":10}]}]}
                """).getAsJsonObject();
        String html = new String(InspectionHtmlReport.render(report, Map.of(), Locale.US), StandardCharsets.UTF_8);
        assertTrue(html.contains("Reuse session</td>"));
        assertFalse(html.contains("Outcome unknown"));
    }

    @Test void runtimeCancellationUsesTheCancellationLabel() {
        var report = com.google.gson.JsonParser.parseString("""
                {"checks":[{"outcome":"INCOMPLETE","errorCode":"RUNTIME_CANCELLED"}]}
                """).getAsJsonObject();
        String html = new String(InspectionHtmlReport.render(report, Map.of(), Locale.US), StandardCharsets.UTF_8);
        assertTrue(html.contains("Execution cancelled"));
        assertFalse(html.contains("Execution failed"));
    }

    @Test void selectedLanguageDoesNotFallBackToTheServerLocale() {
        Locale original = Locale.getDefault();
        try {
            Locale.setDefault(Locale.SIMPLIFIED_CHINESE);
            var report = new JsonObject();
            report.addProperty("name", "User supplied name");
            String english = new String(InspectionHtmlReport.render(report, Map.of(), Locale.US), StandardCharsets.UTF_8);
            String chinese = new String(InspectionHtmlReport.render(report, Map.of(), Locale.SIMPLIFIED_CHINESE), StandardCharsets.UTF_8);
            var zh = ResourceBundle.getBundle("inspection-report", Locale.SIMPLIFIED_CHINESE);
            assertTrue(english.contains("Inspection results"));
            assertFalse(english.contains(zh.getString("checks")));
            assertTrue(chinese.contains(zh.getString("checks")));
            assertTrue(chinese.contains("User supplied name"));
        } finally {
            Locale.setDefault(original);
        }
    }

    @Test void reportEscapesUntrustedTextAndIsSelfContained() {
        var data = new JsonObject();
        data.addProperty("runId", "synthetic");
        data.addProperty("name", "</pre><script>alert('x')</script>&\"");
        var check = new JsonObject();
        check.addProperty("screenshotRef", "synthetic.png");
        check.addProperty("outcome", "PASSED");
        var checks = new com.google.gson.JsonArray();
        checks.add(check);
        data.add("checks", checks);
        String html = new String(InspectionHtmlReport.render(data, Map.of("synthetic.png", new byte[]{1, 2, 3})), StandardCharsets.UTF_8);
        assertTrue(html.contains("&lt;script&gt;"));
        assertFalse(html.contains("<script"));
        assertFalse(html.contains("https://"));
        assertTrue(html.contains("data:image/png;base64,AQID"));
        assertTrue(html.contains("default-src 'none'"));
        assertFalse(html.contains("Current report view from"));
        assertFalse(html.contains("Target and instructions come from"));
        assertFalse(html.contains("Only recorded step outcomes"));
        assertFalse(html.contains("Report generation, saving and delivery are separate"));
        var labels = ResourceBundle.getBundle("inspection-report", Locale.ENGLISH,
                ResourceBundle.Control.getNoFallbackControl(ResourceBundle.Control.FORMAT_DEFAULT));
        assertTrue(html.contains(labels.getString("checks")));
        assertTrue(html.contains(labels.getString("deliveries")));
        assertEquals(1, html.split("<p class=\"muted\">", -1).length - 1);
    }
}
