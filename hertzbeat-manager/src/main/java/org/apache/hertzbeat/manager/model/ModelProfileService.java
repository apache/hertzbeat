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

import java.net.URI;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.apache.hertzbeat.common.entity.dto.ModelProviderConfig;
import org.apache.hertzbeat.common.util.AesUtil;
import org.apache.hertzbeat.manager.dao.ModelCredentialRevisionDao;
import org.apache.hertzbeat.manager.dao.ModelProfileDao;
import org.apache.hertzbeat.manager.dao.ModelProfileRevisionDao;
import org.apache.hertzbeat.manager.service.ModelProviderConfigurationService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Publishes shared capability-specific profiles from the existing AI provider catalog. */
@Service
public class ModelProfileService {
    private static final Set<String> MIDSCENE_FAMILIES = Set.of("auto-glm", "auto-glm-multilingual", "doubao-seed",
            "doubao-vision", "gemini", "glm-v", "gpt-5", "kimi", "qwen2.5-vl", "qwen3", "qwen3-vl", "qwen3.5",
            "qwen3.6", "vlm-ui-tars", "vlm-ui-tars-doubao", "vlm-ui-tars-doubao-1.5", "xiaomi-mimo");
    private final ModelProviderConfigurationService providers;
    private final ModelProfileDao profiles;
    private final ModelProfileRevisionDao revisions;
    private final ModelCredentialRevisionDao credentials;

    public ModelProfileService(ModelProviderConfigurationService providers, ModelProfileDao profiles,
                               ModelProfileRevisionDao revisions, ModelCredentialRevisionDao credentials) {
        this.providers = providers;
        this.profiles = profiles;
        this.revisions = revisions;
        this.credentials = credentials;
    }

    public List<ModelProfileRevision.View> list() {
        return profiles.findTop100ByOrderByNameAsc().stream()
                .map(profile -> view(profile.getId() + "@" + profile.getCurrentVersion())).toList();
    }

    public List<String> visualFamilies() { return MIDSCENE_FAMILIES.stream().sorted().toList(); }

    public ModelProfileRevision.View view(String revisionId) {
        ModelProfileRevision revision = require(revisionId);
        boolean revoked = revision.credentialRef() != null && credentials.findById(revision.credentialRef())
                .map(ModelCredentialRevision::revoked).orElse(true);
        return revision.view(revoked);
    }

    @Transactional
    public void revoke(String revisionId) {
        ModelProfileRevision revision = require(revisionId);
        if (revision.credentialRef() == null) return;
        ModelCredentialRevision credential = credentials.findById(revision.credentialRef())
                .orElseThrow(() -> new ProfileException("MODEL_CREDENTIAL_UNAVAILABLE"));
        credential.revoke();
        credentials.save(credential);
    }

    @Transactional
    public ModelProfileRevision.View publish(String profileId, Publish write) {
        if (write == null || write.name() == null || write.name().isBlank() || write.name().length() > 100
                || write.providerUid() == null || write.providerUid().length() > 64) {
            throw new ProfileException("INVALID_MODEL_PROFILE");
        }
        if (profileId == null && write.expectedVersion() != null && write.expectedVersion() != 0) {
            throw new ProfileException("MODEL_PROFILE_VERSION_CONFLICT");
        }
        ModelProfile profile = profileId == null ? new ModelProfile(UUID.randomUUID().toString(), write.name().strip())
                : profiles.findForUpdate(profileId).orElseThrow(() -> new ProfileException("MODEL_PROFILE_NOT_FOUND"));
        if (profileId != null && !Objects.equals(write.expectedVersion(), profile.getCurrentVersion())) {
            throw new ProfileException("MODEL_PROFILE_VERSION_CONFLICT");
        }
        ModelProviderConfig source;
        try {
            source = providers.getConfiguration(write.providerUid());
        } catch (IllegalArgumentException unavailable) {
            throw new ProfileException("MODEL_PROVIDER_NOT_FOUND");
        }
        if (source != null && ("chatgpt-plan".equals(source.getType()) || "bedrock-iam".equals(source.getType()))) {
            throw new ProfileException("UNSUPPORTED_MODEL_PROVIDER");
        }
        validate(source, write);
        String credentialRef = null;
        if (source.getApiKey() != null && !source.getApiKey().isBlank()) {
            if (source.getApiKey().length() > 16_384) throw new ProfileException("MODEL_CREDENTIAL_TOO_LARGE");
            String encrypted = AesUtil.aesEncode(source.getApiKey());
            if (!AesUtil.isCiphertext(encrypted)) throw new ProfileException("MODEL_CREDENTIAL_ENCRYPTION_FAILED");
            credentialRef = UUID.randomUUID().toString();
            credentials.save(new ModelCredentialRevision(credentialRef, encrypted));
        }
        profile.publish(write.name().strip());
        profiles.save(profile);
        return revisions.save(new ModelProfileRevision(profile, source, write.capability(), write.modelFamily(), credentialRef)).view();
    }

    /** Trusted execution adapter only. Never expose the returned configuration in an API or run snapshot. */
    public ModelProviderConfig resolve(String revisionId, String capability) {
        ModelProfileRevision revision = require(revisionId);
        if (!Objects.equals(revision.view().capability(), capability)) throw new ProfileException("MODEL_CAPABILITY_MISMATCH");
        String secret = null;
        if (revision.credentialRef() != null) {
            ModelCredentialRevision credential = credentials.findById(revision.credentialRef())
                    .orElseThrow(() -> new ProfileException("MODEL_CREDENTIAL_UNAVAILABLE"));
            if (credential.revoked()) throw new ProfileException("MODEL_CREDENTIAL_REVOKED");
            String encrypted = credential.encryptedValue();
            if (!AesUtil.isCiphertext(encrypted)) throw new ProfileException("MODEL_CREDENTIAL_UNAVAILABLE");
            secret = AesUtil.aesDecode(encrypted);
            if (encrypted.equals(secret)) throw new ProfileException("MODEL_CREDENTIAL_UNAVAILABLE");
        }
        return revision.configuration(secret);
    }

    private ModelProfileRevision require(String id) {
        if (id == null || !id.matches("[a-f0-9-]{36}@[1-9][0-9]{0,8}")) throw new ProfileException("INVALID_MODEL_REVISION");
        return revisions.findById(id).orElseThrow(() -> new ProfileException("MODEL_REVISION_NOT_FOUND"));
    }

    private static void validate(ModelProviderConfig source, Publish write) {
        if (source == null || source.getType() == null || source.getType().length() > 64 || source.getModel() == null
                || source.getModel().isBlank() || source.getModel().length() > 256 || source.getBaseUrl() == null
                || source.getBaseUrl().length() > 2048 || (source.getCode() != null && source.getCode().length() > 64)
                || (source.getProtocol() != null && source.getProtocol().length() > 64)) {
            throw new ProfileException("INVALID_MODEL_PROVIDER");
        }
        try {
            URI endpoint = URI.create(source.getBaseUrl());
            if (!Set.of("http", "https").contains(endpoint.getScheme()) || endpoint.getHost() == null
                    || endpoint.getUserInfo() != null || endpoint.getQuery() != null || endpoint.getFragment() != null) {
                throw new IllegalArgumentException();
            }
        } catch (IllegalArgumentException invalid) {
            throw new ProfileException("INVALID_MODEL_ENDPOINT");
        }
        // Configured endpoints use normal user DNS/proxy/HTTPS behavior. No address-class or DNS preflight is performed.
        if (write.capability() == null || !Set.of("LANGUAGE", "VISION").contains(write.capability())) {
            throw new ProfileException("UNSUPPORTED_MODEL_CAPABILITY");
        }
        if ("VISION".equals(write.capability()) && (!"openai-compatible".equals(source.getType())
                || (source.getProtocol() != null && !"chat-completions".equals(source.getProtocol()))
                || write.modelFamily() == null || !MIDSCENE_FAMILIES.contains(write.modelFamily()))) {
            throw new ProfileException("UNSUPPORTED_VISUAL_MODEL_ADAPTER");
        }
        if ("LANGUAGE".equals(write.capability()) && write.modelFamily() != null) {
            throw new ProfileException("MODEL_FAMILY_NOT_APPLICABLE");
        }
    }

    /** The API accepts existing provider identity and model metadata, never a second API-key input. */
    public record Publish(String name, String providerUid, String capability, String modelFamily, Integer expectedVersion) { }

    /** Safe domain code; provider exception messages and credentials are not propagated. */
    public static final class ProfileException extends RuntimeException {
        public ProfileException(String code) { super(code); }

        public String code() { return getMessage(); }
    }
}
