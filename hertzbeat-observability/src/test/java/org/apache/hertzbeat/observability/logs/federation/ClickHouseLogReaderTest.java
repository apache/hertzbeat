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

package org.apache.hertzbeat.observability.logs.federation;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class ClickHouseLogReaderTest {
    @Test
    void reportsMalformedJsonFromReachableSource() throws Exception {
        var failure = queryFailingSource(200, null, "{");
        assertEquals("source_malformed:east", failure.getReason());
        assertEquals(HttpStatus.BAD_GATEWAY, failure.getStatusCode());
    }

    @ParameterizedTest
    @CsvSource({"500, 497, source_denied", "500, 241, source_unavailable", "403, , source_denied", "401, , source_denied"})
    void classifiesProviderFailure(int status, String exceptionCode, String reason) throws Exception {
        var failure = queryFailingSource(status, exceptionCode, "");
        assertEquals(reason + ":east", failure.getReason());
        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, failure.getStatusCode());
    }

    @Test
    void acceptsOneScopedEventAndRejectsCrossWorkspaceOrLateRows() throws Exception {
        String body = """
                {"rows":1,"data":[{"event_id":"payment-1","time_ns":"1000000","workspace_id":"default",
                 "service":"payments","status":"INFO","raw":"accepted"}]}
                """;
        var events = query(200, null, body);
        assertEquals(List.of(new FederatedLogResult.Event("payment-1", "1000000", "payments", "INFO", "accepted")), events);
        assertEquals("source_malformed:east", queryFailingSource(200, null, body.replace("default", "another")).getReason());
        assertEquals("source_malformed:east", queryFailingSource(200, null, body.replace("1000000", "2000000")).getReason());
    }

    private ResponseStatusException queryFailingSource(int status, String exceptionCode, String content) {
        return assertThrows(ResponseStatusException.class, () -> query(status, exceptionCode, content));
    }

    private List<FederatedLogResult.Event> query(int status, String exceptionCode, String content) throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        try {
            server.createContext("/", exchange -> {
                if (exceptionCode != null) {
                    exchange.getResponseHeaders().set("X-ClickHouse-Exception-Code", exceptionCode);
                }
                byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(status, bytes.length);
                try (var response = exchange.getResponseBody()) {
                    response.write(bytes);
                }
            });
            server.start();
            var address = URI.create("http://127.0.0.1:" + server.getAddress().getPort());
            var source = new FederatedLogSources.Source("east", "default", "logs", address, "logs.events", "reader", "test");
            return new ClickHouseLogReader().read(source, 1, 2, "payments", "INFO");
        } finally {
            server.stop(0);
        }
    }
}
