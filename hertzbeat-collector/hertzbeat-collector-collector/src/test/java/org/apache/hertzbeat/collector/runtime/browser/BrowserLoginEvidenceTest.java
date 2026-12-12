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
import static org.junit.jupiter.api.Assertions.assertNull;

import com.google.gson.Gson;
import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class BrowserLoginEvidenceTest {
    @TempDir Path directory;

    @Test void retainsOnlySafeControlsAndRunBoundFiles() throws Exception {
        Files.write(directory.resolve("run-login-0.png"), new byte[] {(byte) 137, 80, 78, 71, 13, 10, 26, 10});
        var step = JsonParser.parseString("""
                {"evidence":{"startedAt":123,"challenge":"UNKNOWN","screenshotStatus":"COMPLETE",
                "screenshotRef":"run-login-0","token":"private-secret",
                "network":{"reason":"LOGIN_NETWORK_ORIGIN_BLOCKED","method":"POST","resourceType":"fetch","outcome":"BLOCKED_LOGIN",
                "origin":"https://fixture.invalid:8443","navigation":false,"firstBlockedAt":123,"phase":"login-submit",
                "url":"private-secret","body":"private-secret"},"controls":[
                {"role":"password","ref":"e2","type":"password","value":"private-secret",
                "rect":{"x":1,"y":2,"width":30,"height":40}}]}}
                """).getAsJsonObject();
        var result = BrowserLoginEvidence.parse(step, directory, "run");
        assertEquals("run-login-0", result.screenshotRef());
        assertEquals("https://fixture.invalid:8443", result.network().origin());
        assertEquals(false, result.network().navigation());
        assertEquals(123L, result.network().firstBlockedAt());
        assertEquals("login-submit", result.network().phase());
        assertEquals("POST", result.network().method());
        assertEquals("BLOCKED_LOGIN", result.network().outcome());
        assertEquals("password", result.controls().getFirst().role());
        assertFalse(new Gson().toJson(result).contains("private-secret"));
        var foreign = BrowserLoginEvidence.parse(step, directory, "other-run");
        assertNull(foreign.screenshotRef());
        assertEquals("CAPTURE_FAILED", foreign.screenshotStatus());
        Files.delete(directory.resolve("run-login-0.png"));
        Files.createSymbolicLink(directory.resolve("run-login-0.png"), Files.write(directory.resolve("other.png"), new byte[] {1}));
        assertNull(BrowserLoginEvidence.parse(step, directory, "run").screenshotRef());
    }

    @Test void keepsOnlyAnObservedCaptureDurationWithinTheStep() {
        var step = JsonParser.parseString("""
                {"durationMs":30,"evidence":{"startedAt":1,"captureDurationMs":0}}
                """).getAsJsonObject();
        var evidence = step.getAsJsonObject("evidence");
        assertEquals(0L, new Gson().toJsonTree(BrowserLoginEvidence.parse(step, directory, "run"))
                .getAsJsonObject().get("captureDurationMs").getAsLong());
        for (String invalid : List.of("-1", "31", "0.2", "\"private-field\"", "null", "true")) {
            evidence.add("captureDurationMs", JsonParser.parseString(invalid));
            var parsed = new Gson().toJsonTree(BrowserLoginEvidence.parse(step, directory, "run")).getAsJsonObject();
            assertFalse(parsed.has("captureDurationMs"));
            assertEquals(1, parsed.get("startedAt").getAsLong());
        }
    }

    @Test void suppressesUnsafeOriginsAndInvalidOptionalFieldsWithoutBreakingOldRecords() {
        var raw = JsonParser.parseString("{\"reason\":\"LOGIN_NETWORK_ORIGIN_BLOCKED\"}").getAsJsonObject();
        assertNull(BrowserLoginEvidence.parseNetwork(raw).origin());
        assertNull(BrowserLoginEvidence.parseNetwork(raw).firstBlockedAt());
        assertNull(BrowserLoginEvidence.parseNetwork(raw).navigation());
        for (String value : List.of("https://user:private-secret@fixture.invalid", "https://fixture.invalid/private-secret",
                "https://fixture.invalid?token=private-secret", "https://fixture.invalid#private-secret", "file://fixture.invalid", "https://fixture.invalid:99999")) {
            raw.addProperty("origin", value);
            assertNull(BrowserLoginEvidence.parseNetwork(raw).origin());
        }
        raw.addProperty("origin", "https://fixture.invalid");
        raw.addProperty("reason", "LOGIN_SENSITIVE_CONTENT");
        raw.addProperty("firstBlockedAt", 1.5);
        raw.addProperty("phase", "private-secret");
        raw.addProperty("navigation", "private-secret");
        var result = BrowserLoginEvidence.parseNetwork(raw);
        assertNull(result.origin());
        assertNull(result.firstBlockedAt());
        assertNull(result.phase());
        assertNull(result.navigation());
    }

}
