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

package org.apache.hertzbeat.ai.config;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.openai.client.OpenAIClient;
import com.openai.client.OpenAIClientAsync;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.Metrics;
import io.micrometer.observation.ObservationRegistry;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.ai.chat.client.ChatClient;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.ai.openai.setup.OpenAiSetup;

class EmptyToolCallsSanitizingInterceptorTest {

    @Test
    void sanitizeSseLineRemovesEmptyToolCallsFromDelta() {
        String input = "data: {\"id\":\"1\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,"
                + "\"delta\":{\"content\":\"Hello\",\"tool_calls\":[]},\"finish_reason\":null}]}";

        String sanitized = EmptyToolCallsSanitizingInterceptor.sanitizeSseLine(input);

        assertFalse(sanitized.contains("\"tool_calls\""));
        assertTrue(sanitized.contains("\"content\":\"Hello\""));
    }

    @Test
    void sanitizeSseLinePreservesNonEmptyToolCalls() {
        String input = "data: {\"id\":\"1\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,"
                + "\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"type\":\"function\"}]},\"finish_reason\":null}]}";

        String sanitized = EmptyToolCallsSanitizingInterceptor.sanitizeSseLine(input);

        assertEquals(input, sanitized);
    }

    @Test
    void sanitizeSseLineDoesNotCorruptContentContainingToolCallsText() {
        String input = "data: {\"id\":\"1\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,"
                + "\"delta\":{\"content\":\"literal \\\"tool_calls\\\":[] text\"},\"finish_reason\":null}]}";

        String sanitized = EmptyToolCallsSanitizingInterceptor.sanitizeSseLine(input);

        assertEquals(input, sanitized);
    }

    @Test
    void sanitizeSseLinePreservesDoneMarkerAndInvalidJson() {
        assertEquals("data: [DONE]", EmptyToolCallsSanitizingInterceptor.sanitizeSseLine("data: [DONE]"));
        assertEquals("data: {not-json \"tool_calls\":[]",
                EmptyToolCallsSanitizingInterceptor.sanitizeSseLine("data: {not-json \"tool_calls\":[]"));
    }

    @Test
    void openAiStreamingChatSucceedsWhenGatewayReturnsEmptyToolCalls() throws Exception {
        String chunk1 = "data: {\"id\":\"chat-1\",\"object\":\"chat.completion.chunk\",\"created\":1797341820,"
                + "\"model\":\"deepseek-v4.1-flash\",\"choices\":[{\"index\":0,"
                + "\"delta\":{\"reasoning_content\":\"...\"},\"finish_reason\":null}]}";
        String chunk2 = "data: {\"id\":\"chat-1\",\"object\":\"chat.completion.chunk\",\"created\":1797341821,"
                + "\"model\":\"deepseek-v4.1-flash\",\"choices\":[{\"index\":0,"
                + "\"delta\":{\"content\":\"Hello\",\"extra_fields\":null,\"function_call\":null,"
                + "\"reasoning_content\":\"\",\"refusal\":\"\",\"tool_calls\":[]},"
                + "\"finish_reason\":null,\"logprobs\":null}],\"usage\":null}";
        String chunk3 = "data: {\"id\":\"chat-1\",\"object\":\"chat.completion.chunk\",\"created\":1797341821,"
                + "\"model\":\"deepseek-v4.1-flash\",\"choices\":[{\"index\":0,"
                + "\"delta\":{\"content\":\"\",\"extra_fields\":null,"
                + "\"function_call\":{\"arguments\":\"\",\"name\":\"\"},\"reasoning_content\":\"\","
                + "\"refusal\":\"\",\"role\":\"assistant\",\"tool_calls\":[]},"
                + "\"finish_reason\":\"stop\",\"logprobs\":null}],\"usage\":null}";
        String sseBody = String.join("\n\n", chunk1, chunk2, chunk3, "data: [DONE]", "");

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            byte[] bytes = sseBody.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "text/event-stream; charset=utf-8");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.start();
        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1";
            List<org.springframework.ai.openai.http.okhttp.OpenAiHttpClientBuilderCustomizer> customizers =
                    List.of(builder -> builder.interceptor(new EmptyToolCallsSanitizingInterceptor()));
            OpenAIClient openAiClient = OpenAiSetup.setupSyncClient(
                    baseUrl,
                    "sk-test",
                    null,
                    null,
                    null,
                    null,
                    false,
                    false,
                    null,
                    Duration.ofSeconds(10),
                    1,
                    null,
                    Map.of(),
                    ObservationRegistry.NOOP,
                    Metrics.globalRegistry,
                    customizers);
            OpenAIClientAsync openAiClientAsync = OpenAiSetup.setupAsyncClient(
                    baseUrl,
                    "sk-test",
                    null,
                    null,
                    null,
                    null,
                    false,
                    false,
                    null,
                    Duration.ofSeconds(10),
                    1,
                    null,
                    Map.of(),
                    ObservationRegistry.NOOP,
                    Metrics.globalRegistry,
                    customizers);

            OpenAiChatModel chatModel = OpenAiChatModel.builder()
                    .openAiClient(openAiClient)
                    .openAiClientAsync(openAiClientAsync)
                    .options(OpenAiChatOptions.builder().model("deepseek-v4.1-flash").apiKey("sk-test").build())
                    .build();

            String result = ChatClient.create(chatModel)
                    .prompt("hello")
                    .stream()
                    .content()
                    .collectList()
                    .map(chunks -> String.join("", chunks))
                    .block(Duration.ofSeconds(10));

            assertEquals("Hello", result);
        } finally {
            server.stop(0);
        }
    }
}
