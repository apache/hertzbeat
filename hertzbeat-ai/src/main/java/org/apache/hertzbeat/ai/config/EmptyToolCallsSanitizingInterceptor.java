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

import java.io.IOException;
import okhttp3.Interceptor;
import okhttp3.MediaType;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okio.Buffer;
import okio.BufferedSource;
import okio.Okio;
import okio.Source;
import okio.Timeout;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * OkHttp interceptor that strips empty {@code "tool_calls": []} arrays from OpenAI-compatible
 * SSE streaming chunks so Spring AI's chunk merger does not fail with {@link IndexOutOfBoundsException}.
 */
final class EmptyToolCallsSanitizingInterceptor implements Interceptor {

    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();
    private static final String DATA_PREFIX = "data:";
    private static final String DONE_PAYLOAD = "[DONE]";
    private static final String TOOL_CALLS_FIELD = "tool_calls";

    @Override
    public Response intercept(Chain chain) throws IOException {
        Response response = chain.proceed(chain.request());
        ResponseBody body = response.body();
        if (body == null || !isEventStream(body.contentType())) {
            return response;
        }
        ResponseBody sanitizedBody = ResponseBody.create(
                Okio.buffer(new SanitizingSseSource(body.source())),
                body.contentType(),
                -1L);
        return response.newBuilder().body(sanitizedBody).build();
    }

    private static boolean isEventStream(MediaType contentType) {
        return contentType != null
                && "text".equalsIgnoreCase(contentType.type())
                && "event-stream".equalsIgnoreCase(contentType.subtype());
    }

    static String sanitizeSseLine(String line) {
        if (line == null || !line.startsWith(DATA_PREFIX) || !line.contains("\"" + TOOL_CALLS_FIELD + "\"")) {
            return line;
        }
        String payload = line.substring(DATA_PREFIX.length()).trim();
        if (payload.isEmpty() || DONE_PAYLOAD.equals(payload)) {
            return line;
        }
        try {
            JsonNode root = OBJECT_MAPPER.readTree(payload);
            JsonNode choices = root.get("choices");
            if (choices == null || !choices.isArray()) {
                return line;
            }
            boolean modified = false;
            for (JsonNode choice : choices) {
                JsonNode delta = choice.get("delta");
                if (delta instanceof ObjectNode deltaNode) {
                    JsonNode toolCalls = deltaNode.get(TOOL_CALLS_FIELD);
                    if (toolCalls != null && toolCalls.isArray() && toolCalls.isEmpty()) {
                        deltaNode.remove(TOOL_CALLS_FIELD);
                        modified = true;
                    }
                }
            }
            if (!modified) {
                return line;
            }
            return "data: " + OBJECT_MAPPER.writeValueAsString(root);
        } catch (Exception ignored) {
            return line;
        }
    }

    private static final class SanitizingSseSource implements Source {

        private final BufferedSource delegate;
        private final Buffer pending = new Buffer();

        private SanitizingSseSource(BufferedSource delegate) {
            this.delegate = delegate;
        }

        @Override
        public long read(Buffer sink, long byteCount) throws IOException {
            while (pending.size() == 0) {
                String line = delegate.readUtf8Line();
                if (line == null) {
                    return -1L;
                }
                pending.writeUtf8(sanitizeSseLine(line));
                pending.writeByte('\n');
            }
            long toRead = Math.min(byteCount, pending.size());
            sink.write(pending, toRead);
            return toRead;
        }

        @Override
        public Timeout timeout() {
            return delegate.timeout();
        }

        @Override
        public void close() throws IOException {
            delegate.close();
        }
    }
}
