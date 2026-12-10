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

package org.apache.hertzbeat.manager.model;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.google.gson.Gson;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import org.apache.hertzbeat.common.entity.dto.ModelProviderConfig;
import org.apache.hertzbeat.manager.dao.ModelCredentialRevisionDao;
import org.apache.hertzbeat.manager.dao.ModelProfileDao;
import org.apache.hertzbeat.manager.dao.ModelProfileRevisionDao;
import org.apache.hertzbeat.manager.service.ModelProviderConfigurationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Shared profile snapshots must stay stable when the mutable AI provider changes. */
class ModelProfileServiceTest {
    private final ModelProviderConfigurationService providers = mock(ModelProviderConfigurationService.class);
    private final ModelProfileDao profiles = mock(ModelProfileDao.class);
    private final ModelProfileRevisionDao revisions = mock(ModelProfileRevisionDao.class);
    private final ModelCredentialRevisionDao credentials = mock(ModelCredentialRevisionDao.class);
    private final Map<String, ModelProfile> profileRows = new HashMap<>();
    private final Map<String, ModelProfileRevision> revisionRows = new HashMap<>();
    private final Map<String, ModelCredentialRevision> credentialRows = new HashMap<>();
    private ModelProfileService service;

    @BeforeEach
    void setUp() {
        when(profiles.save(any())).thenAnswer(call -> {
            ModelProfile row = call.getArgument(0);
            profileRows.put(row.getId(), row);
            return row;
        });
        when(profiles.findForUpdate(any())).thenAnswer(call -> Optional.ofNullable(profileRows.get(call.getArgument(0))));
        when(revisions.save(any())).thenAnswer(call -> {
            ModelProfileRevision row = call.getArgument(0);
            revisionRows.put(row.getId(), row);
            return row;
        });
        when(revisions.findById(any())).thenAnswer(call -> Optional.ofNullable(revisionRows.get(call.getArgument(0))));
        when(credentials.save(any())).thenAnswer(call -> {
            ModelCredentialRevision row = call.getArgument(0);
            credentialRows.put(row.getId(), row);
            return row;
        });
        when(credentials.findById(any())).thenAnswer(call -> Optional.ofNullable(credentialRows.get(call.getArgument(0))));
        service = new ModelProfileService(providers, profiles, revisions, credentials);
    }

    @Test
    void publishesImmutableProfileAndCredentialReferenceForBothConsumers() {
        when(providers.getConfiguration("provider-1")).thenReturn(provider("https://model.example/v2", "synthetic-old-key"));
        var first = service.publish(null, new ModelProfileService.Publish("Visual", "provider-1", "VISION", "qwen3.6", null));
        when(providers.getConfiguration("provider-1")).thenReturn(provider("https://other.example/v2", "synthetic-new-key"));
        var next = service.publish(first.profileId(), new ModelProfileService.Publish("Visual", "provider-1", "VISION", "qwen3.6", 1));
        assertNotEquals(first.revisionId(), next.revisionId());
        assertEquals(2, next.version());
        assertEquals("https://model.example/v2", service.resolve(first.revisionId(), "VISION").getBaseUrl());
        assertEquals("synthetic-old-key", service.resolve(first.revisionId(), "VISION").getApiKey());
        assertEquals("synthetic-new-key", service.resolve(next.revisionId(), "VISION").getApiKey());
        assertFalse(new Gson().toJson(first).contains("synthetic-old-key"));
        assertFalse(new Gson().toJson(revisionRows).contains("synthetic-old-key"));
        assertFalse(new Gson().toJson(credentialRows).contains("synthetic-old-key"));
        assertTrue(first.credentialConfigured());
        assertEquals("UNVERIFIED", first.verificationStatus());
        service.revoke(first.revisionId());
        assertTrue(service.view(first.revisionId()).credentialRevoked());
        assertEquals("MODEL_CREDENTIAL_REVOKED", assertThrows(ModelProfileService.ProfileException.class,
                () -> service.resolve(first.revisionId(), "VISION")).code());
        assertEquals("synthetic-new-key", service.resolve(next.revisionId(), "VISION").getApiKey());
    }

    @Test
    void newProfileRejectsAnExpectedExistingVersion() {
        when(providers.getConfiguration("provider-1")).thenReturn(provider("https://model.example/v1", "sample"));
        var write = new ModelProfileService.Publish("New", "provider-1", "LANGUAGE", null, 2);
        assertEquals("MODEL_PROFILE_VERSION_CONFLICT", assertThrows(ModelProfileService.ProfileException.class,
                () -> service.publish(null, write)).code());
        assertTrue(profileRows.isEmpty());
        assertTrue(credentialRows.isEmpty());
    }

    @Test
    void identityBoundProvidersCannotBePublishedAsOrdinaryProfiles() {
        for (String type : java.util.List.of("chatgpt-plan", "bedrock-iam")) {
            var source = provider("https://model.example/v1", "");
            source.setType(type);
            when(providers.getConfiguration("provider-1")).thenReturn(source);
            var write = new ModelProfileService.Publish("Profile", "provider-1", "LANGUAGE", null, null);
            assertEquals("UNSUPPORTED_MODEL_PROVIDER", assertThrows(ModelProfileService.ProfileException.class,
                    () -> service.publish(null, write)).code());
        }
        assertTrue(revisionRows.isEmpty());
    }

    @Test
    void stalePublishAndWrongRuntimeCapabilityAreRejected() {
        when(providers.getConfiguration("provider-1")).thenReturn(provider("https://model.example/v2", "synthetic-key"));
        var first = service.publish(null, new ModelProfileService.Publish("Visual", "provider-1", "VISION", "qwen3.6", null));
        assertEquals("MODEL_PROFILE_VERSION_CONFLICT", assertThrows(ModelProfileService.ProfileException.class,
                () -> service.publish(first.profileId(), new ModelProfileService.Publish("Visual", "provider-1", "VISION", "qwen3.6", 0))).code());
        assertEquals("MODEL_CAPABILITY_MISMATCH", assertThrows(ModelProfileService.ProfileException.class,
                () -> service.resolve(first.revisionId(), "LANGUAGE")).code());
        assertEquals(1, revisionRows.size());
    }

    @Test
    void unsupportedDetectionAndFamilyDoNotPretendToBeChatModels() {
        when(providers.getConfiguration("provider-1")).thenReturn(provider("https://model.example/v2", "synthetic-key"));
        assertThrows(ModelProfileService.ProfileException.class,
                () -> service.publish(null, new ModelProfileService.Publish("Detector", "provider-1", "DETECTION", null, null)));
        assertThrows(ModelProfileService.ProfileException.class,
                () -> service.publish(null, new ModelProfileService.Publish("Visual", "provider-1", "VISION", "provider-model-alias", null)));
        assertTrue(revisionRows.isEmpty());
    }

    @Test
    void explicitlyConfiguredPrivateEndpointIsNotDnsClassified() {
        when(providers.getConfiguration("provider-1")).thenReturn(provider("http://192.168.1.20:8000/v1", ""));
        var value = service.publish(null, new ModelProfileService.Publish("Local", "provider-1", "LANGUAGE", null, null));
        assertEquals("http://192.168.1.20:8000/v1", value.baseUrl());
        assertFalse(value.credentialConfigured());
    }

    private static ModelProviderConfig provider(String url, String key) {
        return new ModelProviderConfig("provider-1", "openai-compatible", "custom", url, "synthetic-model", key, null, "chat-completions");
    }
}
