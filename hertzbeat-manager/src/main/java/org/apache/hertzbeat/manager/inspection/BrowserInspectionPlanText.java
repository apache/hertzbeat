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
import com.google.gson.JsonObject;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;

/** Bounded public string inputs. No expressions, secret references, or executable templates. */
final class BrowserInspectionPlanText {

    private static final Pattern REFERENCE = Pattern.compile("\\{\\{vars\\.([a-zA-Z][a-zA-Z0-9_]{0,31})}}");

    private BrowserInspectionPlanText() { }

    static Map<String, String> variables(JsonObject workflow) {
        if (!workflow.has("variables")) return Map.of();
        JsonElement element = workflow.get("variables");
        if (!element.isJsonObject() || element.getAsJsonObject().size() > 16) throw invalid("INVALID_PLAN_VARIABLES");
        Map<String, String> variables = new HashMap<>();
        for (Map.Entry<String, JsonElement> entry : element.getAsJsonObject().entrySet()) {
            String key = entry.getKey();
            String lower = key.toLowerCase(java.util.Locale.ROOT);
            if (!key.matches("[a-zA-Z][a-zA-Z0-9_]{0,31}") || lower.matches(".*(password|secret|token|apikey|credential).*")) {
                throw invalid("INVALID_PLAN_VARIABLE_NAME");
            }
            if (!entry.getValue().isJsonPrimitive() || !entry.getValue().getAsJsonPrimitive().isString()
                    || entry.getValue().getAsString().length() > 500) throw invalid("INVALID_PLAN_VARIABLES");
            variables.put(key, entry.getValue().getAsString());
        }
        return Map.copyOf(variables);
    }

    static String expand(String text, Map<String, String> variables) {
        var matcher = REFERENCE.matcher(text);
        String expanded = matcher.replaceAll(match -> {
            String value = variables.get(match.group(1));
            if (value == null) throw invalid("PLAN_VARIABLE_UNDEFINED");
            return java.util.regex.Matcher.quoteReplacement(value);
        });
        if (expanded.contains("{{") || expanded.contains("}}") || expanded.isBlank() || expanded.length() > 500) {
            throw invalid("INVALID_PLAN_TEMPLATE");
        }
        return expanded;
    }

    private static BrowserInspectionPlanAdapter.PlanValidationException invalid(String code) {
        return new BrowserInspectionPlanAdapter.PlanValidationException(code);
    }
}
