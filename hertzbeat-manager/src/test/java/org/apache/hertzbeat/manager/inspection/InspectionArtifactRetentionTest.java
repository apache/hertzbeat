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
import static org.junit.jupiter.api.Assertions.assertTrue;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class InspectionArtifactRetentionTest {
    @TempDir Path root;

    @Test
    void expiresOnlyEnrolledSyntheticFilesAndNeverActiveOrLegacyEvidence() throws Exception {
        String run = UUID.randomUUID().toString();
        Path folder = Files.createDirectory(root.resolve(run));
        Path fresh = Files.writeString(folder.resolve(UUID.randomUUID() + ".json"), "synthetic");
        Path legacy = Files.writeString(folder.resolve(UUID.randomUUID() + ".json"), "preserved");
        var retention = new InspectionArtifactRetention(root);
        retention.enroll(fresh, 1000);
        assertEquals(0, retention.cleanup(999, Set.of()));
        assertEquals(0, retention.cleanup(1000, Set.of(run)));
        assertTrue(Files.exists(fresh));
        assertTrue(retention.expired(fresh, 1000));
        assertEquals(1, retention.cleanup(1000, Set.of()));
        assertFalse(Files.exists(fresh));
        assertTrue(Files.exists(legacy));
        assertEquals(0, retention.cleanup(2000, Set.of()));
    }

    @Test
    void linksAndInvalidMarkersCannotDeleteUnmanagedFiles() throws Exception {
        Path outside = Files.writeString(root.resolve("unmanaged.json"), "keep");
        Path folder = Files.createDirectory(root.resolve(UUID.randomUUID().toString()));
        Path link = Files.createSymbolicLink(folder.resolve(UUID.randomUUID() + ".json"), outside);
        Files.writeString(Path.of(link + ".expires"), "1");
        var retention = new InspectionArtifactRetention(root);
        assertEquals(0, retention.cleanup(1000, Set.of()));
        assertTrue(Files.exists(outside));
    }
}
