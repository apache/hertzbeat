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

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import java.net.URI;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Pattern;

/** Shared finite semantic-step validation for storage, Collector transport and worker requests. */
public final class BrowserSemanticSteps {
    private static final Gson JSON = new Gson();
    private static final Set<String> BROWSER_ASSERTIONS = Set.of("assertText", "assertElement", "assertRequest");
    private static final Set<String> FIELDS = Set.of("type", "target", "value", "locator", "navigation", "checked",
            "x", "y", "dx", "dy", "destination", "key", "sourceOrigin", "navigationOrigin");
    private static final Pattern PRIVATE = Pattern.compile(
            "password|passwd|pwd|secret|token|api.?key|credential|user.?name|e.?mail|account|verification|one.?time|otp|authorization",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern PARAMETERIZED_URL = Pattern.compile("(?:https?://|//|(?:^|[\\s\"'(])/)[^\\s\"'<>]*[?#]", Pattern.CASE_INSENSITIVE);
    private static final Pattern ASCII_ESCAPE = Pattern.compile("%([0-7][0-9a-f])", Pattern.CASE_INSENSITIVE);
    private static final Pattern ENCODED_DOT_SEGMENT = Pattern.compile("(?:^|/)(?:\\.|%2e){1,2}(?:/|$)", Pattern.CASE_INSENSITIVE);

    private static final Pattern PUBLIC_ROUTE_SUFFIX = Pattern.compile("(?:\\?([^#]+))?(?:#(?:/([^?#]+)(?:\\?([^#]+))?)?)?");
    private static final Set<String> PUBLIC_VIEWS = Set.of("dashboard", "overview", "list", "details", "metrics", "logs", "traces", "services");
    private static final Set<String> PUBLIC_ENVIRONMENTS = Set.of("dev", "development", "test", "qa", "stage", "staging", "prod", "production");
    private static final Pattern PAGE_NUMBER = Pattern.compile("[1-9][0-9]{0,3}");
    private static final Pattern PRIVATE_ROUTE = Pattern.compile(
            "(?:^|[./_-])(?:login|signin|sign-in|sign_in|auth|authorize|oauth|sso|callback|logout|password|otp)(?:[./_-]|$)",
            Pattern.CASE_INSENSITIVE);

    private BrowserSemanticSteps() { }

    public static BrowserInspectionStep parse(JsonObject value, boolean recorded) {
        if (!FIELDS.containsAll(value.keySet())) throw invalid();
        String type = text(value, "type", true);
        String target = text(value, "target", true);
        if (BROWSER_ASSERTIONS.contains(type)) {
            boolean matchStatus = "assertRequest".equals(type) && value.has("value");
            var keys = matchStatus ? Set.of("type", "target", "value") : Set.of("type", "target");
            if (recorded || !value.keySet().equals(keys) || target.isBlank() || target.length() > 500
                    || target.chars().anyMatch(c -> c < 32 || c == 127 || c == 0x2028 || c == 0x2029)) throw invalid();
            String trimmed = target.strip();
            if ("assertRequest".equals(type) && (!trimmed.startsWith("/") || trimmed.startsWith("//")
                    || trimmed.chars().anyMatch(c -> Character.isWhitespace(c) || Character.isSpaceChar(c)
                    || c == '?' || c == '#' || c == '\\'))) throw invalid();
            String status = matchStatus ? text(value, "value", true) : null;
            if (status != null && !status.matches("[1-5][0-9]{2}")) throw invalid();
            return new BrowserInspectionStep(type, trimmed, status);
        }
        String input = text(value, "value", false);
        String navigation = text(value, "navigation", false);
        String sourceOrigin = text(value, "sourceOrigin", false);
        String navigationOrigin = text(value, "navigationOrigin", false);
        if (sourceOrigin != null) BrowserRecordingOrigin.require(sourceOrigin);
        if (navigationOrigin != null) {
            BrowserRecordingOrigin.require(navigationOrigin);
            if (sourceOrigin == null || !("navigate".equals(type)
                    || Set.of("tap", "key").contains(type) && navigation != null)) throw invalid();
        }
        boolean semantic = value.has("locator") || value.has("navigation") || "navigate".equals(type);
        if ((recorded || semantic) && (!"navigate".equals(type) && containsParameterizedUrl(target) || input != null && containsParameterizedUrl(input))) throw invalid();
        if (!semantic) {
            fields(value, "type", "target", "value");
            if (sourceOrigin != null || navigationOrigin != null) throw invalid();
            if (target.isBlank() || target.length() > (recorded ? 200 : 500)
                    || recorded && target.chars().anyMatch(character -> character < 32)
                    || (recorded ? !"tap".equals(type) : !Set.of("tap", "wait", "input", "assert", "extract").contains(type))
                    || ("input".equals(type) ? input == null || input.isEmpty() || input.length() > 500 : input != null)) throw invalid();
            return new BrowserInspectionStep(type, target, input);
        }
        if ("navigate".equals(type)) {
            fields(value, "type", "target");
            return new BrowserInspectionStep(type, path(target), null, null, null, null, null, null, null, null, null, null, sourceOrigin, navigationOrigin);
        }
        switch (type) {
            case "tap" -> fields(value, "type", "target", "locator", "navigation");
            case "input", "select" -> fields(value, "type", "target", "locator", "value");
            case "check" -> fields(value, "type", "target", "locator", "checked");
            case "scroll" -> fields(value, "type", "target", "locator", "x", "y");
            case "key" -> fields(value, "type", "target", "locator", "key", "navigation");
            case "drag" -> fields(value, "type", "target", "locator", "dx", "dy");
            case "dragdrop" -> fields(value, "type", "target", "locator", "destination");
            default -> throw invalid();
        }
        if (!value.has("locator") || !value.get("locator").isJsonObject()) throw invalid();
        var locator = locator(value.getAsJsonObject("locator"));
        if (!target.equals(locator.name())) throw invalid();
        if (Set.of("input", "select").contains(type)
                && ("input".equals(type) && "role".equals(locator.kind())
                || PRIVATE.matcher(target).find() || input == null || input.length() > 500)) throw invalid();
        Boolean checked = "check".equals(type) ? checked(value) : null;
        Double x = "scroll".equals(type) ? number(value, "x", 1_000_000, true) : null;
        Double y = "scroll".equals(type) ? number(value, "y", 1_000_000, true) : null;
        Double dx = "drag".equals(type) ? number(value, "dx", 4096, false) : null;
        Double dy = "drag".equals(type) ? number(value, "dy", 4096, false) : null;
        String key = "key".equals(type) ? text(value, "key", true) : null;
        if (key != null && !"Enter".equals(key)) throw invalid();
        BrowserInspectionStep.Locator destination = null;
        if ("dragdrop".equals(type)) {
            if (!value.has("destination") || !value.get("destination").isJsonObject()) throw invalid();
            destination = locator(value.getAsJsonObject("destination"));
        }
        return new BrowserInspectionStep(type, target, input, locator, navigation == null ? null : path(navigation),
                checked, x, y, dx, dy, destination, key, sourceOrigin, navigationOrigin);
    }

    /** Finite recorded operations and explicit browser assertions can execute without inference. */
    public static boolean modelFree(com.google.gson.JsonElement value) {
        if (value == null || !value.isJsonArray() || value.getAsJsonArray().isEmpty()
                || value.getAsJsonArray().size() > BrowserInspectionStep.MAX_STEPS) return false;
        try {
            for (var item : value.getAsJsonArray()) {
                var step = parse(item.getAsJsonObject(), false);
                if (step.locator() == null && !"navigate".equals(step.type()) && !BROWSER_ASSERTIONS.contains(step.type())) return false;
            }
            return true;
        } catch (RuntimeException invalid) {
            return false;
        }
    }

    /** Without an explicit ordinary-site profile, preserve the protected-draft gate. */
    public static boolean replaySupported(BrowserInspectionStep step) {
        return replaySupported(step, null);
    }

    public static boolean replaySupported(BrowserInspectionStep step, String initialOrigin) {
        return replaySupported(step, initialOrigin, null);
    }

    public static boolean replaySupported(BrowserInspectionStep step, String initialOrigin, String profile) {
        BrowserReplayProfile.require(profile);
        if (step == null) return false;
        if (step.sourceOrigin() == null) return true;
        if (Set.of("navigate", "scroll").contains(step.type())) return true;
        String origin = BrowserRecordingOrigin.fromTargetUrl(initialOrigin);
        if ("select".equals(step.type())) return step.sourceOrigin().equals(origin);
        if ("drag".equals(step.type())) {
            return BrowserReplayProfile.AUTHORIZED_SITE.equals(profile)
                    && step.sourceOrigin().equals(origin)
                    && step.locator() != null && step.locator().frames() == null;
        }
        return BrowserReplayProfile.AUTHORIZED_SITE.equals(profile)
                && Set.of("tap", "input", "check").contains(step.type())
                && step.sourceOrigin().equals(origin)
                && (step.navigationOrigin() == null || step.navigationOrigin().equals(origin));
    }

    public static boolean valid(BrowserInspectionStep step) {
        try { return step != null && parse(JSON.toJsonTree(step).getAsJsonObject(), false) != null; }
        catch (RuntimeException invalid) { return false; }
    }

    private static BrowserInspectionStep.Locator locator(JsonObject value) {
        fields(value, "kind", "name", "role", "frames");
        String kind = text(value, "kind", true);
        String name = text(value, "name", true);
        String role = text(value, "role", false);
        if (!Set.of("role", "label", "testId", "id", "page").contains(kind) || !locatorText(name)
                || "page".equals(kind) && !"Page".equals(name)
                || ("role".equals(kind) ? !Set.of("button", "link", "checkbox", "radio", "combobox")
                .contains(role == null ? "" : role) : role != null)) throw invalid();
        java.util.List<BrowserInspectionStep.FrameLocator> frames = null;
        if (value.has("frames")) {
            if (!value.get("frames").isJsonArray() || value.getAsJsonArray("frames").isEmpty()
                    || value.getAsJsonArray("frames").size() > 3) throw invalid();
            frames = new ArrayList<>();
            for (var item : value.getAsJsonArray("frames")) {
                if (!item.isJsonObject()) throw invalid();
                var frame = item.getAsJsonObject();
                fields(frame, "kind", "name");
                String frameKind = text(frame, "kind", true);
                String frameName = text(frame, "name", true);
                if (!Set.of("testId", "id", "title").contains(frameKind) || !locatorText(frameName)) throw invalid();
                frames.add(new BrowserInspectionStep.FrameLocator(frameKind, frameName));
            }
        }
        return new BrowserInspectionStep.Locator(kind, name, role, frames);
    }

    private static boolean locatorText(String value) {
        return !value.isEmpty() && value.length() <= 200 && value.chars().noneMatch(character -> character < 32) && !containsParameterizedUrl(value);
    }

    /** Parameterized URL text is not public recording metadata. */
    public static boolean containsParameterizedUrl(String value) {
        String decoded = value;
        for (int depth = 0; depth <= 4; depth++) {
            if (PARAMETERIZED_URL.matcher(decoded.replaceAll("[\\t\\r\\n]", "")).find()) return true;
            if (depth < 4) decoded = ASCII_ESCAPE.matcher(decoded).replaceAll(match ->
                    java.util.regex.Matcher.quoteReplacement(Character.toString((char) Integer.parseInt(match.group(1), 16))));
        }
        return false;
    }

    private static Boolean checked(JsonObject value) {
        var item = value.get("checked");
        if (item == null || !item.isJsonPrimitive() || !item.getAsJsonPrimitive().isBoolean()) throw invalid();
        return item.getAsBoolean();
    }

    private static Double number(JsonObject value, String key, double limit, boolean nonnegative) {
        var item = value.get(key);
        if (item == null || !item.isJsonPrimitive() || !item.getAsJsonPrimitive().isNumber()) throw invalid();
        double number = item.getAsDouble();
        if (!Double.isFinite(number) || Math.abs(number) > limit || nonnegative && number < 0) throw invalid();
        return number;
    }

    private static void fields(JsonObject value, String... fields) {
        var allowed = new java.util.HashSet<>(Set.of(fields));
        if (allowed.contains("type")) allowed.addAll(Set.of("sourceOrigin", "navigationOrigin"));
        if (!allowed.containsAll(value.keySet())) throw invalid();
    }

    /** Public recording metadata only. Access to the target is authorized separately. */
    public static boolean validRecordingTarget(String value) {
        if (value == null || value.length() > 2048) return false;
        try {
            URI url = URI.create(value);
            if (!("http".equals(url.getScheme()) || "https".equals(url.getScheme()))
                    || url.getHost() == null || url.getRawUserInfo() != null) return false;
            if (url.getRawQuery() == null && url.getRawFragment() == null) return !containsParameterizedUrl(value);
            String pathname = url.getRawPath().isEmpty() ? "/" : url.getRawPath();
            if (PRIVATE_ROUTE.matcher(url.getHost() + pathname).find()) return false;
            String query = url.getRawQuery() == null ? "" : "?" + url.getRawQuery();
            String fragment = url.getRawFragment() == null ? "" : "#" + url.getRawFragment();
            path(pathname + query + fragment);
            return true;
        } catch (IllegalArgumentException invalidTarget) {
            return false;
        }
    }

    private static String path(String value) {
        // Match the worker's WHATWG pathname instead of RFC URI normalization.
        int suffix = value.indexOf('?');
        int hash = value.indexOf('#');
        if (hash >= 0 && (suffix < 0 || hash < suffix)) suffix = hash;
        String pathname = suffix < 0 ? value : value.substring(0, suffix);
        if (value.length() > 2048) throw invalid();
        if (suffix >= 0 && (!publicRouteSuffix(value.substring(suffix))
                || pathname.contains("%") || PRIVATE_ROUTE.matcher(pathname).find())) throw invalid();
        if (!pathname.startsWith("/") || pathname.startsWith("//") || containsParameterizedUrl(pathname)
                || pathname.chars().anyMatch(character -> character <= 32 || character >= 127 || "\"#?\\<>`{}".indexOf(character) >= 0)
                || ENCODED_DOT_SEGMENT.matcher(pathname).find()) throw invalid();
        return value;
    }

    private static boolean publicRouteSuffix(String suffix) {
        var parts = PUBLIC_ROUTE_SUFFIX.matcher(suffix);
        if (!parts.matches()) return false;
        if (parts.group(2) != null) {
            String[] views = parts.group(2).split("/", -1);
            if (views.length > 3) return false;
            for (String view : views) {
                if (!PUBLIC_VIEWS.contains(view)) return false;
            }
        }
        Set<String> keys = new HashSet<>();
        return publicRouteQuery(parts.group(1), keys) && publicRouteQuery(parts.group(3), keys);
    }

    private static boolean publicRouteQuery(String query, Set<String> keys) {
        if (query == null) return true;
        for (String pair : query.split("&", -1)) {
            int equals = pair.indexOf('=');
            if (equals <= 0) return false;
            String key = pair.substring(0, equals);
            String value = pair.substring(equals + 1);
            boolean valid = switch (key) {
                case "page" -> PAGE_NUMBER.matcher(value).matches();
                case "tab" -> PUBLIC_VIEWS.contains(value);
                case "env" -> PUBLIC_ENVIRONMENTS.contains(value);
                default -> false;
            };
            if (!valid || !keys.add(key)) return false;
        }
        return true;
    }

    private static String text(JsonObject value, String key, boolean required) {
        if (!value.has(key)) {
            if (required) throw invalid();
            return null;
        }
        var item = value.get(key);
        if (!item.isJsonPrimitive() || !item.getAsJsonPrimitive().isString()) throw invalid();
        return item.getAsString();
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("INVALID_BROWSER_ACTION"); }
}
