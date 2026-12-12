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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertFalse;

import com.google.gson.JsonObject;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.ResourceBundle;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class InspectionReportProjectionTest {
    private static InspectionWorkflowStore.Run run() {
        String snapshot = """
                {"definitions":{"flow@1":{"graph":{"nodes":[{"id":"check","data":{"parameters":{
                "url":"https://name:password@example.com/path?token=private#private",
                "credentialRef":"never-show","steps":[{"type":"assert","target":"Welcome is visible"},
                {"type":"input","target":"Password field","value":"never-show"}]}}}]}}}}
                """;
        return new InspectionWorkflowStore.Run("run", "flow", "flow@1", "SUCCEEDED", snapshot, "{}", 30000,
                "{}", null, true, false, 1000, 1000L, 5000L);
    }

    private static InspectionActionStore.Receipt check(String state, String passed) {
        return new InspectionActionStore.Receipt("check-run", "check", "inspection", state,
                "{\"outputs\":{" + passed + "},\"browser\":{\"steps\":[{\"index\":0,\"status\":\"PASSED\",\"durationMs\":123}]}}", 1100, 4000L);
    }

    @ParameterizedTest
    @ValueSource(strings = {"MISSING", "UNAVAILABLE", "STALE", "AMBIGUOUS", "TIME_UNAVAILABLE", "NON_NUMERIC"})
    void incompleteSamplesRetainTheReasonWithoutCountingAnAssertionFailure(String state) {
        String detail = "{\"outputs\":{\"passed\":false,\"state\":\"" + state + "\",\"value\":\"\"}}";
        var receipt = new InspectionActionStore.Receipt("read", "check", "readCheck", "COMPLETED", detail, 1100, 1200L);
        var report = InspectionReportProjection.create(run(), "Example", List.of(receipt), null);
        var item = report.getAsJsonArray("checks").get(0).getAsJsonObject();
        assertEquals("COMPLETED", item.get("state").getAsString());
        assertEquals("INCOMPLETE", item.get("outcome").getAsString());
        assertEquals(state, item.get("errorCode").getAsString());
        assertEquals("", item.get("observed").getAsString());
        assertEquals(1, report.getAsJsonObject("counts").get("incomplete").getAsInt());
        assertEquals(0, report.getAsJsonObject("counts").get("failed").getAsInt());
        String key = "error." + state;
        var english = ResourceBundle.getBundle("inspection-report", Locale.ROOT);
        var chinese = ResourceBundle.getBundle("inspection-report", Locale.SIMPLIFIED_CHINESE);
        assertNotEquals(english.getString(key), chinese.getString(key), key);
        for (var labels : List.of(english, chinese)) {
            String reason = labels.getString(key);
            assertFalse(reason.isBlank(), key);
            String html = new String(InspectionHtmlReport.render(report, Map.of(), labels.getLocale()), StandardCharsets.UTF_8);
            assertTrue(html.contains(labels.getString("error") + ": " + reason + "</p>"), key);
            assertFalse(html.contains(labels.getString("error.unknown")), key);
            assertFalse(html.contains(state + "</p>"), key);
        }
    }

    @ParameterizedTest
    @CsvSource({
        "PASSED,true,PASSED", "ASSERTION_FAILED,false,FAILED", "MISSING,true,INCOMPLETE",
        "PASSED,false,INCOMPLETE", "ASSERTION_FAILED,true,INCOMPLETE", "unknown,false,INCOMPLETE"
    })
    void requiresConsistentSamplingEvidence(String sample, boolean passed, String expected) {
        String detail = "{\"outputs\":{\"passed\":" + passed + ",\"state\":\"" + sample + "\"}}";
        var receipt = new InspectionActionStore.Receipt("read", "check", "readCheck", "COMPLETED", detail, 1100, 1200L);
        var report = InspectionReportProjection.create(run(), "Example", List.of(receipt), null);
        var item = report.getAsJsonArray("checks").get(0).getAsJsonObject();
        assertEquals(expected, item.get("outcome").getAsString());
        if ("unknown".equals(sample)) assertEquals("", item.get("errorCode").getAsString());
    }

    @Test void usesFrozenExpectationsAndRecordedResultsWithoutSecretsOrInventedObservations() {
        JsonObject report = InspectionReportProjection.create(run(), "Example", List.of(check("COMPLETED", "\"passed\":true")), null);
        var item = report.getAsJsonArray("checks").get(0).getAsJsonObject();
        assertEquals("https://example.com/path", item.get("target").getAsString());
        assertEquals("PASSED", item.get("outcome").getAsString());
        assertEquals("Welcome is visible", item.getAsJsonArray("steps").get(0).getAsJsonObject().get("instruction").getAsString());
        assertEquals("NOT_RECORDED", item.getAsJsonArray("steps").get(1).getAsJsonObject().get("status").getAsString());
        assertFalse(report.toString().contains("never-show"));
        assertFalse(report.toString().contains("private"));
    }

    @Test void keepsSensitiveTextOutOfCurrentReportsSnapshotsAndTrajectory() {
        for (String sample : List.of("Authorization: Bearer REPORT_SAMPLE", "Bearer REPORT_SAMPLE",
                "token=REPORT_SAMPLE", "{\"token\":\"REPORT_SAMPLE\"}", "{\"apiKey\": \"REPORT_SAMPLE value\"}",
                "{\"pwd\":\"REPORT_SAMPLE\"}", "{\"pass\":\"REPORT_SAMPLE\"}", "{\"bearer\":\"REPORT_SAMPLE\"}",
                "{\\\"username\\\":\\\"REPORT_SAMPLE\\\"}", "user_name=REPORT_SAMPLE",
                "-----BEGIN RSA " + "PRIVATE KEY-----\nREPORT_SAMPLE\n-----END RSA PRIVATE KEY-----",
                "Authorization: Basic REPORT_SAMPLE", "cookie: id=REPORT_SAMPLE; session=REPORT_SAMPLE")) {
            var detail = new JsonObject();
            var outputs = new JsonObject();
            outputs.addProperty("text", sample);
            detail.add("outputs", outputs);
            var receipt = new InspectionActionStore.Receipt("model-run", "model", "language", "COMPLETED",
                    detail.toString(), 1100, 4000L);
            var records = List.of(receipt);
            for (var view : List.of(InspectionReportProjection.create(run(), "Example", records, null),
                    InspectionReportProjection.create(run(), "Example", records, "report-run"),
                    InspectionTrajectoryProjection.create(run(), "Example", records))) {
                assertFalse(view.toString().contains("REPORT_SAMPLE"));
                assertTrue(view.toString().contains("[redacted]"));
                String html = new String(InspectionHtmlReport.render(view, java.util.Map.of()), java.nio.charset.StandardCharsets.UTF_8);
                assertFalse(html.contains("REPORT_SAMPLE"));
            }
        }
        assertEquals("Password field", InspectionReportProjection.safeText("Password field"));
        assertEquals("Pass: 12, Fail: 0", InspectionReportProjection.safeText("Pass: 12, Fail: 0"));
        assertEquals("[redacted]", InspectionReportProjection.safeText("Pass: 12, Fail: 0, pwd=REPORT_SAMPLE"));
    }

    @Test void keepsLoginEvidenceInTrajectoryOnlyWithoutCredentialFields() {
        var receipt = new InspectionActionStore.Receipt("check-run", "check", "inspection", "COMPLETED", """
                {"outputs":{"passed":true},"browser":{"steps":[
                {"index":-2,"type":"login-discovery-visual","status":"PASSED","durationMs":120},
                {"index":-1,"type":"login","status":"PASSED","durationMs":40,"username":"never-show"},
                {"index":-3,"type":"untrusted","status":"PASSED"}]}}
                """, 1100, 4000L);
        var report = InspectionReportProjection.create(run(), "Example", List.of(receipt), null);
        var steps = report.getAsJsonArray("checks").get(0).getAsJsonObject().getAsJsonArray("steps");
        assertEquals(2, steps.size());
        var trajectory = InspectionTrajectoryProjection.create(run(), "Example", List.of(receipt));
        steps = trajectory.getAsJsonArray("checks").get(0).getAsJsonObject().getAsJsonArray("steps");
        assertEquals(4, steps.size());
        assertFalse(trajectory.toString().contains("never-show"));
        assertEquals("login-discovery-visual", steps.get(0).getAsJsonObject().get("type").getAsString());
        assertEquals(-1, steps.get(1).getAsJsonObject().get("index").getAsInt());
        assertFalse(report.toString().contains("never-show"));
    }

    @Test void generationExcludesItsOwnUnfinishedReceiptButCurrentViewShowsActualFinalState() {
        var pending = new InspectionActionStore.Receipt("report-run", "report", "report", "STARTED", "{}", 4001, null);
        var snapshot = InspectionReportProjection.create(run(), "Example", List.of(check("COMPLETED", "\"passed\":false"), pending), "report-run");
        assertEquals("REPORT_NODE_SNAPSHOT", snapshot.get("scope").getAsString());
        assertTrue(snapshot.getAsJsonArray("deliveries").isEmpty());
        assertEquals(1, snapshot.getAsJsonObject("counts").get("failed").getAsInt());
        var done = new InspectionActionStore.Receipt("report-run", "report", "report", "COMPLETED", "{}", 4001, 4500L);
        var current = InspectionReportProjection.create(run(), "Example", List.of(done), null);
        assertEquals("CURRENT_RECORDS", current.get("scope").getAsString());
        assertEquals("COMPLETED", current.getAsJsonArray("deliveries").get(0).getAsJsonObject().get("state").getAsString());
    }

    @Test void absentBusinessResultIsIncompleteEvenIfWorkflowSucceeded() {
        var report = InspectionReportProjection.create(run(), "Example", List.of(check("COMPLETED", "")), null);
        assertEquals(1, report.getAsJsonObject("counts").get("incomplete").getAsInt());
        assertEquals("[unavailable]", InspectionReportProjection.safeUrl("https://user:secret@not_a_host/path"));
    }

    @Test void projectsOptionalCaptureTimeForCurrentAndHistoricalLoginSteps() {
        for (String value : List.of("0", "10", "11", "\"hidden\"", "null")) {
            var receipt = new InspectionActionStore.Receipt("check-run", "check", "inspection", "FAILED", """
                    {"outputs":{},"browser":{"steps":[{"index":-100,"type":"login-navigation","status":"PASSED",
                    "durationMs":10,"evidence":{"startedAt":123,"captureDurationMs":%s}}]}}
                    """.formatted(value), 1100, 4000L);
            var trajectory = InspectionTrajectoryProjection.create(run(), "Example", List.of(receipt));
            var evidence = trajectory.getAsJsonArray("checks").get(0).getAsJsonObject().getAsJsonArray("steps")
                    .get(0).getAsJsonObject().getAsJsonObject("evidence");
            assertEquals(123, evidence.get("startedAt").getAsLong());
            assertEquals(List.of("0", "10").contains(value), evidence.has("captureDurationMs"));
        }
    }

    @Test void keepsOriginOnlyDiagnosticsOutOfBusinessReportsAndRejectsMalformedStoredOrigins() {
        for (String origin : List.of("https://foreign.invalid:8443", "https://foreign.invalid/path?token=never-show")) {
            var receipt = new InspectionActionStore.Receipt("check-run", "check", "inspection", "FAILED", """
                    {"outputs":{},"browser":{"steps":[{"index":-100,"type":"login-sanitization","status":"FAILED",
                    "evidence":{"startedAt":123,"network":{"reason":"LOGIN_NETWORK_ORIGIN_BLOCKED","method":"GET",
                    "resourceType":"xhr","outcome":"BLOCKED_LOGIN","origin":"%s","navigation":false,
                    "firstBlockedAt":122,"phase":"login-success-check","url":"never-show"}}}]}}
                    """.formatted(origin), 1100, 4000L);
            var trajectory = InspectionTrajectoryProjection.create(run(), "Example", List.of(receipt));
            var network = trajectory.getAsJsonArray("checks").get(0).getAsJsonObject().getAsJsonArray("steps")
                    .get(0).getAsJsonObject().getAsJsonObject("evidence").getAsJsonObject("network");
            assertEquals(!origin.contains("path"), network.has("origin"));
            assertEquals(122, network.get("firstBlockedAt").getAsLong());
            assertEquals("login-success-check", network.get("phase").getAsString());
            assertFalse(network.get("navigation").getAsBoolean());
            assertFalse(trajectory.toString().contains("never-show"));
            var report = InspectionReportProjection.create(run(), "Example", List.of(receipt), null);
            assertFalse(report.toString().contains("foreign.invalid"));
            assertFalse(report.toString().contains("firstBlockedAt"));
        }
    }

    @ParameterizedTest
    @CsvSource({
            "SECRET_PHASE, SECRET_PHASE, false", "PREFILLED_FIELDS, PREFILLED_FIELDS, false",
            "NOT_CAPTURED, NOT_CAPTURED, false", "LEGACY_UNKNOWN, NOT_CAPTURED, false",
            "COMPLETE, COMPLETE, true"
    })
    void historicalLoginImagesFollowTheirRecordedCaptureState(String stored, String expected, boolean showImage) {
        String image = "b565fbea-01d9-4f12-abd2-fa2948983dee.png";
        var receipt = new InspectionActionStore.Receipt("check-run", "check", "inspection", "FAILED", """
                {"browser":{"steps":[{"type":"login-controls","status":"FAILED","index":-100,"durationMs":4,
                "evidence":{"startedAt":123,"challenge":"LEGACY_UNKNOWN","screenshotStatus":"%s",
                "screenshotRef":"%s","controls":[{"role":"account","ref":"e1","type":"email"},
                {"role":"OLD_ROLE","ref":"old-control","type":"text"}]}}]}}
                """.formatted(stored, image), 1100, 4000L);
        var check = InspectionTrajectoryProjection.create(run(), "Example", List.of(receipt))
                .getAsJsonArray("checks").get(0).getAsJsonObject();
        var evidence = check.getAsJsonArray("steps").get(0).getAsJsonObject().getAsJsonObject("evidence");
        assertEquals(expected, evidence.get("screenshotStatus").getAsString());
        assertEquals(showImage, evidence.has("screenshotRef"));
        if (showImage) assertEquals(image, evidence.get("screenshotRef").getAsString());
        assertEquals("UNKNOWN", evidence.get("challenge").getAsString());
        assertEquals(1, evidence.getAsJsonArray("controls").size());
    }

    @Test void separateBrowserPreparationIsTrajectoryOnlyAndNotAnAssertion() {
        var receipt = new InspectionActionStore.Receipt("open-run", "open", "browserOpen", "COMPLETED", """
                {"workflowRef":"flow@1","outputs":{"passed":true},"browser":{"steps":[
                {"index":0,"type":"open","status":"PASSED","durationMs":123}]}}
                """, 1100, 1300L);
        var report = InspectionReportProjection.create(run(), "Example", List.of(receipt), null);
        assertTrue(report.getAsJsonArray("checks").isEmpty());
        assertTrue(report.getAsJsonArray("deliveries").isEmpty());
        var trajectory = InspectionTrajectoryProjection.create(run(), "Example", List.of(receipt));
        var open = trajectory.getAsJsonArray("checks").get(0).getAsJsonObject();
        assertEquals("COMPLETED", open.get("outcome").getAsString());
        assertEquals("open", open.getAsJsonArray("steps").get(0).getAsJsonObject().get("type").getAsString());
    }

    @ParameterizedTest
    @CsvSource({"browserOpen, TIMEOUT", "browserReady, CANCELLED"})
    void interruptedPreparationDoesNotAttributeUnobservedModelExecution(String action, String stage) {
        var browser = new JsonObject();
        browser.addProperty("executionMode", "REAL_MODEL");
        browser.addProperty("stage", stage);
        var detail = new JsonObject();
        detail.add("browser", browser);
        var receipt = new InspectionActionStore.Receipt("node-run", "node", action, "FAILED", detail.toString(), 1100, 1300L);
        var entry = InspectionTrajectoryProjection.create(run(), "Example", List.of(receipt))
                .getAsJsonArray("checks").get(0).getAsJsonObject();
        assertEquals(stage, entry.get("stage").getAsString());
        assertFalse(entry.has("modelRequestsUsed"));
        assertFalse(entry.has("executionMode"));
    }

    @ParameterizedTest
    @CsvSource({
            "browserOpen, REAL_MODEL, 0, REAL_BROWSER",
            "browserReady, REAL_MODEL, 0, REAL_BROWSER",
            "browserOpen, REAL_MODEL, 1, REAL_MODEL",
            "browserReady, REAL_MODEL, , REAL_MODEL",
            "browserOpen, DETERMINISTIC_TEST, 0, DETERMINISTIC_TEST",
            "browserLogin, REAL_MODEL, 0, REAL_MODEL"
    })
    void trajectoryReportsBrowserOnlyPreparationWhenZeroUsageWasObserved(
            String action, String adapter, Integer requests, String expected) {
        var browser = new JsonObject();
        browser.addProperty("executionMode", adapter);
        if (requests != null) browser.addProperty("modelRequestsUsed", requests);
        var detail = new JsonObject();
        detail.add("browser", browser);
        var receipt = new InspectionActionStore.Receipt("node-run", "node", action, "COMPLETED",
                detail.toString(), 1100, 1300L);
        var trajectory = InspectionTrajectoryProjection.create(run(), "Example", List.of(receipt));
        var entry = trajectory.getAsJsonArray("checks").get(0).getAsJsonObject();
        assertEquals(expected, entry.get("executionMode").getAsString());
    }

}
