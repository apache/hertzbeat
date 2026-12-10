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
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.Gson;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class BrowserLoginChannelTest {
    private static final Gson JSON = new Gson();

    @Test
    void releaseIsOneUseAndBoundToTheActualPageFrameAndRun() {
        var calls = new AtomicInteger();
        var login = BrowserInspectionLogin.deferred("https://fixture.invalid/login", "ai", "", "", "", "Workspace", origin -> {
            calls.incrementAndGet();
            assertEquals("https://fixture.invalid", origin);
            return new BrowserInspectionLogin(origin, "synthetic-user", "synthetic-password", "", "", "", "Workspace");
        });
        assertFalse(JSON.toJson(login).contains("resolver"));
        assertFalse(JSON.toJson(login).contains("synthetic-password"));
        String message = message("run", "nonce", "https://fixture.invalid", "https://fixture.invalid");
        var output = new ByteArrayOutputStream();
        new BrowserLoginChannel(bytes(message + message), output, login, "run", "nonce", () -> false).serve();
        assertEquals(1, calls.get());
        assertTrue(output.toString(StandardCharsets.UTF_8).contains("synthetic-password"));
    }

    @Test
    void mismatchedFrameRunNonceAndCancellationNeverResolve() {
        var calls = new AtomicInteger();
        var login = BrowserInspectionLogin.deferred("https://fixture.invalid/login", "ai", "", "", "", "Workspace", origin -> {
            calls.incrementAndGet();
            throw new AssertionError("must not resolve");
        });
        for (String message : new String[] {
                message("other", "nonce", "https://fixture.invalid", "https://fixture.invalid"),
                message("run", "wrong", "https://fixture.invalid", "https://fixture.invalid"),
                message("run", "nonce", "https://fixture.invalid", "https://other.invalid"),
                message("run", "nonce", "http://fixture.invalid", "http://fixture.invalid")}) {
            var output = new ByteArrayOutputStream();
            new BrowserLoginChannel(bytes(message), output, login, "run", "nonce", () -> false).serve();
            assertTrue(output.toString(StandardCharsets.UTF_8).contains("CREDENTIAL_RELEASE_DENIED"));
        }
        new BrowserLoginChannel(bytes(message("run", "nonce", "https://fixture.invalid", "https://fixture.invalid")),
                new ByteArrayOutputStream(), login, "run", "nonce", () -> true).serve();
        assertEquals(0, calls.get());
    }

    private static ByteArrayInputStream bytes(String value) { return new ByteArrayInputStream(value.getBytes(StandardCharsets.UTF_8)); }

    @Test
    void stateReturnsOnlyThroughPrivateChannelAndValidatesDestination() {
        var saved = new java.util.concurrent.atomic.AtomicReference<String>();
        var session = new BrowserInspectionSession("https://fixture.invalid/home", "Workspace", null, saved::set);
        String state = "{\"cookies\":[],\"origins\":[]}";
        String message = "HB_SESSION:" + JSON.toJson(Map.of("runId", "run", "releaseToken", "nonce", "origin", "https://fixture.invalid",
                "storageState", JSON.fromJson(state, Object.class))) + "\n";
        var reply = new ByteArrayOutputStream();
        new BrowserLoginChannel(bytes(message), reply, null, session, "run", "nonce", () -> false).serve();
        assertEquals(state, saved.get());
        assertTrue(reply.toString(StandardCharsets.UTF_8).contains("saved"));
        assertFalse(reply.toString(StandardCharsets.UTF_8).contains("cookies"));
        saved.set(null);
        new BrowserLoginChannel(bytes(message.replace("https://fixture.invalid", "https://other.invalid")),
                new ByteArrayOutputStream(), null, session, "run", "nonce", () -> false).serve();
        org.junit.jupiter.api.Assertions.assertNull(saved.get());
    }

    private static String message(String runId, String token, String origin, String frame) {
        return "HB_LOGIN:" + JSON.toJson(Map.of("runId", runId, "releaseToken", token, "origin", origin, "frameOrigin", frame)) + "\n";
    }
}
