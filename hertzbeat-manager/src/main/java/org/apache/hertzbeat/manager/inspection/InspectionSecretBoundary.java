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

import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;
import java.util.regex.Pattern;

/** Typed credential material is never an ordinary workflow parameter, export or prompt variable. */
final class InspectionSecretBoundary {
    private static final String SECRET_FIELD = "(?:password|passwd|pwd|\\bpass|user[_ -]?name|(?:client[_ -]?)?secret"
            + "|(?:(?:access|refresh|id)[_ -]?)?token|api[_ -]?key|bearer|authorization|cookies?|storage[_ -]?state)";
    private static final Pattern SECRET_KEY = Pattern.compile("(?i)" + SECRET_FIELD);
    private static final Pattern SENSITIVE_TEXT = Pattern.compile("(?i)" + SECRET_FIELD
            + "[\\\\\"']*\\s*[:=]|\\bBearer\\s+\\S|cred:[a-f0-9-]{36}@[1-9][0-9]{0,6}|-----BEGIN [A-Z ]*PRIVATE KEY-----");
    private static final Pattern CHECK_COUNTS = Pattern.compile("(?i)\\s*pass\\s*:\\s*\\d+\\s*[,;]\\s*fail(?:ed)?\\s*:\\s*\\d+\\s*");

    private InspectionSecretBoundary() { }

    static boolean sensitiveText(String value) {
        return SENSITIVE_TEXT.matcher(value).find() && !CHECK_COUNTS.matcher(value).matches();
    }

    static void validate(JsonElement value) { scan(value, "", 0, false); }

    static void validatePublic(JsonElement value) {
        scan(value, "", 0, true);
    }

    private static void scan(JsonElement value, String field, int depth, boolean publicInput) {
        if (depth > 40) throw InspectionWorkflowStore.error("WORKFLOW_SECRET_FIELD_NOT_ALLOWED");
        if (value.isJsonObject()) {
            for (var entry : value.getAsJsonObject().entrySet()) {
                String normalized = entry.getKey().replace("_", "").replace("-", "").toLowerCase(java.util.Locale.ROOT);
                if (SECRET_KEY.matcher(normalized).matches() || SECRET_KEY.matcher(entry.getKey()).matches()
                        || publicInput && sensitiveText(entry.getKey())) {
                    throw InspectionWorkflowStore.error("WORKFLOW_SECRET_FIELD_NOT_ALLOWED");
                }
                scan(entry.getValue(), normalized, depth + 1, publicInput);
            }
        } else if (value.isJsonArray()) {
            for (JsonElement item : value.getAsJsonArray()) scan(item, field, depth + 1, publicInput);
        } else if (value.isJsonPrimitive() && value.getAsJsonPrimitive().isString()
                && (publicInput ? sensitiveText(value.getAsString())
                : !"credentialref".equals(field) && value.getAsString().matches("(?s).*cred:[a-f0-9-]{36}@[1-9][0-9]{0,6}.*"))) {
            throw InspectionWorkflowStore.error("WORKFLOW_SECRET_FIELD_NOT_ALLOWED");
        }
    }

    static String publicResult(String json) {
        if (json == null || !sensitiveText(json) && !json.contains("\\")) return json;
        try {
            return redact(JsonParser.parseString(json), 0).toString();
        } catch (com.google.gson.JsonParseException invalid) {
            return "{}";
        }
    }

    private static JsonElement redact(JsonElement value, int depth) {
        if (depth > 40) return new JsonPrimitive("[redacted]");
        if (value.isJsonObject()) {
            var entries = value.getAsJsonObject().entrySet().iterator();
            while (entries.hasNext()) {
                var entry = entries.next();
                if (sensitiveText(entry.getKey())) {
                    entries.remove();
                    continue;
                }
                entry.setValue(SECRET_KEY.matcher(entry.getKey()).matches()
                        ? new JsonPrimitive("[redacted]") : redact(entry.getValue(), depth + 1));
            }
        } else if (value.isJsonArray()) {
            var array = value.getAsJsonArray();
            for (int index = 0; index < array.size(); index++) array.set(index, redact(array.get(index), depth + 1));
        } else if (value.isJsonPrimitive() && value.getAsJsonPrimitive().isString() && sensitiveText(value.getAsString())) {
            return new JsonPrimitive("[redacted]");
        }
        return value;
    }
}
