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

package org.apache.hertzbeat.manager.inspection.runtime;

import com.google.gson.JsonObject;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/** Process-local provenance, admitted only through frozen parent call definitions. */
final class GraphonInvocationRegistry {
    private final JsonObject snapshot;
    private final Map<String, JsonObject> identities = new HashMap<>();
    private final Set<String> scopes = new HashSet<>();
    private final Set<String> finished = new HashSet<>();

    GraphonInvocationRegistry(JsonObject snapshot) { this.snapshot = snapshot; }

    void observe(JsonObject frame) {
        String id = text(frame, "invocationId");
        String state = text(frame, "state");
        if (!"STARTED".equals(state)) {
            if (!Set.of("COMPLETED", "FAILED").contains(state)) invalid();
            verifyAction(frame);
            if (!same(frame, identities.get(id), "callerNodeId", "callType")) invalid();
            finished.add(id);
            return;
        }
        String scope = text(frame, "executionScopeId");
        String parent = text(frame, "parentInvocationId");
        if (!id.matches("[a-f0-9]{32}") || !scope.matches("[A-Za-z0-9:_-]{1,200}")
                || identities.size() >= 257 || identities.containsKey(id) || scopes.contains(scope)) invalid();
        if (parent.isEmpty()) {
            if (!identities.isEmpty() || !"root".equals(scope) || !"root".equals(text(frame, "callType"))
                    || !text(frame, "callerNodeId").isEmpty()
                    || !text(snapshot, "root").equals(text(frame, "workflowRef"))) invalid();
        } else {
            JsonObject owner = identities.get(parent);
            if (owner == null || finished.contains(parent) || !scope.startsWith("child:")) invalid();
            verifyCall(frame, owner);
        }
        identities.put(id, frame.deepCopy());
        scopes.add(scope);
    }

    void verifyAction(JsonObject frame) {
        // Old workers remain readable without fabricating invocation provenance.
        if (identities.isEmpty() && !frame.has("invocationId") && !frame.has("parentInvocationId")) return;
        String id = text(frame, "invocationId");
        JsonObject identity = identities.get(id);
        if (identity == null || finished.contains(id)
                || !same(frame, identity, "workflowRef", "executionScopeId", "parentInvocationId")) invalid();
    }

    private void verifyCall(JsonObject frame, JsonObject owner) {
        var definitions = snapshot.getAsJsonObject("definitions");
        var parent = definitions.getAsJsonObject(text(owner, "workflowRef"));
        for (var element : parent.getAsJsonObject("graph").getAsJsonArray("nodes")) {
            var node = element.getAsJsonObject();
            var data = node.getAsJsonObject("data");
            if (text(node, "id").equals(text(frame, "callerNodeId"))
                    && Set.of("hb.call", "hb.foreach").contains(text(data, "type"))
                    && text(data, "type").equals(text(frame, "callType"))
                    && text(data, "workflowRef").equals(text(frame, "workflowRef"))
                    && definitions.has(text(frame, "workflowRef"))) return;
        }
        invalid();
    }

    private static boolean same(JsonObject left, JsonObject right, String... keys) {
        for (String key : keys) if (!text(left, key).equals(text(right, key))) return false;
        return true;
    }

    private static String text(JsonObject object, String key) {
        var value = object.get(key);
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString() ? value.getAsString() : "";
    }

    private static void invalid() { throw new IllegalArgumentException("INVOCATION_IDENTITY_INVALID"); }
}
