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
import java.util.Set;

/** Typed credential material is never an ordinary workflow parameter, export or prompt variable. */
final class InspectionSecretBoundary {
    private static final Set<String> SECRET_FIELDS = Set.of("password", "username", "apikey", "secret", "token", "cookie", "cookies", "storagestate", "authorization");

    private InspectionSecretBoundary() { }

    static void validate(JsonElement value) { scan(value, "", 0); }

    static void validatePublic(JsonElement value) {
        validate(value);
        if (value.toString().matches("(?s).*cred:[a-f0-9-]{36}@[1-9][0-9]{0,6}.*")) throw InspectionWorkflowStore.error("WORKFLOW_SECRET_FIELD_NOT_ALLOWED");
    }

    private static void scan(JsonElement value, String field, int depth) {
        if (depth > 40) throw InspectionWorkflowStore.error("WORKFLOW_SECRET_FIELD_NOT_ALLOWED");
        if (value.isJsonObject()) {
            for (var entry : value.getAsJsonObject().entrySet()) {
                String normalized = entry.getKey().replace("_", "").replace("-", "").toLowerCase(java.util.Locale.ROOT);
                if (SECRET_FIELDS.contains(normalized)) throw InspectionWorkflowStore.error("WORKFLOW_SECRET_FIELD_NOT_ALLOWED");
                scan(entry.getValue(), normalized, depth + 1);
            }
        } else if (value.isJsonArray()) {
            for (JsonElement item : value.getAsJsonArray()) scan(item, field, depth + 1);
        } else if (value.isJsonPrimitive() && value.getAsJsonPrimitive().isString()
                && !"credentialref".equals(field) && value.getAsString().matches("(?s).*cred:[a-f0-9-]{36}@[1-9][0-9]{0,6}.*")) {
            throw InspectionWorkflowStore.error("WORKFLOW_SECRET_FIELD_NOT_ALLOWED");
        }
    }
}
