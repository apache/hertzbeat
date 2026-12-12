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

import com.google.gson.GsonBuilder;
import com.google.gson.JsonObject;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.FormatStyle;
import java.text.NumberFormat;
import java.util.Base64;
import java.util.Locale;
import java.util.Map;
import java.util.ResourceBundle;
import java.util.Set;
import static org.apache.hertzbeat.manager.inspection.InspectionReportProjection.array;
import static org.apache.hertzbeat.manager.inspection.InspectionReportProjection.child;
import static org.apache.hertzbeat.manager.inspection.InspectionReportProjection.text;

/** Static report: conclusions and evidence first, sanitized technical data only on demand. */
final class InspectionHtmlReport {
    static final String POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
    private final ResourceBundle words;
    private final Locale locale;
    private final StringBuilder html = new StringBuilder();

    private InspectionHtmlReport(Locale locale) {
        this.locale = locale;
        words = ResourceBundle.getBundle("inspection-report", locale,
                ResourceBundle.Control.getNoFallbackControl(ResourceBundle.Control.FORMAT_DEFAULT));
    }

    static byte[] render(JsonObject report, Map<String, byte[]> images) { return render(report, images, Locale.ENGLISH); }

    static byte[] render(JsonObject report, Map<String, byte[]> images, Locale locale) {
        return new InspectionHtmlReport(locale).document(report, images, locale).getBytes(StandardCharsets.UTF_8);
    }

    private String document(JsonObject report, Map<String, byte[]> images, Locale locale) {
        html.append("<!doctype html><html lang=\"").append(escape(locale.toLanguageTag()))
                .append("\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">")
                .append("<meta http-equiv=\"Content-Security-Policy\" content=\"").append(POLICY).append("\">")
                .append("<title>").append(label("title")).append("</title><style>")
                .append("body{font:15px/1.55 system-ui,sans-serif;margin:0;color:#182230;background:#fff}main{max-width:1100px;margin:auto;padding:24px}")
                .append("h1{font-size:25px;margin:0 0 6px}h2{font-size:19px;margin:28px 0 12px}h3{font-size:16px;margin:18px 0 6px}")
                .append("p{margin:8px 0}.muted{color:#566171}.counts{display:flex;gap:28px;padding:16px 0;border-block:1px solid #dfe3e8}")
                .append("details{border-bottom:1px solid #dfe3e8;padding:14px 0}summary{cursor:pointer;font-weight:600}.pass{color:#167044}.fail{color:#b42318}")
                .append("table{border-collapse:collapse;width:100%;margin:12px 0}th,td{text-align:left;vertical-align:top;border-bottom:1px solid #e6e8ec;padding:8px}")
                .append("pre,td,p{overflow-wrap:anywhere}pre{white-space:pre-wrap;font-size:12px}img{max-width:100%;height:auto}figure{margin:16px 0}")
                .append("@media(max-width:600px){main{padding:12px}.counts{gap:12px;flex-wrap:wrap}table{font-size:13px}}")
                .append("</style><main><h1>").append(escape(text(report, "name"))).append("</h1><p class=\"muted\">")
                .append(label("title")).append(" · ").append(time(report, "createdAt")).append("</p>");
        if (text(report, "workflowRef").contains("@draft-")) html.append("<p>").append(label("draftTrial")).append("</p>");
        JsonObject counts = child(report, "counts");
        html.append("<div class=\"counts\">");
        for (String key : new String[]{"passed", "failed", "incomplete"}) html.append("<span>").append(label(key)).append(" <strong>")
                .append(escape(text(counts, key))).append("</strong></span>");
        boolean snapshot = "REPORT_NODE_SNAPSHOT".equals(text(report, "scope"));
        String workflowStatus = text(report, "workflowStatus");
        html.append("</div><p>").append(label(snapshot ? "executionAtGeneration" : "execution")).append(": ").append(state(workflowStatus))
                .append(" · ").append(label("duration")).append(": ").append(duration(report)).append("</p>");
        String workflowError = text(report, "errorCode");
        if ("FAILED".equals(workflowStatus) && !workflowError.isBlank()
                && array(report, "checks").isEmpty() && array(report, "deliveries").isEmpty()) {
            html.append("<p class=\"fail\">").append(label("error")).append(": ").append(failure(workflowError)).append("</p>");
        }
        if (snapshot && ("RUNNING".equals(workflowStatus) || "QUEUED".equals(workflowStatus))) {
            html.append("<p class=\"muted\">").append(label("snapshotNonFinal")).append("</p>");
        }
        html.append("<h2>").append(label("checks")).append("</h2>");
        if (array(report, "checks").isEmpty()) html.append("<p>").append(label("noChecks")).append("</p>");
        // Put anomalies first while retaining stable order inside each group.
        for (boolean passed : new boolean[]{false, true}) {
            for (var element : array(report, "checks")) {
                JsonObject check = element.getAsJsonObject();
                if ("PASSED".equals(text(check, "outcome")) == passed) check(check, images, array(report, "checks").size() == 1);
            }
        }
        deliveries(report);
        JsonObject technical = new JsonObject();
        for (String key : new String[]{"schemaVersion", "runId", "workflowRef", "scope", "workflowStatus", "errorCode",
                "createdAt", "generatedAt", "durationMs"}) {
            if (report.has(key) && report.get(key).isJsonPrimitive()) technical.add(key, report.get(key));
        }
        html.append("<details><summary>").append(label("technical")).append("</summary><pre>")
                .append(escape(new GsonBuilder().setPrettyPrinting().create().toJson(technical))).append("</pre></details>");
        return html.append("</main></html>").toString();
    }

    private void check(JsonObject check, Map<String, byte[]> images, boolean single) {
        String outcome = text(check, "outcome");
        html.append("<details").append(single || !"PASSED".equals(outcome) ? " open" : "").append("><summary><span class=\"")
                .append("PASSED".equals(outcome) ? "pass" : "fail").append("\">").append(state(outcome)).append("</span> · ")
                .append(nodeTitle(check)).append(" · ").append(duration(check)).append("</summary>");
        html.append("<p><strong>").append(label("target")).append(": </strong>").append(escape(text(check, "target"))).append("</p>");
        String error = text(check, "errorCode");
        if (!error.isBlank()) {
            boolean sample = "readCheck".equals(text(check, "action")) && InspectionReportProjection.INCOMPLETE_SAMPLES.contains(error);
            String reason = sample && !words.containsKey("error." + error) ? escape(error) : failure(error);
            html.append("<p class=\"fail\">").append(label("error")).append(": ").append(reason).append("</p>");
        }
        if (check.has("expected")) html.append("<p>").append(label("expected")).append(": ").append(escape(text(check, "expected")))
                .append(" · ").append(label("observed")).append(": ").append(escape(text(check, "observed"))).append("</p>");
        if (!array(check, "steps").isEmpty()) {
            html.append("<table><thead><tr><th>").append(label("step")).append("</th><th>").append(label("expected"))
                    .append("</th><th>").append(label("result")).append("</th><th>").append(label("duration")).append("</th></tr></thead><tbody>");
            for (var element : array(check, "steps")) step(element.getAsJsonObject());
            html.append("</tbody></table>");
        }
        String image = text(check, "screenshotRef");
        if (images.containsKey(image)) html.append("<figure><figcaption>").append(label("screenshot"))
                .append("</figcaption><img alt=\"").append(label("screenshot")).append("\" src=\"data:image/png;base64,")
                .append(Base64.getEncoder().encodeToString(images.get(image))).append("\"></figure>");
        else html.append("<p class=\"muted\">").append(label(switch (text(check, "artifactStatus")) {
            case "SIZE_LIMIT" -> "imageSizeLimit";
            case "CAPTURE_FAILED" -> "imageCaptureFailed";
            case "REDACTED" -> "imageRedacted";
            default -> "imageUnavailable";
        })).append("</p>");
        html.append("</details>");
    }

    private void step(JsonObject step) {
        String status = text(step, "status");
        if ("PASSED".equals(status) && !Set.of("assert", "assertText", "assertElement", "assertRequest").contains(text(step, "type"))) {
            status = "COMPLETED";
        }
        html.append("<tr><td>").append(state(text(step, "type"))).append("</td><td>")
                .append(escape(text(step, "instruction"))).append("</td><td>").append(state(status));
        if (!text(step, "observed").isBlank()) html.append("<p>").append(label("observed")).append(": ")
                .append(escape(text(step, "observed"))).append("</p>");
        if (!text(step, "errorCode").isBlank()) html.append("<p>").append(failure(text(step, "errorCode"))).append("</p>");
        html.append("</td><td>").append(duration(step)).append("</td></tr>");
    }

    private void deliveries(JsonObject report) {
        html.append("<h2>").append(label("deliveries")).append("</h2>");
        if (array(report, "deliveries").isEmpty()) {
            html.append("<p>").append(label("noDelivery")).append("</p>");
            return;
        }
        html.append("<table><thead><tr><th>").append(label("step")).append("</th><th>").append(label("result"))
                .append("</th><th>").append(label("duration")).append("</th></tr></thead><tbody>");
        for (var element : array(report, "deliveries")) {
            JsonObject node = element.getAsJsonObject();
            html.append("<tr><td>").append(state(text(node, "action"))).append(" · ").append(nodeTitle(node))
                    .append("</td><td>").append(state(text(node, "state"))).append(" ").append(failure(text(node, "errorCode")))
                    .append("</td><td>").append(duration(node)).append("</td></tr>");
            if (!text(node, "text").isBlank()) html.append("<tr><td colspan=\"3\">").append(escape(text(node, "text"))).append("</td></tr>");
        }
        html.append("</tbody></table>");
    }

    private String label(String key) { return escape(words.getString(key)); }

    private String state(String key) { return words.containsKey("state." + key) ? label("state." + key) : label("state.UNKNOWN"); }

    private String duration(JsonObject value) {
        return value.has("durationMs") ? NumberFormat.getNumberInstance(locale).format(value.get("durationMs").getAsLong())
                + " " + label("milliseconds") : "—";
    }

    private String nodeTitle(JsonObject node) {
        String key = text(node, "titleKey");
        return !key.isBlank() && words.containsKey(key) ? label(key) : escape(text(node, "title"));
    }

    private String failure(String code) {
        return code.isBlank() ? "" : words.containsKey("error." + code) ? label("error." + code) : label("error.unknown");
    }

    private String time(JsonObject value, String key) {
        try {
            return escape(DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM).withLocale(locale).withZone(ZoneOffset.UTC)
                    .format(Instant.ofEpochMilli(value.get(key).getAsLong()))) + " UTC";
        } catch (RuntimeException missing) {
            return "—";
        }
    }

    private static String escape(String value) {
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
                .replace("\"", "&quot;").replace("'", "&#39;");
    }
}
