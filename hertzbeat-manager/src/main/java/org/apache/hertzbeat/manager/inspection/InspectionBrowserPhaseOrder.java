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

import static org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore.error;
import static org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore.string;

import com.google.gson.JsonObject;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.HashSet;

/** Authenticated scopes must sign in before business readiness on every path; child scopes are separate. */
final class InspectionBrowserPhaseOrder {
    private InspectionBrowserPhaseOrder() { }

    static void validate(JsonObject graph) {
        var actions = new HashMap<String, String>();
        for (var element : graph.getAsJsonArray("nodes")) {
            var node = element.getAsJsonObject();
            var data = node.getAsJsonObject("data");
            String action = "hb.action".equals(string(data, "type")) ? string(data, "action") : "";
            actions.put(string(node, "id"), action == null ? "" : action);
        }
        for (String action : java.util.List.of("browserOpen", "browserLogin")) {
            if (actions.values().stream().filter(action::equals).count() > 1) throw error("BROWSER_PHASE_ORDER_INVALID");
        }
        var queue = new ArrayDeque<Visit>();
        boolean requiresLogin = actions.containsValue("browserLogin");
        var visited = new HashSet<Visit>();
        queue.add(new Visit("start", 0));
        while (!queue.isEmpty()) {
            var visit = queue.removeFirst();
            if (!visited.add(visit)) continue;
            int state = transition(actions.get(visit.id()), visit.state(), requiresLogin);
            for (var element : graph.getAsJsonArray("edges")) {
                var edge = element.getAsJsonObject();
                if (visit.id().equals(string(edge, "source"))) queue.add(new Visit(string(edge, "target"), state));
            }
        }
    }

    private static int transition(String action, int state, boolean requiresLogin) {
        boolean open = (state & 1) != 0;
        boolean loggedIn = (state & 2) != 0;
        boolean ready = (state & 4) != 0;
        switch (action) {
            case "browserOpen":
                if (state != 0) throw error("BROWSER_PHASE_ORDER_INVALID");
                return 1;
            case "browserLogin":
                if (state != 1) throw error("BROWSER_PHASE_ORDER_INVALID");
                return 3;
            case "browserReady":
                if (!open || requiresLogin && !loggedIn) throw error("BROWSER_PHASE_ORDER_INVALID");
                return state | 4;
            case "browserCheck":
                if (!open || !ready) throw error("BROWSER_PHASE_ORDER_INVALID");
                return state;
            case "browserClose":
                if (!open) throw error("BROWSER_PHASE_ORDER_INVALID");
                return 8;
            default:
                return state;
        }
    }

    private record Visit(String id, int state) { }
}
