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
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.google.gson.Gson;
import com.google.gson.JsonParser;
import java.util.List;
import org.junit.jupiter.api.Test;

class BrowserRecordingOriginTest {
    @Test
    void acceptsOnlyCanonicalOriginsWithoutSecretBearingUrlParts() {
        for (String origin : List.of("https://example.org", "http://example.org:8080", "https://[::1]")) {
            assertEquals(origin, BrowserRecordingOrigin.require(origin));
        }
        for (String origin : List.of("https://example.org/", "https://example.org:443", "https://EXAMPLE.org",
                "https://name:secret@example.org", "https://example.org?token=secret", "https://example.org#code",
                "https://example.org/path", "file://example.org", "https://example.org:0", "https://example.org:65536",
                "https://example.org:0443", "https://example.org\n")) {
            assertThrows(IllegalArgumentException.class, () -> BrowserRecordingOrigin.require(origin), origin);
        }
    }

    @Test
    void preservesOriginMetadataAndLegacyRelativeStepsWithoutInventingAnOrigin() {
        var legacy = BrowserSemanticSteps.parse(JsonParser.parseString("{\"type\":\"navigate\",\"target\":\"/next\"}").getAsJsonObject(), true);
        assertNull(legacy.sourceOrigin());
        assertNull(legacy.navigationOrigin());
        for (String json : List.of(
                """
                {"type":"navigate","target":"/next","sourceOrigin":"https://example.org","navigationOrigin":"https://example.net"}
                """,
                """
                {"type":"tap","target":"Next","locator":{"kind":"role","role":"link","name":"Next"},
                 "navigation":"/next","sourceOrigin":"https://example.org","navigationOrigin":"https://example.net"}
                """,
                """
                {"type":"scroll","target":"Page","locator":{"kind":"page","name":"Page"},"x":0,"y":200,"sourceOrigin":"https://example.net"}
                """)) {
            var raw = JsonParser.parseString(json).getAsJsonObject();
            var checked = BrowserSemanticSteps.parse(raw, true);
            assertEquals(raw, new Gson().toJsonTree(new BrowserWorkspaceReply.Step(checked)));
            assertEquals(raw, JsonParser.parseString(tools.jackson.databind.json.JsonMapper.builder().build()
                    .writeValueAsString(new BrowserWorkspaceReply.Step(checked))));
        }
    }

    @Test
    void rejectsIncoherentOriginsAndNonSemanticActions() {
        for (String json : List.of(
                "{\"type\":\"navigate\",\"target\":\"/next\",\"navigationOrigin\":\"https://example.net\"}",
                "{\"type\":\"tap\",\"target\":\"Next\",\"sourceOrigin\":\"https://example.net\"}",
                """
                {"type":"scroll","target":"Page","locator":{"kind":"page","name":"Page"},"x":0,"y":200,
                 "sourceOrigin":"https://example.org","navigationOrigin":"https://example.net"}
                """,
                "{\"type\":\"navigate\",\"target\":\"/next\",\"sourceOrigin\":null}")) {
            assertThrows(IllegalArgumentException.class, () -> BrowserSemanticSteps.parse(JsonParser.parseString(json).getAsJsonObject(), true));
        }
    }

    @Test
    void boundsCaptureCommandAndBoundaryIndependentlyOfAuthentication() {
        new BrowserWorkspaceCommand("id", "record", null, null, null, true, null, null);
        new BrowserWorkspaceCommand("id", "captureOrigin", null, null, null, null, "https://example.org", "1-2-3-4");
        assertThrows(IllegalArgumentException.class, () -> new BrowserWorkspaceCommand("id", "take", null, null, null, true, null, null));
        assertThrows(IllegalArgumentException.class, () -> new BrowserWorkspaceCommand("id", "captureOrigin", null));
        assertThrows(IllegalArgumentException.class, () -> new BrowserWorkspaceCommand("id", "captureOrigin", null, null, null, null,
                "https://example.org", "x".repeat(65)));
        var raw = JsonParser.parseString("{\"state\":\"pending\",\"origin\":\"https://example.org\",\"documentId\":\"1-2-3-4\",\"afterStep\":1}").getAsJsonObject();
        assertEquals(1, BrowserWorkspaceReply.RecordingBoundary.parse(raw, 1).afterStep());
        assertThrows(IllegalArgumentException.class, () -> BrowserWorkspaceReply.RecordingBoundary.parse(raw, 0));
        raw.addProperty("afterStep", 0.5);
        assertThrows(IllegalArgumentException.class, () -> BrowserWorkspaceReply.RecordingBoundary.parse(raw, 1));
    }
}
