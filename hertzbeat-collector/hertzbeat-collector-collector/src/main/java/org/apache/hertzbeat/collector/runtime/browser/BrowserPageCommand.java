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

import com.fasterxml.jackson.annotation.JsonCreator;
import java.util.Set;
import tools.jackson.databind.JsonNode;

/** Transient input for the private workspace pipe. It is never a recording step. */
public record BrowserPageCommand(String id, String action, String frameId, Interaction interaction) {
    public BrowserPageCommand {
        if (!validId(id) || action == null) throw invalid();
        switch (action) {
            case "view" -> {
                if (frameId != null || interaction != null) throw invalid();
            }
            case "interact" -> {
                if (interaction == null || (frameId == null ? !"blur".equals(interaction.type) : !validId(frameId))) throw invalid();
            }
            default -> throw invalid();
        }
    }

    static boolean validId(String value) { return value != null && value.matches("[a-zA-Z0-9-]{1,64}"); }

    public boolean picksAssertion() { return interaction != null && "pickAssertion".equals(interaction.type); }

    static boolean validLease(String value) {
        return value != null && value.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}");
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("INVALID_WORKSPACE_COMMAND"); }

    @Override public String toString() { return "BrowserPageCommand[redacted]"; }

    /** Only the fields belonging to the selected input type can reach the worker. */
    public static final class Interaction {
        private static final Set<String> KEYS = Set.of("Tab", "Shift+Tab", "Enter", "Backspace", "Delete", "Escape",
                "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "ControlOrMeta+A");
        private final String type;
        private final String leaseId;
        private final long sequence;
        private final Double x;
        private final Double y;
        private final Double deltaY;
        private final String text;
        private final String key;
        private final String token;
        private final String value;

        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        public Interaction(JsonNode input) {
            if (input == null || !input.isObject()) throw invalid();
            type = string(input, "type", 16);
            leaseId = string(input, "leaseId", 36);
            var cursor = input.path("sequence");
            if (!validLease(leaseId) || !cursor.isIntegralNumber() || !cursor.canConvertToLong()) throw invalid();
            sequence = cursor.longValue();
            if (sequence < 1 || sequence > BrowserDomainReply.MAX_SAFE_INTEGER) throw invalid();
            Set<String> fields = switch (type) {
                case "pointerDown", "pointerMove", "pointerUp", "pickAssertion" -> Set.of("x", "y");
                case "wheel" -> Set.of("x", "y", "deltaY");
                case "text", "compose" -> Set.of("text");
                case "key" -> Set.of("key");
                case "select" -> Set.of("token", "value");
                case "blur" -> Set.of();
                default -> throw invalid();
            };
            if (input.size() != fields.size() + 3 || !fields.stream().allMatch(input::has)) throw invalid();
            x = fields.contains("x") ? number(input, "x", 0, 4096) : null;
            y = fields.contains("y") ? number(input, "y", 0, 4096) : null;
            deltaY = fields.contains("deltaY") ? number(input, "deltaY", -1440, 1440) : null;
            text = fields.contains("text") ? string(input, "text", 500) : null;
            key = fields.contains("key") ? string(input, "key", 32) : null;
            token = fields.contains("token") ? string(input, "token", 36) : null;
            value = fields.contains("value") ? string(input, "value", 500) : null;
            if (key != null && !KEYS.contains(key) || token != null && !validLease(token)) throw invalid();
        }

        String leaseId() { return leaseId; }

        long sequence() { return sequence; }

        private static String string(JsonNode input, String field, int limit) {
            var node = input.path(field);
            if (!node.isString()) throw invalid();
            String result = node.stringValue();
            if (result.length() > limit) throw invalid();
            return result;
        }

        private static double number(JsonNode input, String field, int min, int max) {
            var node = input.path(field);
            if (!node.isNumber()) throw invalid();
            double result = node.doubleValue();
            if (!Double.isFinite(result) || result < min || result > max) throw invalid();
            return result;
        }

        @Override public String toString() { return "BrowserPageInteraction[redacted]"; }
    }
}
