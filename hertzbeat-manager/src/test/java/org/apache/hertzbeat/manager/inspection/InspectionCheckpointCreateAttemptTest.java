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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import java.security.MessageDigest;
import java.util.HexFormat;
import org.junit.jupiter.api.Test;

class InspectionCheckpointCreateAttemptTest {
    @Test
    void versionOneHasStableLosslessTypedVectors() {
        var write = new InspectionEditorCheckpointStore.Write(null, 0, null, "12345678-1234-4234-8234-123456789012", null, 0,
                "{\"name\":\"\",\"nodeId\":\"\",\"canvas\":{\"nodes\":[],\"edges\":[]}}", "22345678-1234-4234-8234-123456789012");
        assertEquals("ba8791c22d6a5cbcda5871cba2ae94cd840bae8e5d50b15a4c3f68fb4fd38c0a",
                HexFormat.of().formatHex(InspectionCheckpointCreateAttempt.owner("alice")));
        assertEquals("63dda69743980bfdea5b790d23ff54e89d4f339ac65cc643552fc6d76c431b61",
                HexFormat.of().formatHex(InspectionCheckpointCreateAttempt.fingerprint(write)));
        assertFalse(MessageDigest.isEqual(InspectionCheckpointCreateAttempt.owner("\uD800"), InspectionCheckpointCreateAttempt.owner("\uD801")));
    }
}
