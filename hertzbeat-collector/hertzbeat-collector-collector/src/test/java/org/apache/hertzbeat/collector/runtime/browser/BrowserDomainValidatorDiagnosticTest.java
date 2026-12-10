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
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import org.junit.jupiter.api.Test;

class BrowserDomainValidatorDiagnosticTest {
    private final String id = "11111111-1111-4111-8111-111111111111";
    private final BrowserDomainReply.Binding binding =
            new BrowserDomainReply.Binding(id, id, System.currentTimeMillis() + 120000);

    private JsonObject reply() {
        var value = new JsonObject();
        value.addProperty("id", id);
        value.addProperty("kind", "domainPending");
        value.add("binding", new Gson().toJsonTree(binding));
        value.add(
                "capability",
                new Gson()
                        .toJsonTree(
                                new BrowserDomainReply.Capability(
                                        "VERIFIED",
                                        "managed-target-v1",
                                        "linux-managed-chromium",
                                        id,
                                        "a".repeat(64))));
        value.add("intents", new JsonArray());
        value.add("observations", new JsonArray());
        return value;
    }

    private BrowserDomainReply parse(JsonObject value) {
        return BrowserDomainReply.parse(value, "domainPending", id, binding, null, null, null);
    }

    private void rejected(JsonObject value, String stage) {
        var error = assertThrows(IllegalArgumentException.class, () -> parse(value));
        assertEquals("DOMAIN_INVALID", error.getMessage());
        assertEquals("DOMAIN_REPLY_" + stage, BrowserFlowProcess.diagnosticFailure(error));
        assertFalse(error.toString().contains("private-secret"));
        assertNull(error.getCause());
    }

    @Test
    void envelopeMismatchHasSafeStage() {
        var value = reply();
        value.addProperty("id", "private-secret");
        rejected(value, "ENVELOPE");
    }

    @Test
    void unexpectedPendingFieldRemainsRejected() {
        var value = reply();
        value.addProperty("private-secret", "private-secret");
        rejected(value, "PENDING_FIELDS");
    }

    @Test
    void validWorkerErrorIsDistinctFromLocalValidation() {
        var value = reply();
        value.remove("capability");
        value.remove("intents");
        value.remove("observations");
        value.addProperty("errorCode", "DOMAIN_INVALID");
        rejected(value, "WORKER_ERROR_REPLY");
        value.addProperty("private-secret", "private-secret");
        rejected(value, "ERROR_ENVELOPE");
    }

    @Test
    void unresolvedEmptyAddressesAreValid() {
        var value = reply();
        var row = new JsonObject();
        long now = System.currentTimeMillis();
        row.addProperty("intentId", id);
        row.addProperty("origin", "https://example.com:443");
        row.addProperty("kind", "DOCUMENT");
        row.addProperty("navigation", "TOP");
        row.add("resourceType", JsonNull.INSTANCE);
        row.add("addresses", new JsonArray());
        row.addProperty("port", 443);
        row.addProperty(
                "addressSetFingerprint", BrowserTargetPolicy.fingerprint(java.util.List.of()));
        row.addProperty("generation", id);
        row.addProperty("observedAt", now);
        row.addProperty("expiresAt", now + 30000);
        row.addProperty("private", false);
        row.addProperty("eligibility", "UNRESOLVED");
        value.getAsJsonArray("intents").add(row);
        assertEquals(1, parse(value).intents().size());
        // A fresh intent from a worker clock ahead of the manager still fails the existing lease
        // limit.
        row.addProperty("observedAt", System.currentTimeMillis() + 500);
        row.addProperty("expiresAt", System.currentTimeMillis() + 60500);
        rejected(value, "INTENT_LEASE_TIME");
        row.addProperty("expiresAt", binding.deadline() + 1);
        rejected(value, "INTENT_LEASE_TIME");
    }

    @Test
    void baselineRejectsFreshIntentFromWorkerClockAhead500ms() {
        var value = reply();
        long workerNow = System.currentTimeMillis() + 500;
        var row =
                JsonParser.parseString(
                                """
                                {"intentId":"11111111-1111-4111-8111-111111111111","origin":"https://example.com:443",
                                "kind":"DOCUMENT","navigation":"TOP","resourceType":null,"addresses":[],"port":443,
                                "generation":"11111111-1111-4111-8111-111111111111","private":false,"eligibility":"UNRESOLVED"}
                                """)
                        .getAsJsonObject();
        row.addProperty(
                "addressSetFingerprint", BrowserTargetPolicy.fingerprint(java.util.List.of()));
        row.addProperty("observedAt", workerNow);
        row.addProperty("expiresAt", workerNow + 60000);
        value.getAsJsonArray("intents").add(row);
        assertEquals(
                "DOMAIN_INVALID",
                assertThrows(IllegalArgumentException.class, () -> parse(value)).getMessage());
        row.addProperty("expiresAt", System.currentTimeMillis() + 30000);
        assertEquals(1, parse(value).intents().size());
    }

    @Test
    void allAllowedWorkerErrorsKeepTheirExactPublicCode() {
        for (String code :
                java.util.List.of(
                        "DOMAIN_UNVERIFIED",
                        "DOMAIN_INVALID",
                        "DOMAIN_STALE",
                        "DOMAIN_EXPIRED",
                        "DOMAIN_CLOSED",
                        "DOMAIN_APPLY_FAILED",
                        "DOMAIN_UNSUPPORTED_CONTINUATION",
                        "BROWSER_TARGET_AUTHORIZATION_REQUIRED",
                        "BROWSER_TARGET_HARD_DENY",
                        "BROWSER_TARGET_DNS_UNRESOLVED",
                        "BROWSER_TARGET_LIMIT",
                        "BROWSER_TARGET_WEBSOCKET_UNSUPPORTED",
                        "BROWSER_TARGET_POLICY_CONFLICT",
                        "BROWSER_TARGET_REALM_CHANGED")) {
            var value = reply();
            value.remove("capability");
            value.remove("intents");
            value.remove("observations");
            value.addProperty("errorCode", code);
            var error = assertThrows(IllegalArgumentException.class, () -> parse(value));
            assertEquals(code, error.getMessage());
            assertEquals(
                    "DOMAIN_REPLY_WORKER_ERROR_REPLY", BrowserFlowProcess.diagnosticFailure(error));
            assertNull(error.getCause());
        }
    }

    private JsonObject unresolvedIntent(long observedAt, long expiresAt) {
        var row =
                JsonParser.parseString(
                                """
                                {"intentId":"11111111-1111-4111-8111-111111111111","origin":"https://example.com:443",
                                "kind":"DOCUMENT","navigation":"TOP","resourceType":null,"addresses":[],"port":443,
                                "generation":"11111111-1111-4111-8111-111111111111","private":false,"eligibility":"UNRESOLVED"}
                                """)
                        .getAsJsonObject();
        row.addProperty(
                "addressSetFingerprint", BrowserTargetPolicy.fingerprint(java.util.List.of()));
        row.addProperty("observedAt", observedAt);
        row.addProperty("expiresAt", expiresAt);
        return row;
    }

    @Test
    void baselineAcceptsConservative59SecondsWith500msWorkerSkew() {
        var value = reply();
        long workerNow = System.currentTimeMillis() + 500;
        value.getAsJsonArray("intents").add(unresolvedIntent(workerNow, workerNow + 59000));
        assertEquals(1, parse(value).intents().size());
    }

    @Test
    void baselineAcceptsShortRootClampedConservativeIntent() {
        var value = reply();
        long now = System.currentTimeMillis();
        var shortBinding = new BrowserDomainReply.Binding(id, id, now + 2000);
        value.add("binding", new Gson().toJsonTree(shortBinding));
        value.getAsJsonArray("intents").add(unresolvedIntent(now + 500, shortBinding.deadline()));
        assertEquals(
                1,
                BrowserDomainReply.parse(value, "domainPending", id, shortBinding, null, null, null)
                        .intents()
                        .size());
    }

    @Test
    void baselineStillRejects1500msSkewEvenWithConservative59Seconds() {
        var value = reply();
        long workerNow = System.currentTimeMillis() + 1500;
        value.getAsJsonArray("intents").add(unresolvedIntent(workerNow, workerNow + 59000));
        assertEquals(
                "DOMAIN_INVALID",
                assertThrows(IllegalArgumentException.class, () -> parse(value)).getMessage());
    }

    @Test
    void baselineFiltersExpiredIntentInsteadOfAuthorizingIt() {
        var value = reply();
        long now = System.currentTimeMillis();
        value.getAsJsonArray("intents").add(unresolvedIntent(now - 3000, now - 1000));
        assertTrue(parse(value).intents().isEmpty());
    }
}
