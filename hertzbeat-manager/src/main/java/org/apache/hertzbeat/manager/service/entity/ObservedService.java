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

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Objects;

/** A service observed on telemetry. Identity components retain their original spelling. */
public record ObservedService(String workspace, String environment, String namespace, String name, String peerTechnology, String peerBasis) {

    public ObservedService(String workspace, String environment, String namespace, String name) {
        this(workspace, environment, namespace, name, null, null);
    }

    ServiceAssignment.Key assignmentKey() {
        return new ServiceAssignment.Key(workspace, namespace, name);
    }

    public String nodeId() {
        if (peerTechnology != null) {
            return boundedId("peer:", encode(workspace) + "." + encode(environment) + "." + encode(peerTechnology)
                    + "." + encode(peerBasis) + "." + encode(name)
                    + (namespace == null || namespace.isEmpty() ? "" : "." + encode(namespace)));
        }
        return boundedId("service:", encode(workspace) + "." + encode(environment) + "." + encode(namespace) + "." + encode(name));
    }

    String edgeIdTo(ObservedService target) {
        return boundedId("trace-call:", nodeId() + ":" + target.nodeId());
    }

    // Graph selections travel in route links with a 512-character identity limit.
    private static String boundedId(String prefix, String identity) {
        if (prefix.length() + identity.length() <= 512) {
            return prefix + identity;
        }
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(identity.getBytes(StandardCharsets.UTF_8));
            return prefix + "sha256:" + HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static String encode(String component) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(
                Objects.toString(component, "").getBytes(StandardCharsets.UTF_8));
    }
}
