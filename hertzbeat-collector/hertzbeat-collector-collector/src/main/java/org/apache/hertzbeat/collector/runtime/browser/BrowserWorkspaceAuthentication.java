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

import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Set;

/** Projects a bounded, content-free authentication view from the private worker. */
final class BrowserWorkspaceAuthentication {
    private BrowserWorkspaceAuthentication() { }

    static BrowserWorkspaceReply.Authentication parse(JsonObject view) {
        if (!Set.of("state", "fields", "canSubmit").containsAll(view.keySet())) throw invalid();
        String state = view.get("state").getAsString();
        if (!Set.of("pending", "input", "check", "resumed").contains(state)) throw invalid();
        var fields = view.getAsJsonArray("fields");
        if (fields.size() > 3) throw invalid();
        var projected = new ArrayList<BrowserWorkspaceReply.Field>();
        var ids = new HashSet<String>();
        var kinds = new HashSet<String>();
        for (var field : fields) {
            var item = field.getAsJsonObject();
            if (!item.keySet().equals(Set.of("id", "kind"))) throw invalid();
            String id = item.get("id").getAsString();
            String kind = item.get("kind").getAsString();
            if (!id.matches("[a-f0-9-]{36}") || !Set.of("account", "password", "code").contains(kind)
                    || !ids.add(id) || !kinds.add(kind)) throw invalid();
            projected.add(new BrowserWorkspaceReply.Field(id, kind));
        }
        boolean canSubmit = view.has("canSubmit") && view.get("canSubmit").getAsBoolean();
        return new BrowserWorkspaceReply.Authentication(state, projected, canSubmit);
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("BROWSER_FLOW_PROTOCOL_ERROR"); }
}
