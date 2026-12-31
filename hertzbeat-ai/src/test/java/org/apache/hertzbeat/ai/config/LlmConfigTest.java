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

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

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
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.hertzbeat.base.dao.GeneralConfigDao;
import org.apache.hertzbeat.common.entity.dto.ModelProviderConfig;
import org.apache.hertzbeat.common.entity.manager.GeneralConfig;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.junit.jupiter.api.Test;
import org.springframework.ai.chat.client.ChatClient;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.ai.openai.setup.OpenAiSetup;
import org.springframework.ai.tool.annotation.Tool;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.support.GenericApplicationContext;

class LlmConfigTest {

    @Test
    void openAiChatClientSkipsMissingProviderConfig() {
        GeneralConfigDao generalConfigDao = mock(GeneralConfigDao.class);
        when(generalConfigDao.findByType("provider")).thenReturn(null);

        LlmConfig llmConfig = new LlmConfig(generalConfigDao, new GenericApplicationContext());

        assertNull(assertDoesNotThrow(llmConfig::openAiChatClient));
    }

    @Test
    void openAiChatClientSkipsBlankApiKey() {
        GeneralConfigDao generalConfigDao = mock(GeneralConfigDao.class);
        when(generalConfigDao.findByType("provider")).thenReturn(providerConfig(" "));

        LlmConfig llmConfig = new LlmConfig(generalConfigDao, new GenericApplicationContext());

        assertNull(assertDoesNotThrow(llmConfig::openAiChatClient));
    }

    @Test
    void openAiChatClientSkipsInvalidProviderContent() {
        GeneralConfigDao generalConfigDao = mock(GeneralConfigDao.class);
        when(generalConfigDao.findByType("provider")).thenReturn(GeneralConfig.builder()
                .type("provider")
                .content("{")
                .build());

        LlmConfig llmConfig = new LlmConfig(generalConfigDao, new GenericApplicationContext());

        assertNull(assertDoesNotThrow(llmConfig::openAiChatClient));
    }

    @Test
    void openAiChatClientCreatesClientWithConfiguredApiKey() {
        GeneralConfigDao generalConfigDao = mock(GeneralConfigDao.class);
        when(generalConfigDao.findByType("provider")).thenReturn(providerConfig("sk-test"));

        LlmConfig llmConfig = new LlmConfig(generalConfigDao, new GenericApplicationContext());

        assertNotNull(assertDoesNotThrow(llmConfig::openAiChatClient));
    }

    @Test
    void applicationContextStartsWithoutProviderConfig() {
        GeneralConfigDao generalConfigDao = mock(GeneralConfigDao.class);
        when(generalConfigDao.findByType("provider")).thenReturn(null);

        new ApplicationContextRunner()
                .withBean(GeneralConfigDao.class, () -> generalConfigDao)
                .withUserConfiguration(LlmConfig.class, LlmConfigInitializer.class)
                .run(context -> {
                    context.getBean(LlmConfigInitializer.class).run();
                    assertFalse(context.containsBean(LlmConfig.OPEN_AI_CHAT_CLIENT_BEAN_NAME));
                    assertNull(context.getStartupFailure());
                });
    }

    @Test
    void applicationContextStartsWithoutBlankApiKey() {
        GeneralConfigDao generalConfigDao = mock(GeneralConfigDao.class);
        when(generalConfigDao.findByType("provider")).thenReturn(providerConfig(" "));

        new ApplicationContextRunner()
                .withBean(GeneralConfigDao.class, () -> generalConfigDao)
                .withUserConfiguration(LlmConfig.class, LlmConfigInitializer.class)
                .run(context -> {
                    context.getBean(LlmConfigInitializer.class).run();
                    assertFalse(context.containsBean(LlmConfig.OPEN_AI_CHAT_CLIENT_BEAN_NAME));
                    assertNull(context.getStartupFailure());
                });
    }

    @Test
    void openAiChatClientHasNoBeanAnnotation() throws NoSuchMethodException {
        assertFalse(LlmConfig.class.getDeclaredMethod("openAiChatClient").isAnnotationPresent(Bean.class));
    }

    @Test
    void applicationContextRegistersClientWithConfiguredApiKey() {
        GeneralConfigDao generalConfigDao = mock(GeneralConfigDao.class);
        when(generalConfigDao.findByType("provider")).thenReturn(providerConfig("sk-test"));

        new ApplicationContextRunner()
                .withBean(GeneralConfigDao.class, () -> generalConfigDao)
                .withUserConfiguration(LlmConfig.class, LlmConfigInitializer.class)
                .run(context -> {
                    context.getBean(LlmConfigInitializer.class).run();
                    assertTrue(context.containsBean(LlmConfig.OPEN_AI_CHAT_CLIENT_BEAN_NAME));
                    assertNull(context.getStartupFailure());
                });
    }

    @Test
    void openAiStreamingChatHandlesEmptyToolCallsWithoutInterceptor() throws Exception {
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
            ChatClient chatClient = createStreamingChatClient("http://127.0.0.1:" + server.getAddress().getPort() + "/v1");
            List<String> tokens = chatClient.prompt()
                    .user("hi")
                    .stream()
                    .content()
                    .collectList()
                    .block();
            assertEquals("Hello", String.join("", tokens));
        } finally {
            server.stop(0);
        }
    }

    @Test
    void openAiStreamingChatHandlesNonEmptyToolCallsControl() throws Exception {
        String toolCallSse = String.join("\n\n",
                "data: {\"id\":\"chat-1\",\"object\":\"chat.completion.chunk\",\"created\":1797341820,"
                        + "\"model\":\"deepseek-v4.1-flash\",\"choices\":[{\"index\":0,"
                        + "\"delta\":{\"role\":\"assistant\",\"tool_calls\":[{\"index\":0,\"id\":\"call_1\","
                        + "\"type\":\"function\",\"function\":{\"name\":\"ping\",\"arguments\":\"{}\"}}]},"
                        + "\"finish_reason\":\"tool_calls\"}]}",
                "data: [DONE]",
                "");
        String finalSse = String.join("\n\n",
                "data: {\"id\":\"chat-2\",\"object\":\"chat.completion.chunk\",\"created\":1797341821,"
                        + "\"model\":\"deepseek-v4.1-flash\",\"choices\":[{\"index\":0,"
                        + "\"delta\":{\"content\":\"pong\"},\"finish_reason\":\"stop\"}]}",
                "data: [DONE]",
                "");
        AtomicInteger requestCount = new AtomicInteger();

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            String body = requestCount.getAndIncrement() == 0 ? toolCallSse : finalSse;
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "text/event-stream; charset=utf-8");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.start();
        try {
            AtomicInteger toolCalls = new AtomicInteger();
            Object pingTools = new Object() {
                @Tool(description = "ping tool")
                public String ping() {
                    toolCalls.incrementAndGet();
                    return "ok";
                }
            };
            ChatClient chatClient = createStreamingChatClient("http://127.0.0.1:" + server.getAddress().getPort() + "/v1");
            List<String> tokens = chatClient.prompt()
                    .user("ping")
                    .tools(pingTools)
                    .stream()
                    .content()
                    .collectList()
                    .block();
            assertEquals(1, toolCalls.get());
            assertEquals("pong", String.join("", tokens));
        } finally {
            server.stop(0);
        }
    }

    private static ChatClient createStreamingChatClient(String baseUrl) {
        OpenAIClient openAiClient = OpenAiSetup.setupSyncClient(
                baseUrl, "sk-test", null, null, null, null, false, false, null,
                Duration.ofSeconds(60), 10, null, Map.of(), ObservationRegistry.NOOP, Metrics.globalRegistry, List.of());
        OpenAIClientAsync openAiClientAsync = OpenAiSetup.setupAsyncClient(
                baseUrl, "sk-test", null, null, null, null, false, false, null,
                Duration.ofSeconds(60), 10, null, Map.of(), ObservationRegistry.NOOP, Metrics.globalRegistry, List.of());
        OpenAiChatModel model = OpenAiChatModel.builder()
                .openAiClient(openAiClient)
                .openAiClientAsync(openAiClientAsync)
                .options(OpenAiChatOptions.builder()
                        .model("deepseek-v4.1-flash")
                        .temperature(0.3)
                        .apiKey("sk-test")
                        .build())
                .build();
        return ChatClient.create(model);
    }

    private static GeneralConfig providerConfig(String apiKey) {
        ModelProviderConfig providerConfig = new ModelProviderConfig();
        providerConfig.setCode("openai");
        providerConfig.setApiKey(apiKey);
        return GeneralConfig.builder()
                .type("provider")
                .content(JsonUtil.toJson(providerConfig))
                .build();
    }
}
