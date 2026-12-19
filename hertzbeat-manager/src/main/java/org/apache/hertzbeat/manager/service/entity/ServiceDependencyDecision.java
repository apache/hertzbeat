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
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/**
 * A reviewed correction for a caller-inferred dependency edge or an explicit
 * dependency between two registered services.
 */
@Entity
@Table(name = "hzb_service_dependency_decision", indexes = {
        @Index(name = "idx_service_dependency_decision_source",
                columnList = "workspace_id, source_service_name"),
        @Index(name = "idx_service_dependency_decision_environment",
                columnList = "workspace_id, source_environment"),
        @Index(name = "idx_service_dependency_decision_edge", columnList = "edge_id")
})
@Getter
@Setter
@NoArgsConstructor
public class ServiceDependencyDecision {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "decision_key", nullable = false, unique = true, length = 512)
    private String decisionKey;

    @Column(name = "workspace_id", nullable = false, length = 128)
    private String workspaceId;

    @Column(name = "source_service_name", nullable = false, length = 128)
    private String sourceServiceName;

    @Column(name = "source_service_namespace", length = 128)
    private String sourceServiceNamespace;

    @Column(name = "source_environment", length = 128)
    private String sourceEnvironment;

    @Column(name = "source_entity_id")
    private Long sourceEntityId;

    @Column(name = "start_time")
    private Long startTime;

    @Column(name = "end_time")
    private Long endTime;

    @Column(name = "edge_id", length = 512)
    private String edgeId;

    @Column(name = "original_peer_name", length = 128)
    private String originalPeerName;

    @Column(name = "original_peer_namespace", length = 128)
    private String originalPeerNamespace;

    @Column(name = "original_peer_environment", length = 128)
    private String originalPeerEnvironment;

    @Column(name = "original_peer_technology", length = 128)
    private String originalPeerTechnology;

    @Column(name = "original_peer_basis", length = 255)
    private String originalPeerBasis;

    @Column(nullable = false, length = 16)
    private String mode;

    @Column(name = "target_entity_id")
    private Long targetEntityId;

    @Column(name = "target_name", length = 255)
    private String targetName;

    @Column(name = "target_namespace", length = 128)
    private String targetNamespace;

    @Column(name = "target_environment", length = 128)
    private String targetEnvironment;

    @Version
    private Long revision;

    static String edgeDecisionKey(String workspaceId, String sourceName, String sourceNamespace,
                                  String sourceEnvironment, String edgeId) {
        return hashKey("edge", workspaceId, sourceName, sourceNamespace, sourceEnvironment, edgeId);
    }

    static String declareDecisionKey(String workspaceId, Long sourceEntityId, Long targetEntityId,
                                     String environment) {
        return hashKey("declare", workspaceId, String.valueOf(sourceEntityId), String.valueOf(targetEntityId),
                environment);
    }

    private static String hashKey(String prefix, String... components) {
        String identity = String.join("\u001f", components == null ? new String[0] : components);
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(identity.getBytes(StandardCharsets.UTF_8));
            return prefix + ":" + HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
