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

import static org.junit.jupiter.api.Assertions.assertThrows;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

class GraphonInvocationRegistryTest {
    private JsonObject snapshot() {
        return JsonParser.parseString("""
                {"root":"parent@1","definitions":{"parent@1":{"graph":{"nodes":[
                {"id":"call","data":{"type":"hb.call","workflowRef":"child@1"}}]}},"child@1":{}}}
                """).getAsJsonObject();
    }

    private JsonObject frame(String id, String parent, String scope, String reference, String caller, String type) {
        var value = new JsonObject();
        value.addProperty("invocationId", id.repeat(32));
        value.addProperty("parentInvocationId", parent.isEmpty() ? "" : parent.repeat(32));
        value.addProperty("executionScopeId", scope);
        value.addProperty("workflowRef", reference);
        value.addProperty("callerNodeId", caller);
        value.addProperty("callType", type);
        value.addProperty("state", "STARTED");
        return value;
    }

    @Test void rejectsForgedParentsScopeReuseAndCrossInvocationActions() {
        var registry = new GraphonInvocationRegistry(snapshot());
        var root = frame("a", "", "root", "parent@1", "", "root");
        registry.observe(root);
        var child = frame("b", "a", "child:one", "child@1", "call", "hb.call");
        registry.observe(child);
        registry.verifyAction(child);
        var wrong = child.deepCopy();
        wrong.addProperty("parentInvocationId", "c".repeat(32));
        assertThrows(IllegalArgumentException.class, () -> registry.verifyAction(wrong));
        assertThrows(IllegalArgumentException.class,
                () -> registry.observe(frame("c", "a", "child:one", "child@1", "call", "hb.call")));
        assertThrows(IllegalArgumentException.class,
                () -> registry.observe(frame("d", "f", "child:two", "child@1", "call", "hb.call")));
        child.addProperty("state", "COMPLETED");
        registry.observe(child);
        assertThrows(IllegalArgumentException.class, () -> registry.verifyAction(child));
    }

    @Test void admitsOnlyTheExactFrozenCallerTypeAndChildVersion() {
        for (String field : new String[]{"callerNodeId", "callType", "workflowRef", "executionScopeId"}) {
            var registry = new GraphonInvocationRegistry(snapshot());
            registry.observe(frame("a", "", "root", "parent@1", "", "root"));
            var child = frame("b", "a", "child:one", "child@1", "call", "hb.call");
            child.addProperty(field, "forged");
            assertThrows(IllegalArgumentException.class, () -> registry.observe(child), field);
        }
        var registry = new GraphonInvocationRegistry(snapshot());
        assertThrows(IllegalArgumentException.class,
                () -> registry.observe(frame("a", "", "root", "child@1", "", "root")));
    }

    @Test void legacyActionsHaveNoFabricatedIdentityAndCannotDowngradeAnActiveModernRun() {
        var legacy = JsonParser.parseString("{\"workflowRef\":\"parent@1\",\"executionScopeId\":\"root\"}").getAsJsonObject();
        var registry = new GraphonInvocationRegistry(snapshot());
        registry.verifyAction(legacy);
        org.junit.jupiter.api.Assertions.assertFalse(legacy.has("invocationId"));
        registry.observe(frame("a", "", "root", "parent@1", "", "root"));
        assertThrows(IllegalArgumentException.class, () -> registry.verifyAction(legacy));
        var forged = legacy.deepCopy();
        forged.addProperty("invocationId", "c".repeat(32));
        assertThrows(IllegalArgumentException.class, () -> registry.verifyAction(forged));
    }

}
