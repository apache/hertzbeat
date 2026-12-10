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

package org.apache.hertzbeat.manager.inspection;

import com.google.gson.JsonArray;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.UUID;

/** Exact typed create identity; editor JSON is a string, not a reordered or normalized document. */
final class InspectionCheckpointCreateAttempt {
    private InspectionCheckpointCreateAttempt() { }

    static void requestId(String value) {
        try {
            if (value != null && UUID.fromString(value).toString().equals(value)) return;
        } catch (IllegalArgumentException invalid) { /* Report only the stable public code. */ }
        throw InspectionWorkflowStore.error("INVALID_EDITOR_CHECKPOINT_CREATE_REQUEST_ID");
    }

    static byte[] owner(String value) { return digest("inspection-checkpoint-owner-v1:" + value); }

    static byte[] fingerprint(InspectionEditorCheckpointStore.Write write) {
        var value = new JsonArray();
        value.add("inspection-checkpoint-create-v1");
        value.add(write.editorSessionId());
        value.add(write.workflowId());
        value.add(write.baseDraftVersion());
        value.add(write.editorJson());
        return digest(value.toString());
    }

    private static byte[] digest(String value) {
        try {
            var hash = MessageDigest.getInstance("SHA-256");
            // Hash code units directly: Charset replacement must not merge malformed surrogate strings.
            for (int index = 0; index < value.length(); index++) {
                char unit = value.charAt(index);
                hash.update((byte) (unit >>> 8));
                hash.update((byte) unit);
            }
            return hash.digest();
        } catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
}
