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

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import org.apache.hertzbeat.common.entity.dto.ModelProviderConfig;

/** Immutable public configuration with a reference to a separately stored encrypted credential. */
@Entity
@Table(name = "hzb_model_profile_revision", uniqueConstraints =
        @UniqueConstraint(name = "uk_model_profile_revision", columnNames = {"profile_id", "revision_number"}))
public class ModelProfileRevision {
    @Id
    @Column(length = 64)
    private String id;
    @Column(name = "profile_id", nullable = false, length = 36)
    private String profileId;
    @Column(name = "revision_number", nullable = false)
    private int version;
    @Column(nullable = false, length = 100)
    private String name;
    @Column(name = "provider_uid", nullable = false, length = 64)
    private String providerUid;
    @Column(name = "provider_type", nullable = false, length = 64)
    private String providerType;
    @Column(name = "provider_code", length = 64)
    private String providerCode;
    @Column(name = "base_url", nullable = false, length = 2048)
    private String baseUrl;
    @Column(nullable = false, length = 256)
    private String model;
    @Column(length = 64)
    private String protocol;
    @Column(nullable = false, length = 32)
    private String capability;
    @Column(name = "model_family", length = 64)
    private String modelFamily;
    @Column(name = "credential_ref", length = 36)
    private String credentialRef;
    @Column(name = "created_at", nullable = false)
    private long createdAt;

    protected ModelProfileRevision() { }

    public ModelProfileRevision(ModelProfile profile, ModelProviderConfig config, String capability,
                                String family, String credentialRef) {
        this.id = profile.getId() + "@" + profile.getCurrentVersion();
        this.profileId = profile.getId();
        this.version = profile.getCurrentVersion();
        this.name = profile.getName();
        this.providerUid = config.getUid();
        this.providerType = config.getType();
        this.providerCode = config.getCode();
        this.baseUrl = config.getBaseUrl();
        this.model = config.getModel();
        this.protocol = config.getProtocol();
        this.capability = capability;
        this.modelFamily = family;
        this.credentialRef = credentialRef;
        this.createdAt = System.currentTimeMillis();
    }

    public String getId() { return id; }

    String credentialRef() { return credentialRef; }

    ModelProviderConfig configuration(String secret) {
        return new ModelProviderConfig(providerUid, providerType, providerCode, baseUrl, model, secret, null, protocol);
    }

    public View view() {
        return view(false);
    }

    View view(boolean revoked) {
        return new View(id, profileId, version, name, providerUid, providerType, baseUrl, model, protocol,
                capability, modelFamily, credentialRef != null, revoked, "UNVERIFIED", createdAt);
    }

    /** Secret-free metadata suitable for both the AI workbench and inspection workflow snapshots. */
    public record View(String revisionId, String profileId, int version, String name, String providerUid,
                       String providerType, String baseUrl, String model, String protocol, String capability,
                       String modelFamily, boolean credentialConfigured, boolean credentialRevoked,
                       String verificationStatus, long createdAt) { }
}
