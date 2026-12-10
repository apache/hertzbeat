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

import com.google.gson.JsonObject;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class BrowserRecordingFillTest {
    private final String origin = "https://example.com";
    private final BrowserRecordingFill command = new BrowserRecordingFill(UUID.randomUUID().toString(), "frame-1", UUID.randomUUID().toString());

    @Test
    void sendsMaterialOnlyAfterTheBoundOriginAndFrameAreAcknowledged() {
        var releases = new AtomicInteger();
        var exchanges = new AtomicInteger();
        var login = BrowserInspectionLogin.deferred(origin, "ai", "", "", "", "Welcome", actual -> {
            assertEquals(origin, actual);
            releases.incrementAndGet();
            return new BrowserInspectionLogin(origin, "demo-account", "demo-value", "", "", "", "Welcome");
        });
        command.exchange(login, 100, () -> { }, message -> {
            if (exchanges.getAndIncrement() == 0) {
                assertFalse(message.has("username"));
                assertFalse(message.has("password"));
                return request(origin);
            }
            assertEquals(Set.of("id", "username", "password"), message.keySet());
            var receipt = envelope("recordingFill");
            receipt.addProperty("filled", true);
            return receipt;
        });
        assertEquals(1, releases.get());
        assertEquals(2, exchanges.get());
    }

    @Test
    void rejectsAnotherFrameBeforeReleasingAnAccount() {
        var login = BrowserInspectionLogin.deferred(origin, "ai", "", "", "", "Welcome", actual -> {
            throw new AssertionError("Unexpected release");
        });
        assertThrows(IllegalArgumentException.class, () -> command.exchange(login, 100, () -> { },
                message -> request("https://other.example")));
    }

    @Test
    void drainsTheWorkerWhenAuthorizationChanged() {
        var exchanges = new AtomicInteger();
        var login = BrowserInspectionLogin.deferred(origin, "ai", "", "", "", "Welcome", actual -> {
            throw new IllegalStateException("CREDENTIAL_REVOKED");
        });
        assertThrows(IllegalStateException.class, () -> command.exchange(login, 100, () -> { }, message -> {
            if (exchanges.getAndIncrement() == 0) return request(origin);
            assertEquals(Set.of("id", "denied"), message.keySet());
            assertTrue(message.get("denied").getAsBoolean());
            var receipt = envelope("recordingFill");
            receipt.addProperty("error", "RECORDING_FILL_UNAVAILABLE");
            return receipt;
        }));
        assertEquals(2, exchanges.get());
    }

    private JsonObject request(String frameOrigin) {
        var reply = envelope("recordingCredential");
        reply.addProperty("origin", origin);
        reply.addProperty("frameOrigin", frameOrigin);
        return reply;
    }

    private JsonObject envelope(String kind) {
        var reply = new JsonObject();
        reply.addProperty("id", command.requestId());
        reply.addProperty("kind", kind);
        return reply;
    }
}
