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
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.google.gson.Gson;
import com.google.gson.JsonParser;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class BrowserPageProtocolTest {
    private static final String LEASE = "11111111-1111-4111-8111-111111111111";
    private static final JsonMapper MAPPER = JsonMapper.builder().build();

    @Test
    void onlyForwardsTheFieldsForEachInputKindAndRedactsTheCommand() {
        for (String fields : List.of("\"type\":\"pointerDown\",\"x\":0,\"y\":2", "\"type\":\"pointerMove\",\"x\":2,\"y\":4",
                "\"type\":\"pointerUp\",\"x\":1,\"y\":1", "\"type\":\"pickAssertion\",\"x\":1,\"y\":1", "\"type\":\"wheel\",\"x\":1,\"y\":1,\"deltaY\":-1440",
                "\"type\":\"text\",\"text\":\"Transient sample\"", "\"type\":\"compose\",\"text\":\"\"",
                "\"type\":\"key\",\"key\":\"Shift+Tab\"", "\"type\":\"select\",\"token\":\"" + LEASE + "\",\"value\":\"west\"", "\"type\":\"blur\"")) {
            String raw = input(fields);
            var interaction = new BrowserPageCommand.Interaction(MAPPER.readTree(raw));
            var command = new BrowserPageCommand("send", "interact", "surface", interaction);
            assertEquals(JsonParser.parseString(raw), new Gson().toJsonTree(command).getAsJsonObject().get("interaction"));
            assertEquals("BrowserPageCommand[redacted]", command.toString());
            assertEquals("BrowserPageInteraction[redacted]", interaction.toString());
        }
    }

    @Test
    void rejectsExtrasCoercionsAndOversizeInputWithOnlyFixedErrors() {
        for (String raw : List.of(input("\"type\":\"blur\",\"text\":\"private sample\""),
                input("\"type\":\"wheel\",\"x\":0,\"y\":0,\"deltaY\":1441"), input("\"type\":\"pointerDown\",\"x\":\"3\",\"y\":1"),
                input("\"type\":\"text\",\"text\":\"" + "v".repeat(501) + "\""), input("\"type\":\"key\",\"key\":\"unlisted\""),
                input("\"type\":\"blur\"").replace(LEASE, "other-lease"), input("\"type\":\"blur\"").replace(":1,", ":1.5,"),
                input("\"type\":\"blur\"").replace(":1,", ":9007199254740992,"))) {
            assertEquals("INVALID_WORKSPACE_COMMAND", assertThrows(IllegalArgumentException.class,
                    () -> new BrowserPageCommand.Interaction(MAPPER.readTree(raw))).getMessage());
        }
    }

    @Test
    void requiresAnIndependentViewCursorAndOnlyExposesBoundedWorkerData() {
        String raw = """
                {"frame":{"id":"s","image":"aW1n","width":300,"height":200,"sequence":17,"leaseId":"%s","interactive":true},
                 "inputSequence":3,"selection":{"token":"%s","label":"Choice","options":[{"label":"one","value":"v","disabled":false}]}}
                """.formatted(LEASE, LEASE);
        var reply = BrowserPageReply.parse(JsonParser.parseString(raw).getAsJsonObject(), true, false);
        assertEquals(3L, reply.inputSequence());
        assertFalse(reply.frame().toString().contains(LEASE));
        assertFalse(reply.selection().toString().contains("Choice"));
        var unexpectedSelection = JsonParser.parseString(raw).getAsJsonObject();
        unexpectedSelection.remove("frame");
        assertThrows(IllegalArgumentException.class, () -> BrowserPageReply.parse(unexpectedSelection, false, true));
        for (String invalid : List.of(raw.replace("\"inputSequence\":3,", ""), raw.replace("\"inputSequence\":3", "\"inputSequence\":\"3\""),
                raw.replace("\"width\":300", "\"width\":4097"), raw.replace("\"interactive\":true", "\"interactive\":false"),
                raw.replace("\"aW1n\"", "\"invalid!\""), raw.replace("\"disabled\":false", "\"disabled\":1"),
                raw.replace("\"v\"", "\"" + "v".repeat(501) + "\""), raw.replace("\"frame\":", "\"desktop\":{},\"frame\":"),
                "{\"error\":\"private worker detail\"}")) {
            assertEquals("BROWSER_FLOW_PROTOCOL_ERROR", assertThrows(IllegalArgumentException.class,
                    () -> BrowserPageReply.parse(JsonParser.parseString(invalid).getAsJsonObject(), true, false)).getMessage());
        }
    }

    @Test
    void projectsOnlyBoundedAssertionMetadataOnAnExplicitPick() {
        var raw = JsonParser.parseString("""
                {"assertionTarget":{"selector":"#ready","text":"Ready"}}
                """).getAsJsonObject();
        assertThrows(IllegalArgumentException.class, () -> BrowserPageReply.parse(raw, false, false));
        assertEquals("Ready", BrowserPageReply.parse(raw, false, true).assertionTarget().text());
        raw.getAsJsonObject("assertionTarget").addProperty("value", "unexpected");
        assertThrows(IllegalArgumentException.class, () -> BrowserPageReply.parse(raw, false, true));
    }

    private static String input(String fields) { return "{\"leaseId\":\"" + LEASE + "\",\"sequence\":1," + fields + "}"; }
}
