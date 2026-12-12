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

package org.apache.hertzbeat.manager.controller;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.SocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** The SDK sees a same-origin API; the browser never receives the upstream URL, bearer or cookies. */
@RestController
@RequestMapping({BrowserDesktopRoutes.WORKFLOW, BrowserDesktopRoutes.OPERATOR})
public class InspectionBrowserDesktopController {
    static final int MAX_PAYLOAD = 1_048_576;
    static final HttpClient HTTP = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1)
            .connectTimeout(Duration.ofSeconds(3)).followRedirects(HttpClient.Redirect.NEVER).proxy(new ProxySelector() {
                @Override public List<Proxy> select(URI uri) { return List.of(Proxy.NO_PROXY); }

                @Override public void connectFailed(URI uri, SocketAddress address, IOException error) { }
            }).build();
    private final BrowserDesktopRoutes routes;
    private final HttpClient client;

    @Autowired
    public InspectionBrowserDesktopController(BrowserDesktopRoutes routes) { this(routes, HTTP); }

    InspectionBrowserDesktopController(BrowserDesktopRoutes routes, HttpClient client) {
        this.routes = routes;
        this.client = client;
    }

    @GetMapping({"/api/whoami", "/api/room/keyboard/map", "/api/room/keyboard/modifiers", "/api/room/screen", "/api/room/clipboard"})
    public ResponseEntity<byte[]> read(HttpServletRequest request) {
        String actor = InspectionBrowserWorkspaceController.actor();
        if (!"GET".equals(request.getMethod())) throw new InspectionBrowserFlows.WorkspaceException(405, "WORKSPACE_DESKTOP_PATH_REJECTED");
        if (request.getQueryString() != null) throw new InspectionBrowserFlows.WorkspaceException(400, "WORKSPACE_DESKTOP_PATH_REJECTED");
        String uri = request.getRequestURI().substring(request.getContextPath().length());
        int suffix = uri.lastIndexOf("/api/");
        var access = routes.resolve(uri.substring(0, suffix), actor);
        String path = uri.substring(suffix);
        try {
            var reply = access.read(path, client);
            if (reply.statusCode() < 200 || reply.statusCode() >= 300) {
                throw new InspectionBrowserFlows.WorkspaceException(502, "WORKSPACE_DESKTOP_UPSTREAM_REJECTED");
            }
            byte[] payload = reply.body();
            if (payload.length > MAX_PAYLOAD || !access.payloadSafe(payload)) {
                throw new InspectionBrowserFlows.WorkspaceException(502, "WORKSPACE_DESKTOP_UPSTREAM_REJECTED");
            }
            access.check();
            return ResponseEntity.ok().header("Cache-Control", "no-store").header("X-Content-Type-Options", "nosniff")
                    .contentType(MediaType.APPLICATION_JSON).body(payload);
        } catch (InspectionBrowserFlows.WorkspaceException denied) {
            throw denied;
        } catch (Exception unavailable) {
            if (unavailable instanceof InterruptedException) Thread.currentThread().interrupt();
            throw new InspectionBrowserFlows.WorkspaceException(502, "WORKSPACE_DESKTOP_UNAVAILABLE");
        }
    }

    @ExceptionHandler(InspectionBrowserFlows.WorkspaceException.class)
    public ResponseEntity<Message<Void>> workspaceError(InspectionBrowserFlows.WorkspaceException error) {
        return ResponseEntity.status(error.status()).header("Cache-Control", "no-store")
                .body(Message.fail(org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE, error.getMessage()));
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Message<Void>> denied() {
        return ResponseEntity.status(403).header("Cache-Control", "no-store")
                .body(Message.fail(org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE, "INSPECTION_ADMIN_REQUIRED"));
    }
}
