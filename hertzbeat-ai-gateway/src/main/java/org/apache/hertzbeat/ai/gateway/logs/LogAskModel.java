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

package org.apache.hertzbeat.ai.gateway.logs;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.json.JsonMapper;
import java.time.Clock;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.Set;
import java.util.UUID;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeControl;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeModelClient;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeModelRequest;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeModelResponse;
import org.apache.hertzbeat.ai.gateway.runtime.RuntimePrompt;
import org.springframework.stereotype.Component;

/** Translates operator text without including records, other draft filters, or model tools. */
@Component
final class LogAskModel {
    static final JsonMapper JSON = JsonMapper.builder().enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).build();
    private static final Set<String> KEYS = Set.of("service", "status", "contains");
    private static final Map<String, String> FIELD_HELP = Map.of(
            "service", "service = copy the literal service name",
            "status", "status = the severity (warnings = WARN, errors = ERROR; also INFO, TRACE, DEBUG, FATAL)",
            "contains", "contains = copy the exact quoted message text");
    private static final Map<String, String> EXAMPLES = Map.of(
            "service", "\"service\":\"inventory\"", "status", "\"status\":\"DEBUG\"", "contains", "\"contains\":\"busy\"");
    private final AgentRuntimeModelClient client;

    LogAskModel(AgentRuntimeModelClient client) {
        this.client = client;
    }

    String translate(String question) {
        var fields = LogAskSelection.promptFields(question);
        if (fields.isEmpty()) {
            return null;
        }
        String instructions = "Extract the following fields as JSON. " + fields.stream().map(FIELD_HELP::get).collect(Collectors.joining(". "))
                + ". Output only these fields. An example of the JSON format is {" + fields.stream().map(EXAMPLES::get).collect(Collectors.joining(", "))
                + "}. Return {} for unsupported questions.";
        String content = "Question: " + question + "\nRequested fields: " + String.join(", ", fields) + "\nAnswer:";
        var block = RuntimePrompt.Block.builder().role(RuntimePrompt.Role.USER).frame(RuntimePrompt.Frame.TARGET).content(content).build();
        var prompt = RuntimePrompt.builder().instructions(instructions).blocks(List.of(block)).build();
        var request = AgentRuntimeModelRequest.builder().prompt(prompt).temperature(0.0).maxCompletionTokens(160).build();
        String id = UUID.randomUUID().toString();
        try (var control = new AgentRuntimeControl(id, id, Clock.systemUTC())) {
            var response = client.stream(request, control, ignored -> { });
            return response.getType() == AgentRuntimeModelResponse.ResponseType.FINAL_ANSWER
                    ? validatedExpression(question, response.getFinalAnswer()) : null;
        }
    }

    static String validatedExpression(String question, String answer) {
        if (answer == null || answer.length() > 2048) {
            return null;
        }
        try {
            String json = answer.strip().replaceFirst("^```(?:json)?\\s*", "").replaceFirst("\\s*```$", "");
            JsonNode node = JSON.readTree(json);
            if (node == null || !node.isObject()) {
                return null;
            }
            for (var entry : node.properties()) {
                JsonNode value = entry.getValue();
                if (!KEYS.contains(entry.getKey()) || !value.isNull() && (!value.isTextual() || value.textValue().isBlank() || value.textValue().length() > 256
                        || value.textValue().codePoints().anyMatch(Character::isISOControl))) {
                    return null;
                }
            }
            return new LogAskSelection(node.path("service").textValue(), node.path("status").textValue(),
                    node.path("contains").textValue()).expression(question);
        } catch (JsonProcessingException invalid) {
            return null;
        }
    }
}
