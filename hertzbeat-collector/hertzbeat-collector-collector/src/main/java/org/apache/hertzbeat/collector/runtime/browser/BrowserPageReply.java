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
import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/** Public, ephemeral projection of an authenticated page. The private worker envelope stays in Collector. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record BrowserPageReply(Frame frame, Selection selection, Long inputSequence, AssertionTarget assertionTarget, String error) {
    private static final Set<String> ERRORS = Set.of("WORKSPACE_STALE_FRAME", "WORKSPACE_INPUT_SEQUENCE", "INVALID_WORKSPACE_COMMAND",
            "WORKSPACE_COMMAND_REJECTED", "WORKSPACE_BUSY", "WORKSPACE_SENSITIVE", "WORKSPACE_FRAME_UNAVAILABLE", "WORKSPACE_LIMIT",
            "WORKSPACE_ACTION_UNCONFIRMED", "WORKSPACE_HUMAN_CONTROL_REQUIRED", "WORKSPACE_UNAVAILABLE", "WORKSPACE_TRANSPORT_MISMATCH", "WORKSPACE_REMOTE_UNAVAILABLE",
            "WORKSPACE_RECORDING_UNSUPPORTED", "WORKSPACE_RECORDING_LOGIN_REQUIRED");

    /** A masked viewport and the worker's current surface and control identifiers. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Frame(String id, String image, int width, int height, long sequence, String leaseId, boolean interactive,
                        Boolean credentialFillSupported) {
        @Override public String toString() { return "BrowserPageFrame[redacted]"; }
    }

    /** Choices from the currently selected native form control. */
    public record Selection(String token, String label, List<Option> options) {
        public Selection { options = List.copyOf(options); }

        @Override public String toString() { return "BrowserPageSelection[redacted]"; }
    }

    /** A bounded, transient option of the current selection. */
    public record Option(String label, String value, boolean disabled) {
        @Override public String toString() { return "BrowserPageOption[redacted]"; }
    }

    /** Public metadata from one deliberate pick on the last displayed document. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record AssertionTarget(String selector, String text) {
        @Override public String toString() { return "AssertionTarget[redacted]"; }
    }

    static BrowserPageReply failed(String error) {
        if (!ERRORS.contains(error)) throw invalid();
        return new BrowserPageReply(null, null, null, null, error);
    }

    static BrowserPageReply parse(JsonObject reply, boolean view, boolean pick) {
        if (reply.has("desktop")) throw invalid();
        if (present(reply, "error")) return failed(string(reply, "error", 64));
        Frame frame = null;
        if (view) {
            var item = object(reply, "frame");
            String id = string(item, "id", 64);
            String lease = string(item, "leaseId", 36);
            String image = string(item, "image", 400_000);
            if (!BrowserPageCommand.validId(id) || !BrowserPageCommand.validLease(lease) || !bool(item, "interactive")
                    || image.isEmpty() || image.length() % 4 != 0 || !image.matches("[A-Za-z0-9+/]+={0,2}")) throw invalid();
            frame = new Frame(id, image, (int) integer(item, "width", 1, 4096), (int) integer(item, "height", 1, 4096),
                    integer(item, "sequence", 1, BrowserDomainReply.MAX_SAFE_INTEGER), lease, true,
                    present(item, "credentialFillSupported") && bool(item, "credentialFillSupported") ? Boolean.TRUE : null);
        } else if (reply.has("frame")) throw invalid();
        Long cursor = view || present(reply, "inputSequence") ? integer(reply, "inputSequence", 0, BrowserDomainReply.MAX_SAFE_INTEGER) : null;
        Selection selection = null;
        if (present(reply, "selection")) {
            if (pick) throw invalid();
            var item = object(reply, "selection");
            String token = string(item, "token", 36);
            var choices = item.get("options");
            if (!BrowserPageCommand.validLease(token) || choices == null || !choices.isJsonArray() || choices.getAsJsonArray().size() > 100) throw invalid();
            var options = new ArrayList<Option>();
            for (var choice : choices.getAsJsonArray()) {
                if (!choice.isJsonObject()) throw invalid();
                var option = choice.getAsJsonObject();
                options.add(new Option(string(option, "label", 200), string(option, "value", 500), bool(option, "disabled")));
            }
            selection = new Selection(token, string(item, "label", 200), options);
        }
        AssertionTarget target = null;
        if (present(reply, "assertionTarget")) {
            if (!pick || view) throw invalid();
            var item = object(reply, "assertionTarget");
            if (item.isEmpty() || !Set.of("selector", "text").containsAll(item.keySet())) throw invalid();
            target = new AssertionTarget(picked(item, "selector"), picked(item, "text"));
        }
        return new BrowserPageReply(frame, selection, cursor, target, null);
    }

    private static String picked(JsonObject item, String key) {
        if (!item.has(key)) return null;
        String value = string(item, key, 200);
        if (value.isBlank() || value.chars().anyMatch(c -> c < 32 || c == 127 || c == 0x2028 || c == 0x2029)) throw invalid();
        return value;
    }

    static long integer(JsonObject source, String field, long min, long max) {
        var item = source.get(field);
        if (item == null || !item.isJsonPrimitive() || !item.getAsJsonPrimitive().isNumber()) throw invalid();
        try {
            long result = item.getAsBigDecimal().longValueExact();
            if (result < min || result > max) throw invalid();
            return result;
        } catch (ArithmeticException | NumberFormatException malformed) { throw invalid(); }
    }

    private static boolean present(JsonObject source, String field) { return source.has(field) && !source.get(field).isJsonNull(); }

    private static String string(JsonObject source, String field, int limit) {
        var item = source.get(field);
        if (item == null || !item.isJsonPrimitive() || !item.getAsJsonPrimitive().isString() || item.getAsString().length() > limit) throw invalid();
        return item.getAsString();
    }

    private static boolean bool(JsonObject source, String field) {
        var item = source.get(field);
        if (item == null || !item.isJsonPrimitive() || !item.getAsJsonPrimitive().isBoolean()) throw invalid();
        return item.getAsBoolean();
    }

    private static JsonObject object(JsonObject source, String field) {
        var item = source.get(field);
        if (item == null || !item.isJsonObject()) throw invalid();
        return item.getAsJsonObject();
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("BROWSER_FLOW_PROTOCOL_ERROR"); }

    @Override public String toString() { return "BrowserPageReply[redacted]"; }
}
