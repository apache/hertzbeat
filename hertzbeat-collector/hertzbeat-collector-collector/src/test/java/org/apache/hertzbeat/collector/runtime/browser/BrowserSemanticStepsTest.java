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
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.Gson;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

class BrowserSemanticStepsTest {
    @Test void authoredAssertionsNeedNoModelAndCannotBeInjectedAsRecordedSteps() {
        var steps = JsonParser.parseString("""
                [{"type":"assertElement","target":"#orders"},{"type":"assertText","target":"Orders ready"},
                 {"type":"assertRequest","target":"/api/orders","value":"200"}]
                """).getAsJsonArray();
        assertTrue(BrowserSemanticSteps.modelFree(steps));
        for (var step : steps) assertThrows(IllegalArgumentException.class,
                () -> BrowserSemanticSteps.parse(step.getAsJsonObject(), true));
        steps.add(JsonParser.parseString("{\"type\":\"assert\",\"target\":\"Line chart is rising\"}"));
        assertFalse(BrowserSemanticSteps.modelFree(steps));
        for (String target : java.util.List.of("//example.org/path", "/api?ticket=demo", "/api#part", "/path with space")) {
            var step = new com.google.gson.JsonObject();
            step.addProperty("type", "assertRequest");
            step.addProperty("target", target);
            assertThrows(IllegalArgumentException.class, () -> BrowserSemanticSteps.parse(step, false));
        }
    }

    @Test void taggedCoordinateDragRequiresAuthorizedExactOriginAndMainFrame() {
        var raw = JsonParser.parseString("""
                {"type":"drag","target":"Slider","locator":{"kind":"id","name":"Slider"},"dx":20,"dy":-10,"sourceOrigin":"https://example.com"}
                """).getAsJsonObject();
        var drag = BrowserSemanticSteps.parse(raw, true);
        assertTrue(BrowserSemanticSteps.replaySupported(drag, "https://example.com", "authorized-site-v1"));
        assertFalse(BrowserSemanticSteps.replaySupported(drag, "https://example.com", null));
        assertFalse(BrowserSemanticSteps.replaySupported(drag, "https://foreign.com", "authorized-site-v1"));
        assertFalse(BrowserSemanticSteps.replaySupported(drag, null, "authorized-site-v1"));
        raw.getAsJsonObject("locator").add("frames", JsonParser.parseString("[{\"kind\":\"id\",\"name\":\"same-origin-frame\"}]"));
        assertFalse(BrowserSemanticSteps.replaySupported(BrowserSemanticSteps.parse(raw, true), "https://example.com", "authorized-site-v1"));
        raw.remove("sourceOrigin");
        assertTrue(BrowserSemanticSteps.replaySupported(BrowserSemanticSteps.parse(raw, true), null, null));
        raw.addProperty("sourceOrigin", "https://example.com");
        raw.getAsJsonObject("locator").remove("frames");
        raw.addProperty("type", "dragdrop");
        raw.remove("dx");
        raw.remove("dy");
        raw.add("destination", JsonParser.parseString("{\"kind\":\"id\",\"name\":\"Destination\"}"));
        assertFalse(BrowserSemanticSteps.replaySupported(BrowserSemanticSteps.parse(raw, true), "https://example.com", "authorized-site-v1"));
        raw.remove("sourceOrigin");
        assertTrue(BrowserSemanticSteps.replaySupported(BrowserSemanticSteps.parse(raw, true), null, null));
    }

    @Test void ordinaryProfileOnlyAddsSameOriginFiniteTrustedActions() {
        var raw = JsonParser.parseString("""
                {"type":"tap","target":"Next","locator":{"kind":"id","name":"Next"},"sourceOrigin":"https://example.com"}
                """).getAsJsonObject();
        var tap = BrowserSemanticSteps.parse(raw, true);
        assertFalse(BrowserSemanticSteps.replaySupported(tap, "https://example.com", null));
        assertTrue(BrowserSemanticSteps.replaySupported(tap, "https://example.com", "authorized-site-v1"));
        assertFalse(BrowserSemanticSteps.replaySupported(tap, "https://other.com", "authorized-site-v1"));
        assertFalse(BrowserSemanticSteps.replaySupported(tap, null, "authorized-site-v1"));
        assertThrows(IllegalArgumentException.class, () -> BrowserSemanticSteps.replaySupported(tap, "https://example.com", "future-profile"));
        raw.addProperty("navigation", "/next");
        raw.addProperty("navigationOrigin", "https://other.com");
        assertFalse(BrowserSemanticSteps.replaySupported(BrowserSemanticSteps.parse(raw, true), "https://example.com", "authorized-site-v1"));
        raw.remove("sourceOrigin");
        raw.remove("navigationOrigin");
        assertTrue(BrowserSemanticSteps.replaySupported(BrowserSemanticSteps.parse(raw, true), "https://example.com", "authorized-site-v1"));
        var key = BrowserSemanticSteps.parse(JsonParser.parseString("""
                {"type":"key","target":"Page","locator":{"kind":"page","name":"Page"},"key":"Enter","sourceOrigin":"https://example.com"}
                """).getAsJsonObject(), true);
        assertFalse(BrowserSemanticSteps.replaySupported(key, "https://example.com", "authorized-site-v1"));
        var navigation = BrowserSemanticSteps.parse(JsonParser.parseString("""
                {"type":"navigate","target":"/next","sourceOrigin":"https://other.com"}
                """).getAsJsonObject(), true);
        assertTrue(BrowserSemanticSteps.replaySupported(navigation, "https://example.com", "authorized-site-v1"));
        for (String ordinary : java.util.List.of(
                "{\"type\":\"input\",\"target\":\"Search\",\"value\":\"ordinary\",\"locator\":{\"kind\":\"id\",\"name\":\"Search\"}}",
                "{\"type\":\"check\",\"target\":\"Enabled\",\"checked\":true,\"locator\":{\"kind\":\"id\",\"name\":\"Enabled\"}}")) {
            var object = JsonParser.parseString(ordinary).getAsJsonObject();
            object.addProperty("sourceOrigin", "https://example.com");
            var step = BrowserSemanticSteps.parse(object, true);
            assertTrue(BrowserSemanticSteps.replaySupported(step, "https://example.com", "authorized-site-v1"));
            assertFalse(BrowserSemanticSteps.replaySupported(step, "https://foreign.com", "authorized-site-v1"));
            assertFalse(BrowserSemanticSteps.replaySupported(step, "https://example.com", null));
        }
    }


    @Test void taggedSelectRequiresIndependentInitialOrigin() {
        var raw = JsonParser.parseString("""
                {"type":"select","target":"Region","value":"west","locator":{"kind":"label","name":"Region"},"sourceOrigin":"https://example.org"}
                """).getAsJsonObject();
        var step = BrowserSemanticSteps.parse(raw, true);
        assertFalse(BrowserSemanticSteps.replaySupported(step));
        for (String origin : java.util.List.of("", "https://foreign.org", "file:///tmp", "https://user@example.org", "https://example.org:99999")) {
            assertFalse(BrowserSemanticSteps.replaySupported(step, origin));
        }
        assertTrue(BrowserSemanticSteps.replaySupported(step, BrowserRecordingOrigin.fromTargetUrl("HTTPS://EXAMPLE.ORG:443/start")));
        assertEquals("https://example.org", BrowserRecordingOrigin.fromTargetUrl("HTTPS://EXAMPLE.ORG:443/start"));
        raw.remove("sourceOrigin");
        assertTrue(BrowserSemanticSteps.replaySupported(BrowserSemanticSteps.parse(raw, true), null));
    }

    @Test void separatesDraftStorageFromTrustedReplayAdmission() {
        var raw = JsonParser.parseString("""
                {"type":"tap","target":"Next","locator":{"kind":"id","name":"Next"},"sourceOrigin":"https://example.com"}
                """).getAsJsonObject();
        var draft = BrowserSemanticSteps.parse(raw, true);
        assertTrue(BrowserSemanticSteps.valid(draft));
        assertFalse(BrowserSemanticSteps.replaySupported(draft));
        raw.remove("sourceOrigin");
        assertTrue(BrowserSemanticSteps.replaySupported(BrowserSemanticSteps.parse(raw, true)));
        assertTrue(BrowserSemanticSteps.replaySupported(BrowserSemanticSteps.parse(JsonParser.parseString("""
                {"type":"navigate","target":"/next","sourceOrigin":"https://example.com"}
                """).getAsJsonObject(), true)));
    }

    @Test void modelFreeClassificationIsStrictAndNonEmpty() {
        assertTrue(BrowserSemanticSteps.modelFree(JsonParser.parseString("""
                [{"type":"navigate","target":"/next"},{"type":"check","target":"Enabled","checked":true,
                "locator":{"kind":"role","name":"Enabled","role":"checkbox"}}]
                """)));
        for (String steps : java.util.List.of("[]", "null", "[null]",
                "[{\"type\":\"tap\",\"target\":\"Next\"}]",
                "[{\"type\":\"assert\",\"target\":\"Ready\"}]",
                "[{\"type\":\"navigate\",\"target\":\"https://other.invalid\"}]")) {
            assertFalse(BrowserSemanticSteps.modelFree(JsonParser.parseString(steps)));
        }
    }

    @Test void usesTheWorkersUrlPathContractWithoutCollapsingRepeatedSlashes() {
        for (String path : java.util.List.of("/assets//ready", "/items/[draft]|ready^", "/literal/%")) {
            var step = new com.google.gson.JsonObject();
            step.addProperty("type", "navigate");
            step.addProperty("target", path);
            assertEquals(path, BrowserSemanticSteps.parse(step, true).target());
        }
    }

    @Test void retainsTypedBusinessFiltersAndHashRoutes() {
        var step = JsonParser.parseString("{\"type\":\"navigate\",\"target\":\"/orders\"}").getAsJsonObject();
        for (String target : java.util.List.of("/orders?page=2#/list", "/orders#/details", "/orders?page=9999", "/orders#", "/orders?page=2#",
                "/orders?tab=metrics&env=prod", "/orders#/dashboard", "/orders#/dashboard?env=staging&tab=logs",
                "/orders?env=test#/dashboard/metrics?page=2")) {
            step.addProperty("target", target);
            assertEquals(target, BrowserSemanticSteps.parse(step, true).target());
        }
        for (String target : java.util.List.of("/orders?", "/orders?page=0", "/orders?page=2&token=x",
                "/orders?tab=metrics&tab=logs", "/orders?env=prod#/dashboard?env=dev", "/orders#/dashboard?code=test",
                "/orders?tab=arbitrary", "/orders?env=prod&", "/orders#/dashboard?", "/orders#/dashboard#", "/orders#/dashboard/login",
                "/orders#/other", "/logIN?page=2", "/%61uth#/list", "/orders?token=x",
                "/orders?page=%32", "/orders?page=10000")) {
            step.addProperty("target", target);
            assertThrows(IllegalArgumentException.class, () -> BrowserSemanticSteps.parse(step, true));
        }
    }

    @Test void preservesFiniteSemanticStepsAndOmitsValuesFromDiagnostics() {
        for (String json : java.util.List.of(
                "{\"type\":\"input\",\"target\":\"Search\",\"value\":\"ordinary fixture\",\"locator\":{\"kind\":\"label\",\"name\":\"Search\"}}",
                "{\"type\":\"tap\",\"target\":\"Next\",\"locator\":{\"kind\":\"role\",\"name\":\"Next\",\"role\":\"link\"},\"navigation\":\"/next\"}",
                """
                {"type":"select","target":"Region","value":"west","locator":{"kind":"role","name":"Region","role":"combobox",
                "frames":[{"kind":"testId","name":"outer"},{"kind":"title","name":"Preferences"},{"kind":"id","name":"inner"}]}}
                """,
                "{\"type\":\"check\",\"target\":\"Enabled\",\"checked\":false,\"locator\":{\"kind\":\"role\",\"name\":\"Enabled\",\"role\":\"checkbox\"}}",
                "{\"type\":\"scroll\",\"target\":\"Page\",\"x\":0,\"y\":1000000,\"locator\":{\"kind\":\"page\",\"name\":\"Page\"}}",
                "{\"type\":\"key\",\"target\":\"Search\",\"key\":\"Enter\",\"navigation\":\"/results\",\"locator\":{\"kind\":\"id\",\"name\":\"Search\"}}",
                "{\"type\":\"drag\",\"target\":\"Slider\",\"dx\":-4096,\"dy\":0.5,\"locator\":{\"kind\":\"testId\",\"name\":\"Slider\"}}",
                """
                {"type":"dragdrop","target":"Source","locator":{"kind":"id","name":"Source","frames":[{"kind":"title","name":"Board"}]},
                "destination":{"kind":"label","name":"Destination","frames":[{"kind":"testId","name":"other-board"}]}}
                """,
                "{\"type\":\"navigate\",\"target\":\"/finish\"}")) {
            var raw = JsonParser.parseString(json).getAsJsonObject();
            var step = BrowserSemanticSteps.parse(raw, true);
            assertEquals(raw, new Gson().toJsonTree(step));
            assertTrue(BrowserSemanticSteps.valid(step));
            assertFalse(step.toString().contains("ordinary fixture"));
        }
    }

    @Test void rejectsUnknownSelectorsCredentialInputAndUnsafeNavigationWithoutReturningPrefixSteps() {
        for (String json : java.util.List.of(
                "{\"type\":\"input\",\"target\":\"Password\",\"value\":\"synthetic\",\"locator\":{\"kind\":\"label\",\"name\":\"Password\"}}",
                "{\"type\":\"tap\",\"target\":\"Next\",\"locator\":{\"kind\":\"css\",\"name\":\"#next\"}}",
                "{\"type\":\"tap\",\"target\":\"Next\",\"locator\":{\"kind\":\"role\",\"role\":\"link\",\"name\":\"Other\"}}",
                "{\"type\":\"select\",\"target\":\"Account\",\"value\":\"synthetic\",\"locator\":{\"kind\":\"label\",\"name\":\"Account\"}}",
                "{\"type\":\"tap\",\"target\":\"Next\",\"locator\":{\"kind\":\"id\",\"name\":\"Next\",\"frames\":[]}}",
                "{\"type\":\"tap\",\"target\":\"Next\",\"locator\":{\"kind\":\"id\",\"name\":\"Next\",\"frames\":[{\"kind\":\"css\",\"name\":\"iframe\"}]}}",
                """
                {"type":"tap","target":"Next","locator":{"kind":"id","name":"Next","frames":[
                {"kind":"id","name":"one"},{"kind":"id","name":"two"},{"kind":"id","name":"three"},{"kind":"id","name":"four"}]}}
                """,
                "{\"type\":\"check\",\"target\":\"Enabled\",\"checked\":\"false\",\"locator\":{\"kind\":\"label\",\"name\":\"Enabled\"}}",
                "{\"type\":\"scroll\",\"target\":\"Page\",\"x\":-1,\"y\":0,\"locator\":{\"kind\":\"page\",\"name\":\"Page\"}}",
                "{\"type\":\"scroll\",\"target\":\"Page\",\"x\":0,\"y\":1000001,\"locator\":{\"kind\":\"page\",\"name\":\"Page\"}}",
                "{\"type\":\"key\",\"target\":\"Search\",\"key\":\"Escape\",\"locator\":{\"kind\":\"id\",\"name\":\"Search\"}}",
                "{\"type\":\"drag\",\"target\":\"Slider\",\"dx\":4097,\"dy\":0,\"locator\":{\"kind\":\"testId\",\"name\":\"Slider\"}}",
                "{\"type\":\"dragdrop\",\"target\":\"Source\",\"locator\":{\"kind\":\"id\",\"name\":\"Source\"},\"destination\":{\"kind\":\"css\",\"name\":\"#target\"}}",
                "{\"type\":\"tap\",\"target\":\"Next\",\"checked\":true}",
                "{\"type\":\"navigate\",\"target\":\"/next?token=synthetic\"}",
                "{\"type\":\"navigate\",\"target\":\"/a/{item}\"}",
                "{\"type\":\"navigate\",\"target\":\"/a/<item>\"}",
                "{\"type\":\"navigate\",\"target\":\"/a/%2e%2e/next\"}",
                "{\"type\":\"navigate\",\"target\":\"//foreign.invalid/\"}")) {
            assertEquals("INVALID_BROWSER_ACTION", assertThrows(IllegalArgumentException.class,
                    () -> BrowserSemanticSteps.parse(JsonParser.parseString(json).getAsJsonObject(), true)).getMessage());
        }
    }
}
