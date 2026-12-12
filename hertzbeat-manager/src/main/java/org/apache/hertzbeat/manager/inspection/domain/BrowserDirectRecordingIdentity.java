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

package org.apache.hertzbeat.manager.inspection.domain;

import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/**
 * Server-only namespace, separated from generated workflow IDs and scoped to the initial origin.
 */
public final class BrowserDirectRecordingIdentity {
    public static final String PREFIX = "direct-recording:v1:";
    public static final String TARGET = "direct-recording";

    private BrowserDirectRecordingIdentity() {}

    public static String root(String origin) {
        return PREFIX + hash(BrowserTargetPolicy.canonicalOrigin(origin));
    }

    public static boolean direct(BrowserTargetScopeService.Admission admission) {
        return admission.rootFlowId().startsWith(PREFIX) && TARGET.equals(admission.targetId());
    }

    static String hash(String input) {
        try {
            return HexFormat.of()
                    .formatHex(
                            MessageDigest.getInstance("SHA-256")
                                    .digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
