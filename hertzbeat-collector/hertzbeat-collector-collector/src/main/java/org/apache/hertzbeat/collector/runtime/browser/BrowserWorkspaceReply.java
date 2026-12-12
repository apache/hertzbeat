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

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/** Bounded workspace views; transient credential input is not a reply field. */
public record BrowserWorkspaceReply(String error, List<Step> steps, Frame frame, Long leaseExpiresAt, Authentication authentication,
                                    @JsonInclude(JsonInclude.Include.NON_NULL) String recordingError,
                                    @JsonInclude(JsonInclude.Include.NON_NULL) Desktop desktop,
                                    @JsonInclude(JsonInclude.Include.NON_NULL) RecordingAuthentication recordingAuthentication,
                                    @JsonInclude(JsonInclude.Include.NON_NULL) RecordingBoundary recordingBoundary) {
    public BrowserWorkspaceReply(String error, List<Step> steps, Frame frame, Long leaseExpiresAt, Authentication authentication,
                                 String recordingError, Desktop desktop, RecordingAuthentication recordingAuthentication) {
        this(error, steps, frame, leaseExpiresAt, authentication, recordingError, desktop, recordingAuthentication, null);
    }

    public BrowserWorkspaceReply(String error, List<Step> steps, Frame frame, Long leaseExpiresAt, Authentication authentication,
                                 String recordingError, Desktop desktop) {
        this(error, steps, frame, leaseExpiresAt, authentication, recordingError, desktop, null);
    }

    public BrowserWorkspaceReply(String error, List<Step> steps, Frame frame, Long leaseExpiresAt, Authentication authentication,
                                 String recordingError) {
        this(error, steps, frame, leaseExpiresAt, authentication, recordingError, null);
    }

    public BrowserWorkspaceReply(String error, List<Step> steps, Frame frame, Long leaseExpiresAt, Authentication authentication) {
        this(error, steps, frame, leaseExpiresAt, authentication, null);
    }

    public BrowserWorkspaceReply(String error, List<Step> steps) { this(error, steps, null, null, null); }

    public BrowserWorkspaceReply(String error, List<Step> steps, Frame frame, Long leaseExpiresAt) {
        this(error, steps, frame, leaseExpiresAt, null);
    }

    public BrowserWorkspaceReply { steps = List.copyOf(steps); }

    public BrowserWorkspaceReply withDesktop(Desktop view) {
        return new BrowserWorkspaceReply(error, steps, frame, leaseExpiresAt, authentication, recordingError, view, recordingAuthentication, recordingBoundary);
    }

    /** Session-scoped public-document capture boundary, independent from network authorization. */
    public record RecordingBoundary(String state, String origin, String documentId, int afterStep) {
        public RecordingBoundary {
            BrowserRecordingOrigin.require(origin);
            if (!java.util.Set.of("pending", "active").contains(state == null ? "" : state)
                    || documentId == null || !documentId.matches("[a-zA-Z0-9-]{1,64}")
                    || afterStep < 0 || afterStep > BrowserInspectionStep.MAX_RECORDED_ACTIONS) {
                throw new IllegalArgumentException("BROWSER_FLOW_PROTOCOL_ERROR");
            }
        }

        public static RecordingBoundary parse(com.google.gson.JsonObject value, int count) {
            try {
                if (!value.keySet().equals(java.util.Set.of("state", "origin", "documentId", "afterStep"))
                        || !value.get("afterStep").isJsonPrimitive() || !value.getAsJsonPrimitive("afterStep").isNumber()) throw new IllegalArgumentException();
                for (String key : java.util.List.of("state", "origin", "documentId")) {
                    if (!value.get(key).isJsonPrimitive() || !value.getAsJsonPrimitive(key).isString()) throw new IllegalArgumentException();
                }
                int offset = value.get("afterStep").getAsBigDecimal().intValueExact();
                if (offset > count) throw new IllegalArgumentException();
                return new RecordingBoundary(value.get("state").getAsString(), value.get("origin").getAsString(),
                        value.get("documentId").getAsString(), offset);
            } catch (RuntimeException invalid) {
                throw new IllegalArgumentException("BROWSER_FLOW_PROTOCOL_ERROR");
            }
        }
    }

    /** Non-executable action categories; authentication values never enter the public document. */
    public record RecordingAuthentication(int afterStep, String state,
                                           @JsonInclude(JsonInclude.Include.NON_NULL) List<String> actions) {
        private static final java.util.Set<String> ACTIONS =
                java.util.Set.of("username", "password", "verification", "submit", "buttonClick", "privateInput");

        public RecordingAuthentication(int afterStep, String state) { this(afterStep, state, null); }

        public RecordingAuthentication {
            if (actions != null) {
                if (actions.size() > 32 || actions.stream().anyMatch(action -> action == null || !ACTIONS.contains(action))) {
                    throw new IllegalArgumentException("BROWSER_FLOW_PROTOCOL_ERROR");
                }
                actions = List.copyOf(actions);
            }
            if (afterStep < 0 || afterStep > BrowserInspectionStep.MAX_RECORDED_ACTIONS
                    || !java.util.Set.of("pending", "complete").contains(state == null ? "" : state)) {
                throw new IllegalArgumentException("BROWSER_FLOW_PROTOCOL_ERROR");
            }
        }

        /** Shared strict validation for runtime replies and persisted recording metadata. */
        public static List<String> parseActions(com.google.gson.JsonObject value) {
            if (!value.has("actions")) return null;
            var raw = value.get("actions");
            if (!raw.isJsonArray() || raw.getAsJsonArray().size() > 32) throw new IllegalArgumentException("BROWSER_FLOW_PROTOCOL_ERROR");
            var actions = new java.util.ArrayList<String>();
            for (var item : raw.getAsJsonArray()) {
                if (!item.isJsonPrimitive() || !item.getAsJsonPrimitive().isString() || !ACTIONS.contains(item.getAsString())) {
                    throw new IllegalArgumentException("BROWSER_FLOW_PROTOCOL_ERROR");
                }
                actions.add(item.getAsString());
            }
            return List.copyOf(actions);
        }

        public static RecordingAuthentication parse(com.google.gson.JsonObject value, int count) {
            try {
                if (!java.util.Set.of("afterStep", "state", "actions").containsAll(value.keySet())
                        || !value.get("afterStep").isJsonPrimitive() || !value.getAsJsonPrimitive("afterStep").isNumber()
                        || !value.get("state").isJsonPrimitive() || !value.getAsJsonPrimitive("state").isString()) {
                    throw new IllegalArgumentException();
                }
                int offset = value.get("afterStep").getAsBigDecimal().intValueExact();
                if (offset > count) throw new IllegalArgumentException();
                return new RecordingAuthentication(offset, value.get("state").getAsString(), parseActions(value));
            } catch (RuntimeException invalid) {
                throw new IllegalArgumentException("BROWSER_FLOW_PROTOCOL_ERROR");
            }
        }
    }

    /** Same-origin connection metadata; upstream addresses and credentials never enter the public reply. */
    public record Desktop(String provider, String serverUrl, String sessionId, int width, int height) { }

    /** Only opaque control handles and generic roles; no labels, entered values or page content. */
    public record Authentication(String state, List<Field> fields, boolean canSubmit) {
        public Authentication { fields = List.copyOf(fields); }
    }

    /** Ephemeral role handle for one native form control. */
    public record Field(String id, String kind) { }

    /** A secret-free draft action. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Step(String type, String target, String value, BrowserInspectionStep.Locator locator, String navigation,
                       Boolean checked, Double x, Double y, Double dx, Double dy, BrowserInspectionStep.Locator destination, String key,
                       String sourceOrigin, String navigationOrigin) {
        public Step(String type, String target, String value, BrowserInspectionStep.Locator locator, String navigation,
                    Boolean checked, Double x, Double y, Double dx, Double dy, BrowserInspectionStep.Locator destination, String key) {
            this(type, target, value, locator, navigation, checked, x, y, dx, dy, destination, key, null, null);
        }

        public Step(String type, String target, String value, BrowserInspectionStep.Locator locator, String navigation) {
            this(type, target, value, locator, navigation, null, null, null, null, null, null, null);
        }

        public Step(String type, String target) { this(type, target, null, null, null); }

        public Step(BrowserInspectionStep step) {
            this(step.type(), step.target(), step.value(), step.locator(), step.navigation(), step.checked(), step.x(), step.y(),
                    step.dx(), step.dy(), step.destination(), step.key(), step.sourceOrigin(), step.navigationOrigin());
        }

        @Override public String toString() { return "BrowserWorkspaceStep[type=" + type + ", value=<omitted>]"; }
    }

    /** Transient rendered page image with a short-lived button hit map. */
    public record Frame(String id, String image, int width, int height, List<Button> buttons, List<Input> inputs) {
        public Frame(String id, String image, int width, int height, List<Button> buttons) { this(id, image, width, height, buttons, List.of()); }

        @Override public String toString() { return "BrowserWorkspaceFrame[id=" + id + ", image=<omitted>]"; }
    }

    /** Ephemeral handle for a supported ordinary input; never includes its current value. */
    public record Input(String target, String label) { }

    /** Bounds of an actual button in the captured viewport. */
    public record Button(String target, double x, double y, double width, double height) { }
}
