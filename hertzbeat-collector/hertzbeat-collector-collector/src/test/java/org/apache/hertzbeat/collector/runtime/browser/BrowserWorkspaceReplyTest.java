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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import com.google.gson.Gson;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class BrowserWorkspaceReplyTest {
    @Test
    void retainsOnlyBoundedAuthenticationActionCategories() {
        var raw = com.google.gson.JsonParser.parseString("""
                {"afterStep":0,"state":"pending",
                "actions":["username","password","verification","submit","buttonClick","privateInput"]}
                """).getAsJsonObject();
        var parsed = BrowserWorkspaceReply.RecordingAuthentication.parse(raw, 0);
        assertEquals(raw, new Gson().toJsonTree(parsed));
        assertEquals(raw, com.google.gson.JsonParser.parseString(JsonMapper.builder().build().writeValueAsString(parsed)));
        for (String bad : List.of("null", "{}", "[123]", "[null]", "[\"secret-value\"]", "[{\"type\":\"password\",\"value\":\"secret\"}]")) {
            raw.add("actions", com.google.gson.JsonParser.parseString(bad));
            org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class,
                    () -> BrowserWorkspaceReply.RecordingAuthentication.parse(raw, 0));
        }
        raw.add("actions", new Gson().toJsonTree(java.util.Collections.nCopies(33, "password")));
        org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class,
                () -> BrowserWorkspaceReply.RecordingAuthentication.parse(raw, 0));
        raw.remove("actions");
        assertEquals(raw, new Gson().toJsonTree(BrowserWorkspaceReply.RecordingAuthentication.parse(raw, 0)));
    }

    @Test
    void emitsTheFiniteRecordingContractThroughTheHttpJsonSerializer() {
        var steps = List.of(
                new BrowserWorkspaceReply.Step("input", "Search", "ordinary fixture",
                        new BrowserInspectionStep.Locator("label", "Search", null), null),
                new BrowserWorkspaceReply.Step("tap", "Next", null,
                        new BrowserInspectionStep.Locator("role", "Next", "link"), "/next"),
                new BrowserWorkspaceReply.Step("navigate", "/finish"));
        var gson = new Gson();
        var http = JsonMapper.builder().build();
        for (var step : steps) assertEquals(gson.toJsonTree(step),
                com.google.gson.JsonParser.parseString(http.writeValueAsString(step)));
    }

    @Test
    void servesTheRequestedImageWithoutDumpingItInOrdinaryDiagnostics() {
        var frame = new BrowserWorkspaceReply.Frame("frame", "encoded-page-image", 1, 1, List.of());
        assertFalse(frame.toString().contains("encoded-page-image"));
        assertEquals("encoded-page-image", new Gson().toJsonTree(frame).getAsJsonObject().get("image").getAsString());
    }

    @Test
    void preservesIframeAndActionFieldsInRecordedReplies() {
        var gson = new Gson();
        var http = JsonMapper.builder().build();
        for (String json : List.of(
                """
                {"type":"select","target":"Region","value":"west","locator":{"kind":"role","name":"Region","role":"combobox",
                "frames":[{"kind":"title","name":"Preferences"}]}}
                """,
                "{\"type\":\"check\",\"target\":\"Enabled\",\"checked\":false,\"locator\":{\"kind\":\"label\",\"name\":\"Enabled\"}}",
                "{\"type\":\"scroll\",\"target\":\"Page\",\"x\":0,\"y\":800,\"locator\":{\"kind\":\"page\",\"name\":\"Page\"}}",
                "{\"type\":\"key\",\"target\":\"Search\",\"key\":\"Enter\",\"locator\":{\"kind\":\"id\",\"name\":\"Search\"}}",
                "{\"type\":\"drag\",\"target\":\"Slider\",\"dx\":24,\"dy\":-2,\"locator\":{\"kind\":\"testId\",\"name\":\"Slider\"}}",
                """
                {"type":"dragdrop","target":"Source","locator":{"kind":"id","name":"Source"},
                "destination":{"kind":"id","name":"Destination","frames":[{"kind":"testId","name":"Board"}]}}
                """)) {
            var raw = com.google.gson.JsonParser.parseString(json);
            var step = new BrowserWorkspaceReply.Step(BrowserSemanticSteps.parse(raw.getAsJsonObject(), true));
            assertEquals(raw, gson.toJsonTree(step));
            assertEquals(raw, com.google.gson.JsonParser.parseString(http.writeValueAsString(step)));
        }
    }
}
