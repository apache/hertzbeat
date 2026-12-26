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

package org.apache.hertzbeat.collector.collect.redfish;

import static org.junit.jupiter.api.Assertions.assertEquals;

import com.sun.net.httpserver.HttpServer;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.http.HttpStatus;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.core.type.TypeReference;

/**
 * Test case for {@link RedfishClient}
 */
class RedfishClientTest {

    private HttpServer server;

    private final AtomicReference<String> sessionRequestBody = new AtomicReference<>();

    @BeforeEach
    void startServer() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(RedfishClient.REDFISH_SESSION_SERVICE, exchange -> {
            try (InputStream in = exchange.getRequestBody()) {
                sessionRequestBody.set(new String(in.readAllBytes(), StandardCharsets.UTF_8));
            }
            exchange.getResponseHeaders().add("Location", RedfishClient.REDFISH_SESSION_SERVICE + "/1");
            exchange.getResponseHeaders().add("X-Auth-Token", "token");
            exchange.sendResponseHeaders(HttpStatus.SC_CREATED, -1);
            exchange.close();
        });
        server.start();
    }

    @AfterEach
    void stopServer() {
        server.stop(0);
    }

    @Test
    void sessionRequestKeepsCredentialsWithJsonSpecialCharacters() throws Exception {
        String username = "ops\"admin";
        String password = "p\\a\"ss\tword";

        new RedfishClient("http://127.0.0.1", server.getAddress().getPort(), username, password, 3000).connect();

        Map<String, String> credentials = JsonUtil.fromJson(sessionRequestBody.get(), new TypeReference<Map<String, String>>() {});
        assertEquals(Map.of("UserName", username, "Password", password), credentials);
    }
}
