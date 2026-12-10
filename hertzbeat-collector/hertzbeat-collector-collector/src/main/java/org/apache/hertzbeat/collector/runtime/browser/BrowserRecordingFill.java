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

import com.google.gson.JsonObject;
import java.util.Set;
import java.util.function.Function;

/** One operator request to fill the login form on the displayed document. */
public record BrowserRecordingFill(String requestId, String frameId, String leaseId) {
    private static final Set<String> ERRORS = Set.of("RECORDING_FILL_FORM_UNAVAILABLE", "RECORDING_FILL_NOT_EMPTY",
            "RECORDING_FILL_UNAVAILABLE", "RECORDING_FILL_UNCONFIRMED", "RECORDING_FILL_STALE");

    public BrowserRecordingFill {
        if (!BrowserPageCommand.validLease(requestId) || !BrowserPageCommand.validId(frameId)
                || !BrowserPageCommand.validLease(leaseId)) throw new IllegalArgumentException("INVALID_RECORDING_FILL");
    }

    void exchange(BrowserInspectionLogin login, long deadline, Runnable checkLease, Function<JsonObject, JsonObject> exchange) {
        if (!login.deferred()) throw new IllegalArgumentException("RECORDING_FILL_UNAVAILABLE");
        checkLease.run();
        var command = new JsonObject();
        command.addProperty("type", "recordingFill");
        command.addProperty("id", requestId);
        command.addProperty("deadline", deadline);
        command.addProperty("frameId", frameId);
        command.addProperty("leaseId", leaseId);
        command.addProperty("origin", login.origin());
        command.addProperty("loginMode", login.mode());
        if ("manual".equals(login.mode())) {
            command.addProperty("usernameLabel", login.usernameLabel());
            command.addProperty("passwordLabel", login.passwordLabel());
            command.addProperty("submitLabel", login.submitLabel());
        }
        var request = exchange.apply(command);
        checkError(request);
        if (!request.keySet().equals(Set.of("kind", "id", "origin", "frameOrigin"))
                || !matches(request, "kind", "recordingCredential") || !matches(request, "id", requestId)
                || !BrowserLoginChannel.sameOrigin(login.origin(), string(request, "origin"))
                || !BrowserLoginChannel.sameOrigin(login.origin(), string(request, "frameOrigin"))) throw invalid();
        var response = new JsonObject();
        response.addProperty("id", requestId);
        try {
            checkLease.run();
            var material = login.release(string(request, "origin"));
            checkLease.run();
            response.addProperty("username", material.username());
            response.addProperty("password", material.password());
        } catch (RuntimeException denied) {
            response.addProperty("denied", true);
            var end = exchange.apply(response);
            if (!errorEnvelope(end) || !matches(end, "error", "RECORDING_FILL_UNAVAILABLE")) throw invalid();
            throw denied;
        }
        var receipt = exchange.apply(response);
        checkError(receipt);
        if (!receipt.keySet().equals(Set.of("kind", "id", "filled")) || !matches(receipt, "kind", "recordingFill")
                || !matches(receipt, "id", requestId) || !receipt.get("filled").isJsonPrimitive()
                || !receipt.getAsJsonPrimitive("filled").isBoolean() || !receipt.get("filled").getAsBoolean()) throw invalid();
    }

    private void checkError(JsonObject reply) {
        if (reply == null) throw invalid();
        if (reply.has("error")) {
            if (!errorEnvelope(reply)) throw invalid();
            throw new IllegalArgumentException(string(reply, "error"));
        }
    }

    private boolean errorEnvelope(JsonObject reply) {
        return reply != null && reply.keySet().equals(Set.of("kind", "id", "error"))
                && matches(reply, "kind", "recordingFill") && matches(reply, "id", requestId)
                && ERRORS.contains(string(reply, "error"));
    }

    private static boolean matches(JsonObject value, String key, String expected) { return expected.equals(string(value, key)); }

    private static String string(JsonObject value, String key) {
        var item = value.get(key);
        return item != null && item.isJsonPrimitive() && item.getAsJsonPrimitive().isString() ? item.getAsString() : "";
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("BROWSER_FLOW_PROTOCOL_ERROR"); }
}
