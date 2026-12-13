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

package org.apache.hertzbeat.manager.service.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Objects;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** Operator correction for a logical service in a workspace. Keep the revision even after restoring automatic matching. */
@Entity
@Table(name = "hzb_service_assignment")
@Getter
@NoArgsConstructor
public class ServiceAssignment {
    @Id
    @Column(length = 64)
    private String serviceKey;
    @Column(nullable = false, length = 128)
    private String workspaceId;
    @Column(nullable = false, length = 128)
    private String serviceName;
    @Column(length = 128)
    private String serviceNamespace;
    @Setter
    private Long entityId;
    @Setter
    @Column(nullable = false)
    private boolean automaticMatching;
    @Version
    private Long revision;

    ServiceAssignment(Key service, Long entityId) {
        this.serviceKey = service.id();
        this.workspaceId = service.workspace();
        this.serviceName = service.name();
        this.serviceNamespace = service.namespace();
        this.entityId = entityId;
    }

    Key service() {
        return new Key(workspaceId, serviceNamespace, serviceName);
    }

    // An assignment covers all deployments, independent of the graph node format and database collation.
    record Key(String workspace, String namespace, String name) {
        String id() {
            String value = workspace + '\0' + Objects.toString(namespace, "") + '\0' + name;
            try {
                return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
            } catch (NoSuchAlgorithmException ex) {
                throw new IllegalStateException(ex);
            }
        }
    }
}
