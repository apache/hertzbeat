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

package org.apache.hertzbeat.ai.gateway.runtime.provider;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.concurrent.CancellationException;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeModelRequest;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeModelResponse;
import org.apache.hertzbeat.ai.gateway.runtime.HertzBeatModel;
import org.apache.hertzbeat.ai.gateway.runtime.InspectionLanguageModelAdapter;
import org.apache.hertzbeat.common.entity.dto.ModelProviderConfig;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.junit.jupiter.api.Test;

/**
 * Test case for {@link AgentModelProviderRegistry}.
 */
class AgentModelProviderRegistryTest {

    @Test
    void inspectionUsesTheFrozenLanguageProfileWithoutTools() throws Exception {
        var profiles = mock(ModelProfileService.class);
        var model = mock(HertzBeatModel.class);
        var adapter = new InspectionLanguageModelAdapter(profiles, registry("synthetic", model));
        when(profiles.resolve("profile@1", "LANGUAGE")).thenReturn(config("synthetic"));
        when(model.stream(any(), any(), any())).thenAnswer(call -> {
            AgentRuntimeModelRequest request = call.getArgument(0);
            assertTrue(request.getAvailableTools().isEmpty());
            assertEquals("Read this report", request.getPrompt().getBlocks().getFirst().getContent());
            return AgentRuntimeModelResponse.finalAnswer("Report read", null);
        }).thenReturn(AgentRuntimeModelResponse.invalidResponse("invalid", null));
        assertEquals("Report read", adapter.generate("profile@1", "Read this report", () -> false));
        assertThrows(IllegalStateException.class, () -> adapter.generate("profile@1", "Read this report", () -> false));
    }

    @Test
    void inspectionDoesNotInvokeTheProviderAfterCancellationOrRevocation() {
        var profiles = mock(ModelProfileService.class);
        var model = mock(HertzBeatModel.class);
        var adapter = new InspectionLanguageModelAdapter(profiles, registry("synthetic", model));
        assertThrows(CancellationException.class, () -> adapter.generate("profile@1", "Report", () -> true));
        verifyNoInteractions(profiles);
        when(profiles.resolve("profile@1", "LANGUAGE")).thenThrow(new ModelProfileService.ProfileException("REVOKED"));
        assertThrows(ModelProfileService.ProfileException.class, () -> adapter.generate("profile@1", "Report", () -> false));
        verifyNoInteractions(model);
    }

    @Test
    void blankProviderTypeShouldFailFast() {
        AgentModelProviderRegistry registry = registry("openai-compatible", mock(HertzBeatModel.class));

        assertThrows(IllegalArgumentException.class, () -> registry.resolveType(config(null)));
    }

    @Test
    void explicitProviderTypeShouldBeNormalizedAndSelectMatchingProvider() {
        HertzBeatModel expected = mock(HertzBeatModel.class);
        AgentModelProviderRegistry registry = registry("anthropic", expected);

        assertSame(expected, registry.createModel(config(" ANTHROPIC ")));
    }

    @Test
    void unsupportedAndDuplicateProviderTypesShouldFailFast() {
        AgentModelProviderRegistry registry = registry("openai-compatible", mock(HertzBeatModel.class));

        assertThrows(IllegalArgumentException.class, () -> registry.createModel(config("ollama")));
        assertThrows(IllegalArgumentException.class, () -> new AgentModelProviderRegistry(List.of(
                provider("ollama", mock(HertzBeatModel.class), List.of()),
                provider("OLLAMA", mock(HertzBeatModel.class), List.of()))));
    }

    @Test
    void registeredProviderOptionsShouldBeExposed() {
        AgentModelProviderRegistry registry = registry("anthropic", mock(HertzBeatModel.class));

        assertEquals(List.of("test"), registry.options().stream().map(AgentModelProviderOption::code).toList());
        assertEquals("anthropic", registry.options().get(0).type());
    }

    @Test
    void providerSpecificConfigurationFieldsShouldBeExposedWithoutRegistryValidation() {
        AgentModelProviderRegistry registry = new AgentModelProviderRegistry(List.of(
                provider("anthropic", mock(HertzBeatModel.class), List.of("organizationId"))));

        assertEquals(List.of("organizationId"), registry.options().get(0).requiredFields());
    }

    private AgentModelProviderRegistry registry(String type, HertzBeatModel model) {
        return new AgentModelProviderRegistry(List.of(provider(type, model, List.of())));
    }

    private AgentModelProvider provider(String type, HertzBeatModel model, List<String> requiredFields) {
        return new AgentModelProvider() {
            @Override
            public String type() {
                return type;
            }

            @Override
            public List<AgentModelProviderOption> options() {
                return List.of(new AgentModelProviderOption(
                        type, "test", "Test", null, null, requiredFields));
            }

            @Override
            public HertzBeatModel createModel(ModelProviderConfig config) {
                return model;
            }
        };
    }

    private ModelProviderConfig config(String type) {
        ModelProviderConfig config = new ModelProviderConfig();
        config.setType(type);
        return config;
    }
}
