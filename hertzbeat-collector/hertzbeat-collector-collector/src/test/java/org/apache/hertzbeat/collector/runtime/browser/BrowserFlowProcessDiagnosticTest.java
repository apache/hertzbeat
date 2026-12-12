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
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.google.gson.JsonParser;
import java.util.UUID;

import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeoutException;
import org.junit.jupiter.api.Test;

class BrowserFlowProcessDiagnosticTest {
    @Test
    void knownDiagnosticPreservesOriginalErrorAndBindingValidation() {
        String id = UUID.randomUUID().toString();
        String lease = UUID.randomUUID().toString();
        String context = UUID.randomUUID().toString();
        long deadline = System.currentTimeMillis() + 10000;
        var binding = new BrowserDomainReply.Binding(lease, context, deadline);
        var raw = JsonParser.parseString("{\"id\":\"" + id + "\",\"kind\":\"domainPending\",\"binding\":{\"leaseId\":\""
                + lease + "\",\"contextId\":\"" + context + "\",\"deadline\":" + deadline
                + "},\"errorCode\":\"BROWSER_TARGET_POLICY_CONFLICT\",\"diagnostic\":\"PUBLIC_DOCUMENT_PIN\"}").getAsJsonObject();
        var sanitized = BrowserFlowProcess.diagnosticEnvelope(raw);
        assertEquals("PUBLIC_DOCUMENT_PIN", raw.get("diagnostic").getAsString());
        var failure = assertThrows(IllegalArgumentException.class,
                () -> BrowserDomainReply.parse(sanitized, "domainPending", id, binding, null, null, null));
        assertEquals("BROWSER_TARGET_POLICY_CONFLICT", failure.getMessage());
        var wrongId = assertThrows(IllegalArgumentException.class,
                () -> BrowserDomainReply.parse(sanitized, "domainPending", UUID.randomUUID().toString(), binding, null, null, null));
        assertEquals("DOMAIN_INVALID", wrongId.getMessage());
        raw.addProperty("diagnostic", "https://private.example/?token=secret");
        assertSame(raw, BrowserFlowProcess.diagnosticEnvelope(raw));
        assertThrows(IllegalArgumentException.class,
                () -> BrowserDomainReply.parse(raw, "domainPending", id, binding, null, null, null));
    }

    @Test
    void onlyKnownDomainCodesCanReachDiagnostics() {
        assertEquals("DOMAIN_STALE", BrowserFlowProcess.diagnosticDomainCode("DOMAIN_STALE"));
        assertEquals("UNKNOWN", BrowserFlowProcess.diagnosticDomainCode("DOMAIN_PRIVATE_TOKEN"));
        assertEquals("UNKNOWN", BrowserFlowProcess.diagnosticDomainCode("https://private.example/?token=secret"));
        assertEquals("UNKNOWN", BrowserFlowProcess.diagnosticDomainCode(null));
    }

    @Test
    void throwableMessagesAndCausesNeverReachDiagnostics() {
        assertEquals("TIMEOUT", BrowserFlowProcess.diagnosticFailure(new TimeoutException("secret")));
        assertEquals("INTERRUPTED", BrowserFlowProcess.diagnosticFailure(new InterruptedException("secret")));
        assertEquals("WORKER_IO", BrowserFlowProcess.diagnosticFailure(new ExecutionException(new IllegalStateException("secret"))));
        assertEquals("PROTOCOL_OR_LEASE", BrowserFlowProcess.diagnosticFailure(new IllegalArgumentException("secret")));
        assertEquals("UNAVAILABLE", BrowserFlowProcess.diagnosticFailure(new IllegalStateException("secret")));
    }
}
