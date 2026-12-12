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

import com.google.gson.JsonObject;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Literal substitution of bounded, explicitly bound public inputs. Never evaluates expressions. */
public final class InspectionPublicVariables {
    private static final Pattern REFERENCE = Pattern.compile("\\{\\{vars\\.([a-zA-Z][a-zA-Z0-9_]{0,31})}}");

    private InspectionPublicVariables() { }

    public static String expand(String text, JsonObject inputs, int limit) {
        if (text == null) return null;
        if (inputs != null) InspectionSecretBoundary.validatePublic(inputs);
        String expanded = REFERENCE.matcher(text).replaceAll(match -> {
            String key = match.group(1);
            if (key.toLowerCase(java.util.Locale.ROOT).matches(".*(password|secret|token|apikey|credential).*")) {
                throw new IllegalArgumentException("PUBLIC_VARIABLE_NAME_INVALID");
            }
            var value = inputs == null ? null : inputs.get(key);
            if (value == null || !value.isJsonPrimitive() || value.isJsonNull()
                    || value.getAsString().length() > 500) throw new IllegalArgumentException("PUBLIC_VARIABLE_UNAVAILABLE");
            return Matcher.quoteReplacement(value.getAsString());
        });
        if (expanded.length() > limit || expanded.contains("{{") || expanded.contains("}}")) {
            throw new IllegalArgumentException("PUBLIC_TEMPLATE_INVALID");
        }
        return expanded;
    }
}
