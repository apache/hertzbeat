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

/** Validates and projects worker frames; arbitrary worker properties never reach the API. */
final class BrowserWorkspaceFrames {
    private BrowserWorkspaceFrames() { }

    static BrowserWorkspaceReply.Frame parse(JsonObject value) {
        String id = value.get("id").getAsString();
        String image = value.get("image").getAsString();
        int width = value.get("width").getAsInt();
        int height = value.get("height").getAsInt();
        if (!id.matches("[a-zA-Z0-9-]{1,64}") || image.length() > 400_000 || !image.matches("[A-Za-z0-9+/]+={0,2}")
                || width < 1 || width > 4096 || height < 1 || height > 4096) throw invalid();
        var items = value.getAsJsonArray("buttons");
        if (items.size() > 30) throw invalid();
        var buttons = new ArrayList<BrowserWorkspaceReply.Button>();
        for (var item : items) {
            var button = item.getAsJsonObject();
            String target = new BrowserWorkspaceCommand("frame", "tap", button.get("target").getAsString()).target();
            double x = button.get("x").getAsDouble();
            double y = button.get("y").getAsDouble();
            double w = button.get("width").getAsDouble();
            double h = button.get("height").getAsDouble();
            if (!Double.isFinite(x + y + w + h) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > width || y + h > height) throw invalid();
            buttons.add(new BrowserWorkspaceReply.Button(target, x, y, w, h));
        }
        var inputs = new ArrayList<BrowserWorkspaceReply.Input>();
        if (value.has("inputs")) {
            var controls = value.getAsJsonArray("inputs");
            if (controls.size() > 20) throw invalid();
            for (var control : controls) {
                var input = control.getAsJsonObject();
                String target = input.get("target").getAsString();
                String label = input.get("label").getAsString();
                if (!target.matches("[a-f0-9-]{36}") || label.isBlank() || label.length() > 200
                        || label.chars().anyMatch(character -> character < 32)) throw invalid();
                inputs.add(new BrowserWorkspaceReply.Input(target, label));
            }
        }
        return new BrowserWorkspaceReply.Frame(id, image, width, height, java.util.List.copyOf(buttons), java.util.List.copyOf(inputs));
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("BROWSER_FLOW_PROTOCOL_ERROR"); }
}
