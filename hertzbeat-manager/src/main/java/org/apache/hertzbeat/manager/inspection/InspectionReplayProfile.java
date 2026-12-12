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
import org.apache.hertzbeat.collector.runtime.browser.BrowserRecordingOrigin;
import org.apache.hertzbeat.collector.runtime.browser.BrowserReplayProfile;

/** One persisted authority: the editor canvas's unique openPage, never per-step flags. */
final class InspectionReplayProfile {
    private InspectionReplayProfile() { }

    static String read(JsonObject content) {
        JsonObject open = null;
        int opens = 0;
        String profile = null;
        for (var item : content.getAsJsonObject("canvas").getAsJsonArray("nodes")) {
            var node = item.getAsJsonObject();
            var data = node.has("data") ? node.getAsJsonObject("data") : null;
            boolean opening = node.has("type") && "openPage".equals(node.get("type").getAsString());
            if (opening) {
                opens++;
                open = data;
            }
            String candidate = BrowserReplayProfile.read(data);
            if (candidate != null) {
                if (!opening) throw new IllegalArgumentException("INVALID_REPLAY_PROFILE");
                profile = candidate;
            }
        }
        if (profile != null && (opens != 1 || open == null || !open.has("targetUrl")
                || BrowserRecordingOrigin.fromTargetUrl(open.get("targetUrl").getAsString()) == null)) {
            throw new IllegalArgumentException("INVALID_REPLAY_PROFILE");
        }
        return profile;
    }

    static void edit(JsonObject content, String requested) {
        if (requested == null) return;
        if (!"strict".equals(requested)) BrowserReplayProfile.require(requested);
        JsonObject open = null;
        for (var item : content.getAsJsonObject("canvas").getAsJsonArray("nodes")) {
            var node = item.getAsJsonObject();
            if (!"openPage".equals(node.get("type").getAsString())) continue;
            if (open != null) throw new IllegalArgumentException("INVALID_REPLAY_PROFILE");
            open = node.getAsJsonObject("data");
        }
        if (open == null) throw new IllegalArgumentException("INVALID_REPLAY_PROFILE");
        if ("strict".equals(requested)) open.remove("replayProfile");
        else open.addProperty("replayProfile", requested);
        read(content);
    }
}
