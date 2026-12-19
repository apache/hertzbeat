/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import org.slf4j.LoggerFactory;

public final class Checkout {
    public static void main(String[] args) throws Exception {
        String tag = System.getenv("OTEL_SERVICE_NAME");
        // The wizard excludes ~ from service names. Keep the whole name in one URL segment.
        String path = "/orders/" + tag.replace('/', '~');
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(path, exchange -> {
            try (exchange) {
                if (!path.equals(exchange.getRequestURI().getRawPath())) {
                    exchange.sendResponseHeaders(404, -1);
                    return;
                }
                String parent = exchange.getRequestHeaders().getFirst("traceparent");
                byte[] body = (tag + " trace-id " + parent.split("-")[1]).getBytes(StandardCharsets.UTF_8);
                LoggerFactory.getLogger("checkout").warn("Shipped " + tag);
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        server.start();
        try (HttpClient client = HttpClient.newHttpClient()) {
            var uri = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + path);
            var response = client.send(HttpRequest.newBuilder(uri).GET().build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200 || !response.body().startsWith(tag + " trace-id ")) {
                throw new IllegalStateException("Correlated order response missing");
            }
            System.out.println("order " + response.body());
        } finally {
            server.stop(0);
        }
    }
}
