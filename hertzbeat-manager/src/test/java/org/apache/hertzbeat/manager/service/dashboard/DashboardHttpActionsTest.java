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

package org.apache.hertzbeat.manager.service.dashboard;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.apache.hertzbeat.manager.dao.SignalDashboardDao;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

class DashboardHttpActionsTest {

    @Test
    void previewIsInertAndOnlyTheApprovedWorkspaceCanSendOneExpandedRequest() throws Exception {
        var calls = new AtomicInteger();
        var received = new AtomicReference<String>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/receive", exchange -> {
            calls.incrementAndGet();
            received.set(exchange.getRequestURI().getRawQuery() + " " + exchange.getRequestHeaders().getFirst("Authorization")
                    + " " + new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            var response = "{\"ok\":true,\"token\":\"private\"}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.start();
        try {
            String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/receive";
            var target = new DashboardActionTargets.Target(url, Set.of("POST"), Set.of(), Map.of("receiver", "RECEIVER_SECRET"), Set.of("ok"));
            var service = new DashboardHttpActions(new DashboardActionTargets(Map.of("blue", List.of(target))),
                    mock(SignalDashboardDao.class), new MockEnvironment().withProperty("RECEIVER_SECRET", "private"));
            var json = JsonMapper.builder().build();
            var action = json.createObjectNode().put("type", "webhook").put("name", "Notify").put("method", "POST")
                    .put("batchMode", "individual").put("contentType", "json").put("credentialRef", "receiver")
                    .put("url", url + "?name=${__data.fields[\"name\"]}").put("bodyTemplate", "{\"sample\":\"${__data.fields[\\\"value\\\"]}\"}");
            var row = json.createObjectNode().put("name", "cpu & io").put("value", 85);
            var prepared = service.prepare("blue", action, row);
            assertEquals(0, calls.get());
            assertFalse(prepared.preview().toString().contains("private"));
            assertThrows(ResponseStatusException.class, () -> service.prepare("red", action, row));
            var receipt = service.send(prepared);
            assertEquals(200, receipt.status());
            assertEquals(1, calls.get());
            assertEquals("name=cpu%20%26%20io Bearer private {\"sample\":85}", received.get());
            assertEquals(Map.of("ok", "true"), receipt.result());
            action.put("url", url + "/other");
            assertThrows(ResponseStatusException.class, () -> service.prepare("blue", action, row));
            assertEquals(1, calls.get());
        } finally {
            server.stop(0);
        }
    }

    @Test
    void savedExecutionBindsTheActionToItsWorkspacePanelAndRevision() {
        var dao = mock(SignalDashboardDao.class);
        var target = new DashboardActionTargets.Target("https://ops.example/check", Set.of("GET"), Set.of(), Map.of(), Set.of());
        var service = new DashboardHttpActions(new DashboardActionTargets(Map.of("blue", List.of(target))), dao, new MockEnvironment());
        var dashboard = new org.apache.hertzbeat.common.entity.manager.SignalDashboardEntity();
        dashboard.setWorkspaceId("blue");
        dashboard.setRevision(7L);
        dashboard.setDocument("""
                {"spec":{"panels":{"p":{"spec":{"plugin":{"spec":{"actions":{"enabled":true,"actionsList":[
                  {"name":"Check","type":"webhook","method":"GET","url":"https://ops.example/check","batchMode":"individual","contentType":"none"}
                ]}}}}}}}}
                """);
        org.mockito.Mockito.when(dao.findByDashboardKey("board")).thenReturn(java.util.Optional.of(dashboard));
        var row = JsonMapper.builder().build().createObjectNode();
        assertEquals(target.url(), service.saved("blue", "board", 7, "p", 0, row).preview().url());
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> service.saved("blue", "board", 6, "p", 0, row)).getStatusCode().value());
        assertEquals(404, assertThrows(ResponseStatusException.class, () -> service.saved("red", "board", 7, "p", 0, row)).getStatusCode().value());
        assertThrows(ResponseStatusException.class, () -> service.saved("blue", "board", 7, "absent", 0, row));
        assertThrows(ResponseStatusException.class, () -> service.saved("blue", "board", 7, "p", 1, row));
    }

}
