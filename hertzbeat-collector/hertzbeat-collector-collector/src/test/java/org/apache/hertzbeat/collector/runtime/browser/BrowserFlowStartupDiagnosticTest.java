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

import com.google.gson.JsonParser;
import java.util.concurrent.ExecutionException;
import org.junit.jupiter.api.Test;

class BrowserFlowStartupDiagnosticTest {
    @Test
    void projectsActualWorkerResultShapeWithoutAcceptingIt() {
        var reply = JsonParser.parseString("""
                {"kind":"result","result":{"status":"FAILED","stage":"BROWSER_START",
                  "failureKind":"RUNTIME_FAILURE","diagnostic":{"errorName":"Error",
                  "errorCode":"BROWSER_EGRESS_UNVERIFIED"}}}
                """).getAsJsonObject();
        assertEquals("status=FAILED,stage=BROWSER_START,failure=RUNTIME_FAILURE,code=BROWSER_EGRESS_UNVERIFIED",
                BrowserFlowProcess.startupResultMetadata(reply));
    }

    @Test
    void unknownAndWronglyTypedFieldsCannotEscapeFixedProjection() {
        var reply = JsonParser.parseString("""
                {"kind":"result","result":{"status":"secret-value","stage":{"secret":"hidden"},
                  "failureKind":"secret-value","diagnostic":{"errorCode":"https://secret.invalid/",
                  "errorName":"secret-value","message":"secret-value"}}}
                """).getAsJsonObject();
        String projection = BrowserFlowProcess.startupResultMetadata(reply);
        assertEquals("status=OTHER,stage=OTHER,failure=OTHER,code=OTHER", projection);
        assertFalse(projection.contains("secret"));
        assertEquals("status=NONE,stage=NONE,failure=NONE,code=NONE", BrowserFlowProcess.startupResultMetadata(null));
    }

    @Test
    void envelopeProjectionNeverPrintsIdsOrArbitraryWorkerErrors() {
        var reply = JsonParser.parseString("{\"kind\":\"error\",\"id\":\"secret-id\",\"error\":\"secret-error\"}").getAsJsonObject();
        assertEquals("kind=error,error=OTHER,idPresent=true,idMatches=false", BrowserFlowProcess.startupEnvelopeMetadata(reply, "expected"));
        reply.remove("id");
        assertEquals("kind=error,error=OTHER,idPresent=false,idMatches=false", BrowserFlowProcess.startupEnvelopeMetadata(reply, "expected"));
    }

    @Test
    void unwrapsOnlyBoundedKnownCausesWithoutPrintingMessages() {
        assertEquals("EOF", BrowserFlowProcess.startupFailureCategory(new ExecutionException(new IllegalArgumentException("BROWSER_FLOW_CLOSED"))));
        assertEquals("BOOTSTRAP_UNVERIFIED", BrowserFlowProcess.startupFailureCategory(new ExecutionException(new IllegalArgumentException("DOMAIN_UNVERIFIED"))));
        assertEquals("MALFORMED_JSON", BrowserFlowProcess.startupFailureCategory(new ExecutionException(new com.google.gson.JsonSyntaxException("secret-value"))));
        assertEquals("OTHER", BrowserFlowProcess.startupFailureCategory(new ExecutionException(new IllegalArgumentException("secret-value"))));
        assertEquals("IO", BrowserFlowProcess.startupFailureCategory(new java.io.IOException("secret-value")));
    }

    @Test
    void identifiesTheOwnedOpeningDeadlineCancellationAndKnownTargetDecision() {
        assertEquals("TIMEOUT", BrowserFlowProcess.startupFailureCategory(new IllegalArgumentException("RUNTIME_TIMEOUT")));
        assertEquals("CANCELLED", BrowserFlowProcess.startupFailureCategory(new IllegalArgumentException("RUNTIME_CANCELLED")));
        var blocked = new ExecutionException(new IllegalArgumentException("BROWSER_TARGET_DNS_UNRESOLVED"));
        assertEquals("BROWSER_TARGET_DNS_UNRESOLVED", BrowserFlowProcess.startupFailureCategory(blocked));
        assertEquals("OTHER", BrowserFlowProcess.startupFailureCategory(new IllegalArgumentException("BROWSER_TARGET_PRIVATE_TEXT")));
    }
}
