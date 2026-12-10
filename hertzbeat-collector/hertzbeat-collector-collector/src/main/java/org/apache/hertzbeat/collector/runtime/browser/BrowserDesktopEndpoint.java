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
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Set;
import java.util.concurrent.CompletableFuture;

/** Private worker descriptor for the fixed Neko API. Only publicView may leave the owning process boundary. */
record BrowserDesktopEndpoint(URI server, String token, String sessionId, int width, int height, int mediaPort) {
    private static final Set<String> READ_PATHS = Set.of("/api/whoami", "/api/room/keyboard/map",
            "/api/room/keyboard/modifiers", "/api/room/screen", "/api/room/clipboard");

    static BrowserDesktopEndpoint parse(JsonObject value) {
        if (!value.keySet().equals(Set.of("provider", "serverUrl", "token", "sessionId", "width", "height", "mediaPort"))
                || !"neko".equals(string(value, "provider"))) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
        String raw = string(value, "serverUrl");
        if (raw.length() > 128) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
        URI server = URI.create(raw);
        if (!"http".equals(server.getScheme()) || !Set.of("127.0.0.1", "[::1]", "::1").contains(server.getHost())
                || server.getPort() < 1 || server.getPort() > 65535 || server.getRawUserInfo() != null
                || server.getRawQuery() != null || server.getRawFragment() != null || !server.getRawPath().isEmpty()) {
            throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
        }
        String token = string(value, "token");
        String sessionId = string(value, "sessionId");
        if (token.length() > 4096 || !token.matches("[A-Za-z0-9._~+/-]{16,4096}={0,2}") || !sessionId.matches("[A-Za-z0-9_-]{1,128}")) {
            throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
        }
        return new BrowserDesktopEndpoint(server, token, sessionId, number(value, "width", 8192), number(value, "height", 8192),
                number(value, "mediaPort", 65535));
    }

    private static String string(JsonObject value, String key) {
        if (!value.get(key).isJsonPrimitive() || !value.getAsJsonPrimitive(key).isString()) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
        return value.get(key).getAsString();
    }

    private static int number(JsonObject value, String key, int maximum) {
        if (!value.get(key).isJsonPrimitive() || !value.getAsJsonPrimitive(key).isNumber()) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
        int number = value.get(key).getAsBigDecimal().intValueExact();
        if (number < 1 || number > maximum) throw failure("BROWSER_FLOW_PROTOCOL_ERROR");
        return number;
    }

    BrowserWorkspaceReply.Desktop publicView(String base) {
        return new BrowserWorkspaceReply.Desktop("neko", base, sessionId, width, height);
    }

    HttpResponse<byte[]> read(String path, HttpClient client) throws Exception {
        if (!READ_PATHS.contains(path) || client.followRedirects() != HttpClient.Redirect.NEVER) {
            throw failure("WORKSPACE_DESKTOP_PATH_REJECTED");
        }
        return client.send(HttpRequest.newBuilder(server.resolve(path)).timeout(Duration.ofSeconds(4))
                .header("Authorization", "Bearer " + token).header("Accept", "application/json").GET().build(),
                HttpResponse.BodyHandlers.limiting(HttpResponse.BodyHandlers.ofByteArray(), 1_048_576));
    }

    CompletableFuture<WebSocket> connect(HttpClient client, WebSocket.Listener listener) {
        return client.newWebSocketBuilder().connectTimeout(Duration.ofSeconds(4)).header("Authorization", "Bearer " + token)
                .buildAsync(URI.create("ws://" + server.getRawAuthority() + "/api/ws"), listener);
    }

    boolean payloadSafe(byte[] payload) {
        String text = new String(payload, StandardCharsets.UTF_8);
        return !text.contains(token) && !text.contains(server.toString());
    }

    private static IllegalArgumentException failure(String code) { return new IllegalArgumentException(code); }

    @Override public String toString() { return "BrowserDesktopDescriptor[redacted]"; }
}
