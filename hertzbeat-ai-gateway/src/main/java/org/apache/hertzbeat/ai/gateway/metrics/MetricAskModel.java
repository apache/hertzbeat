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

package org.apache.hertzbeat.ai.gateway.metrics;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import com.fasterxml.jackson.databind.cfg.CoercionAction;
import com.fasterxml.jackson.databind.cfg.CoercionInputShape;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.fasterxml.jackson.databind.type.LogicalType;
import java.time.Clock;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeControl;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeModelClient;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeModelRequest;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeModelResponse;
import org.apache.hertzbeat.ai.gateway.runtime.RuntimePrompt;
import org.springframework.stereotype.Component;

/** Runs one tool-free completion and checks its entire proposed edit against scoped evidence. */
@Component
final class MetricAskModel {
    static final ObjectMapper JSON = JsonMapper.builder().enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
            .withCoercionConfig(LogicalType.Textual, config -> config.setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail)
                    .setCoercion(CoercionInputShape.Integer, CoercionAction.Fail).setCoercion(CoercionInputShape.Float, CoercionAction.Fail))
            .withCoercionConfig(Integer.class, config -> config.setCoercion(CoercionInputShape.String, CoercionAction.Fail)).build();
    private static final ObjectReader CHOICE = JSON.readerFor(Choice.class).with(DeserializationFeature.FAIL_ON_MISSING_CREATOR_PROPERTIES);
    private static final String INSTRUCTIONS = """
            You translate metric questions into an editable JSON row. Respond with JSON only.
            Use these four output keys: metric, aggregation, groupBy, filterIds.
            The metric is the exact native metric supplied. Aggregation is max, min, avg, sum, count or null.
            "groupBy" lists the label names requested after "by". "filterIds" lists integers for the matching numbered conditions.
            Example:
            Question: Show the total errors for the public tier by region
            Native metric: http_errors
            Group fields: tier, region, host
            Observed conditions: 1. tier = "public"
            Answer: {"metric":"http_errors","aggregation":"sum","groupBy":["region"],"filterIds":[1]}
            Example:
            Question: What is the minimum size?
            Native metric: payload_size
            Group fields: host, region
            Observed conditions: (none)
            Answer: {"metric":"payload_size","aggregation":"min","groupBy":[],"filterIds":[]}
            If a requested condition cannot be represented, answer {}.
            """;
    private final AgentRuntimeModelClient client;

    MetricAskModel(AgentRuntimeModelClient client) {
        this.client = client;
    }

    MetricAskProposal generate(String question, MetricAskQuestion clauses, MetricAskCatalog.Evidence evidence) {
        String id = UUID.randomUUID().toString();
        try (var control = new AgentRuntimeControl(id, id, Clock.systemUTC())) {
            var options = options(evidence);
            var data = new StringBuilder("Question: ").append(question).append("\nNative metric: ").append(evidence.metric())
                    .append("\nGroup fields: ").append(String.join(", ", clauses.groupChoices(evidence.labels().keySet()))).append("\nObserved conditions: ");
            if (options.isEmpty()) {
                data.append("(none)");
            }
            for (var option : options) {
                data.append(option.id()).append(". ").append(option.field()).append(" = ")
                        .append(JSON.writeValueAsString(option.value())).append(' ');
            }
            var block = RuntimePrompt.Block.builder().role(RuntimePrompt.Role.USER).frame(RuntimePrompt.Frame.TARGET)
                    .content(data.append("\nAnswer:").toString()).build();
            var prompt = RuntimePrompt.builder().instructions(INSTRUCTIONS).blocks(List.of(block)).build();
            var request = AgentRuntimeModelRequest.builder().prompt(prompt).temperature(0.0).maxCompletionTokens(256).build();
            var response = client.stream(request, control, ignored -> { });
            if (response.getType() != AgentRuntimeModelResponse.ResponseType.FINAL_ANSWER) {
                return MetricAskProposal.status("unsupported");
            }
            return validate(response.getFinalAnswer(), clauses, evidence, options);
        } catch (JsonProcessingException | RuntimeException unavailable) {
            return MetricAskProposal.status("model_unavailable");
        }
    }

    record FilterChoice(int id, String field, String value) { }

    private record Choice(String metric, String aggregation, List<String> groupBy, List<Integer> filterIds) { }

    private static List<FilterChoice> options(MetricAskCatalog.Evidence evidence) {
        var options = new ArrayList<FilterChoice>();
        evidence.labels().forEach((field, values) -> values.forEach(value ->
                options.add(new FilterChoice(options.size() + 1, field, value))));
        return options;
    }

    static MetricAskProposal validate(String answer, MetricAskQuestion clauses, MetricAskCatalog.Evidence evidence,
                                      List<FilterChoice> options) {
        try {
            String json = answer.strip().replaceFirst("^```(?:json)?\\s*", "").replaceFirst("\\s*```$", "");
            Choice choice = CHOICE.readValue(json);
            if (choice == null || !evidence.metric().equals(choice.metric()) || choice.filterIds() == null) {
                return MetricAskProposal.status("unsupported");
            }
            Map<String, String> filters = new LinkedHashMap<>();
            for (Integer id : choice.filterIds()) {
                if (id == null || id < 1 || id > options.size()) {
                    return MetricAskProposal.status("unsupported");
                }
                var option = options.get(id - 1);
                if (filters.put(option.field(), option.value()) != null) {
                    return MetricAskProposal.status("unsupported");
                }
            }
            // Some providers quote the JSON null for an unrequested aggregation.
            String aggregation = "null".equals(choice.aggregation()) ? null : choice.aggregation();
            var row = new MetricAskProposal.Row(choice.metric(), aggregation, choice.groupBy(), filters);
            if (clauses.accepts(row, evidence.labels())) {
                return new MetricAskProposal("ready", row);
            }
        } catch (JsonProcessingException invalid) {
            // The operator can rephrase or use the ordinary editor.
        }
        return MetricAskProposal.status("unsupported");
    }
}
