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

package org.apache.hertzbeat.ai.gateway.runtime;

import java.time.Clock;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CancellationException;
import java.util.function.BooleanSupplier;
import org.apache.hertzbeat.ai.gateway.runtime.provider.AgentModelProviderRegistry;
import org.apache.hertzbeat.manager.inspection.InspectionLanguageAction;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.springframework.stereotype.Component;

/** Reuses the AI workbench provider registry with a per-node immutable model profile and no tools. */
@Component
public class InspectionLanguageModelAdapter implements InspectionLanguageAction {
    private final ModelProfileService profiles;
    private final AgentModelProviderRegistry registry;

    public InspectionLanguageModelAdapter(ModelProfileService profiles, AgentModelProviderRegistry registry) {
        this.profiles = profiles;
        this.registry = registry;
    }

    @Override
    public String generate(String revision, String prompt, BooleanSupplier cancelled) {
        if (cancelled.getAsBoolean()) throw new CancellationException("INSPECTION_CANCELLED");
        var model = registry.createModel(profiles.resolve(revision, "LANGUAGE"));
        String id = UUID.randomUUID().toString();
        try (var control = new AgentRuntimeControl(id, id, Clock.systemUTC())) {
            var request = AgentRuntimeModelRequest.builder().prompt(RuntimePrompt.builder()
                    .instructions("Process the supplied inspection data. Do not perform external actions or reveal credentials.")
                    .blocks(List.of(RuntimePrompt.Block.builder().role(RuntimePrompt.Role.USER)
                            .frame(RuntimePrompt.Frame.EXECUTION_FACTS).content(prompt).build())).build())
                    .maxCompletionTokens(2048).build();
            if (cancelled.getAsBoolean()) throw new CancellationException("INSPECTION_CANCELLED");
            Thread watch = Thread.ofVirtual().start(() -> watchCancellation(control, cancelled));
            try {
                var result = model.stream(request, control, delta -> { });
                control.checkpoint();
                if (cancelled.getAsBoolean()) throw new CancellationException("INSPECTION_CANCELLED");
                if (result.getType() != AgentRuntimeModelResponse.ResponseType.FINAL_ANSWER
                        || result.getFinalAnswer() == null || result.getFinalAnswer().length() > 32_768) {
                    throw new IllegalStateException("LANGUAGE_MODEL_RESPONSE_INVALID");
                }
                return result.getFinalAnswer();
            } finally {
                watch.interrupt();
            }
        }
    }

    private static void watchCancellation(AgentRuntimeControl control, BooleanSupplier cancelled) {
        try {
            while (!control.isStopRequested()) {
                Thread.sleep(50);
                if (cancelled.getAsBoolean()) {
                    control.cancel("INSPECTION_CANCELLED");
                    return;
                }
            }
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        }
    }
}
