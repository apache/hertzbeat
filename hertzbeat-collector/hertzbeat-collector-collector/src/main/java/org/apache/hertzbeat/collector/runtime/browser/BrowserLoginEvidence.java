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

package org.apache.hertzbeat.collector.runtime.browser;

import com.google.gson.JsonObject;
import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.function.Predicate;

/** Allowlisted login diagnostics. Never accepts field values, page HTML or arbitrary model text. */
public record BrowserLoginEvidence(long startedAt, String challenge, String screenshotStatus, String screenshotRef,
                                   List<Control> controls, Network network, Long captureDurationMs) {
    /** Viewport coordinates of an observed control. */
    public record Rect(int x, int y, int width, int height) { }

    /** Safe identity of an observed control, without labels or values. */
    public record Control(String role, String ref, String type, Rect rect) { }

    /** Origin-only metadata: never stores request paths, headers, bodies or credential values. */
    public record Network(String reason, String method, String resourceType, String outcome,
                          String origin, Boolean navigation, Long firstBlockedAt, String phase) { }

    /** Revalidate optional worker fields when reading both live and historical receipts. */
    public static Network parseNetwork(JsonObject raw) {
        String reason = pick(raw, "reason", Set.of("LOGIN_NETWORK_ORIGIN_BLOCKED", "LOGIN_SENSITIVE_CONTENT",
                "LOGIN_FIELDS_INVALID", "LOGIN_FAILED"), "LOGIN_FAILED");
        String origin = null;
        try {
            String supplied = text(raw, "origin");
            URI uri = URI.create(supplied);
            if (!"LOGIN_SENSITIVE_CONTENT".equals(reason) && supplied.length() <= 300
                    && Set.of("http", "https").contains(uri.getScheme()) && uri.getHost() != null
                    && uri.getRawUserInfo() == null && uri.getRawQuery() == null && uri.getRawFragment() == null
                    && uri.getRawPath().isEmpty() && uri.getPort() >= -1 && uri.getPort() <= 65535
                    && supplied.equals(uri.getScheme() + "://" + uri.getRawAuthority())) origin = supplied;
        } catch (RuntimeException invalid) { /* Suppress malformed origins without dropping other evidence. */ }
        Boolean navigation = raw.has("navigation") && raw.get("navigation").isJsonPrimitive()
                && raw.getAsJsonPrimitive("navigation").isBoolean() ? raw.get("navigation").getAsBoolean() : null;
        Long firstBlockedAt = boundedInteger(raw, "firstBlockedAt", 1, 9007199254740991L);
        String phase = pick(raw, "phase", Set.of("login-navigation", "login-validation", "login-challenge-check",
                "login-discovery", "login-candidates", "login-selection", "login-controls", "login-credential-release",
                "login-account-fill", "login-password-fill", "login-submit", "login-success-check", "login-sanitization"), "");
        return new Network(reason, pick(raw, "method", Set.of("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"), "OTHER"),
                pick(raw, "resourceType", Set.of("document", "script", "stylesheet", "image", "font", "media", "xhr", "fetch", "ping"), "other"),
                pick(raw, "outcome", Set.of("BLOCKED_RESOURCE", "BLOCKED_LOGIN"), "BLOCKED_LOGIN"),
                origin, navigation, firstBlockedAt, phase.isEmpty() ? null : phase);
    }

    static BrowserLoginEvidence parse(JsonObject step, Path directory, String runId) {
        return parse(step, ref -> {
            if (!List.of(runId + "-login-0", runId + "-login-1").contains(ref)) return false;
            Path file = directory.resolve(ref + ".png");
            try {
                if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return false;
                long size = Files.size(file);
                return size >= 8 && size <= 2 * 1024 * 1024;
            } catch (IOException unavailable) {
                return false;
            }
        });
    }

    /** Stored evidence references an artifact published by the Manager. */
    public static BrowserLoginEvidence parseStored(JsonObject step) {
        return parse(step, ref -> ref.matches("[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\\.png"));
    }

    private static BrowserLoginEvidence parse(JsonObject step, Predicate<String> validImage) {
        if (!step.has("evidence") || !step.get("evidence").isJsonObject()) return null;
        try {
            JsonObject evidence = step.getAsJsonObject("evidence");
            long started = Math.max(0, evidence.get("startedAt").getAsLong());
            String challenge = pick(evidence, "challenge", Set.of("UNKNOWN", "DETECTED"), "UNKNOWN");
            String status = pick(evidence, "screenshotStatus", Set.of("COMPLETE", "SECRET_PHASE", "PREFILLED_FIELDS",
                    "NOT_CAPTURED", "SIZE_LIMIT", "CAPTURE_FAILED"), "NOT_CAPTURED");
            String reference = null;
            if ("COMPLETE".equals(status)) {
                String supplied = text(evidence, "screenshotRef");
                if (validImage.test(supplied)) reference = supplied;
                else status = "CAPTURE_FAILED";
            }
            List<Control> controls = new ArrayList<>();
            if (evidence.has("controls") && evidence.get("controls").isJsonArray()) {
                for (var item : evidence.getAsJsonArray("controls")) {
                    if (controls.size() >= 40 || !item.isJsonObject()) break;
                    JsonObject value = item.getAsJsonObject();
                    String role = pick(value, "role", Set.of("account", "password", "submit", "challenge"), "");
                    String ref = text(value, "ref");
                    if (role.isBlank() || !ref.matches("e[0-9]{1,2}|account|password|submit|challenge")) continue;
                    String type = pick(value, "type", Set.of("text", "email", "tel", "password", "button", "submit"), "");
                    Rect rect = null;
                    if (value.has("rect") && value.get("rect").isJsonObject()) {
                        JsonObject box = value.getAsJsonObject("rect");
                        rect = new Rect(number(box, "x"), number(box, "y"), Math.max(0, number(box, "width")), Math.max(0, number(box, "height")));
                    }
                    controls.add(new Control(role, ref, type, rect));
                }
            }
            Network network = null;
            if (evidence.has("network") && evidence.get("network").isJsonObject()) {
                JsonObject raw = evidence.getAsJsonObject("network");
                network = parseNetwork(raw);
            }
            return new BrowserLoginEvidence(started, challenge, status, reference, List.copyOf(controls), network, captureDuration(step, evidence));
        } catch (Exception invalid) { return null; }
    }

    /** Old receipts do not distinguish the action from its evidence capture. */
    public static Long captureDuration(JsonObject step, JsonObject evidence) {
        Long duration = boundedInteger(step, "durationMs", 0, 9007199254740991L);
        return duration == null ? null : boundedInteger(evidence, "captureDurationMs", 0, duration);
    }

    private static Long boundedInteger(JsonObject object, String key, long min, long max) {
        var field = object.get(key);
        if (field == null || !field.isJsonPrimitive() || !field.getAsJsonPrimitive().isNumber()) return null;
        try {
            long value = field.getAsBigDecimal().longValueExact();
            return value >= min && value <= max ? value : null;
        } catch (ArithmeticException | NumberFormatException invalid) {
            return null;
        }
    }

    private static int number(JsonObject object, String key) { return Math.clamp(object.get(key).getAsInt(), -100000, 100000); }

    private static String text(JsonObject object, String key) {
        return object.has(key) && object.get(key).isJsonPrimitive() ? object.get(key).getAsString() : "";
    }

    private static String pick(JsonObject object, String key, Set<String> allowed, String fallback) {
        String value = text(object, key);
        return allowed.contains(value) ? value : fallback;
    }
}
