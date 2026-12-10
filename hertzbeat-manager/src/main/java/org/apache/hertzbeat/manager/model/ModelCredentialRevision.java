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

/** Private immutable credential storage. Controllers never return this entity. */
@Entity
@Table(name = "hzb_model_credential_revision")
public class ModelCredentialRevision {
    @Id
    @Column(length = 36)
    private String id;
    @Column(name = "encrypted_value", nullable = false, columnDefinition = "TEXT")
    private String encryptedValue;
    @Column(name = "revoked_at")
    private Long revokedAt;

    protected ModelCredentialRevision() { }

    public ModelCredentialRevision(String id, String encryptedValue) {
        this.id = id;
        this.encryptedValue = encryptedValue;
    }

    public String getId() { return id; }

    String encryptedValue() { return encryptedValue; }

    boolean revoked() { return revokedAt != null; }

    void revoke() { revokedAt = System.currentTimeMillis(); }
}
