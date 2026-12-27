/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.manager.service.entity;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ConcurrentLinkedQueue;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class ServiceEvidenceProviderTest {
    private final EntityWorkspaceAccessService access = mock();
    private final ObservedServiceCatalog catalog = new ObservedServiceCatalog(access, null, null, null, null, null, null, null, null);
    private final ConcurrentLinkedQueue<String> requests = new ConcurrentLinkedQueue<>();
    private HttpServer server;
    private String endpoint;

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        endpoint = "http://127.0.0.1:" + server.getAddress().getPort() + "/api";
        server.createContext("/api/", exchange -> {
            String operation = exchange.getRequestURI().getPath();
            String workspace = exchange.getRequestHeaders().getFirst("X-Scope-OrgID");
            String input = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            requests.add(workspace + " " + URLDecoder.decode(exchange.getRequestURI().toString(), StandardCharsets.UTF_8) + " " + input);
            String response = switch (operation) {
                case "/api/allocation/compute" -> "{\"code\":200,\"data\":[]}";
                case "/api/querier.v1.QuerierService/Series" -> """
                        {"labelsSet":[{"labels":[{"name":"__profile_type__","value":"process_cpu:cpu:nanoseconds:cpu:nanoseconds"}]}]}
                        """;
                case "/api/querier.v1.QuerierService/SelectMergeStacktraces" -> """
                        {"flamegraph":{"total":"100","names":["all"],"levels":[{"values":["0","100","100","0"]}]}}
                        """;
                default -> "";
            };
            byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(bytes.length > 0 ? 200 : 404, bytes.length);
            try (var output = exchange.getResponseBody()) {
                output.write(bytes);
            }
        });
        server.start();
        when(access.currentRequestWorkspaceId()).thenReturn("sales");
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void onlyQueriesOpenCostForTheConfiguredWorkspaceAndWholeSeconds() {
        var costs = new OpenCostService(access, catalog, endpoint, "sales", "local", "USD");
        assertTrue(costs.configured());
        assertEquals(0, costs.allocation(1_300, 4_600, "checkout", "shop", "prod").containerCount());
        String request = requests.remove();
        assertTrue(request.contains("/api/allocation/compute?window=2,4&includeIdle=false"));
        assertTrue(request.contains("cluster:\"local\"+namespace:\"shop\"+label[app_kubernetes_io_name]:\"checkout\""));
        assertTrue(request.contains("label[deployment_environment_name]:\"prod\""));
        assertEquals(0, costs.allocation(1_300, 4_600, "checkout", null, "prod").containerCount());
        when(access.currentRequestWorkspaceId()).thenReturn("finance");
        assertFalse(costs.configured());
        assertThrows(TelemetryStorageUnavailableException.class, () -> costs.allocation(1_300, 4_600, "checkout", "shop", "prod"));
        assertTrue(requests.isEmpty());
    }

    @Test
    void preservesTheWorkspaceAndExactDeploymentForInventoryAndStackReads() {
        var profiles = new ServiceProfilingService(catalog, endpoint);
        var inventory = profiles.inventory(1_000, 2_000, "checkout", "shop", "prod");
        assertTrue(inventory.configured());
        assertEquals(1, inventory.types().size());
        var graph = profiles.flameGraph(1_000, 2_000, "checkout", "shop", "prod", inventory.types().getFirst().id());
        assertEquals(100L, graph.total());
        assertEquals(2, requests.size());
        for (String request : requests) {
            assertTrue(request.startsWith("sales /api/querier.v1.QuerierService/"));
            assertTrue(request.contains("service_name=\\\"checkout\\\",service_namespace=\\\"shop\\\",deployment_environment_name=\\\"prod\\\""));
            assertTrue(request.contains("\"start\":\"1000\""));
            assertTrue(request.contains("\"end\":\"1999\""));
        }
    }
}
