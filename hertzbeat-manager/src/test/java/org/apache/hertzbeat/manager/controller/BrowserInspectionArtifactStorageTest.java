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

package org.apache.hertzbeat.manager.controller;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class BrowserInspectionArtifactStorageTest {

    @TempDir
    Path tempDir;

    @Test
    void usesTheConfiguredCollectorDirectoryForLocallyCapturedEvidence() throws Exception {
        var properties = new BrowserRuntimeProperties();
        properties.setHome(tempDir);
        properties.setArtifacts(Path.of("custom-collector-artifacts"));
        String runId = "1-4123456789abcdef0123456789abcdef";
        Path directory = properties.resolveArtifacts().resolve("1");
        Files.createDirectories(directory);
        Files.write(directory.resolve(runId + ".png"), png(32));
        new ApplicationContextRunner().withPropertyValues("HERTZBEAT_HOME=" + tempDir)
                .withBean(BrowserRuntimeProperties.class, () -> properties)
                .withBean(BrowserInspectionArtifactStorage.class)
                .run(context -> assertNotNull(context.getBean(BrowserInspectionArtifactStorage.class).find(1, runId)));
    }

    @Test
    void enforcesRunBindingPngSignatureAndSizeLimit() throws Exception {
        BrowserInspectionArtifactStorage storage = new BrowserInspectionArtifactStorage(tempDir, Path.of("artifacts"));
        String runId = "55-0123456789abcdef0123456789abcdef";
        assertFalse(storage.store(56, runId, png(16)));
        assertFalse(storage.store(55, runId, new byte[]{1, 2, 3}));
        assertFalse(storage.store(55, runId, png(BrowserInspectionArtifactStorage.MAX_SCREENSHOT_BYTES + 1)));
        assertTrue(storage.store(55, runId, png(32)));
        assertNotNull(storage.find(55, runId));
        assertNull(storage.find(56, runId));
    }

    @Test
    void retainsNormalViewportImagesAboveTheLegacyThumbnailLimit() throws Exception {
        var storage = new BrowserInspectionArtifactStorage(tempDir, Path.of("artifacts"));
        String runId = "55-3123456789abcdef0123456789abcdef";
        assertTrue(storage.store(55, runId, png(700 * 1024)));
        assertNotNull(storage.find(55, runId));
    }

    @Test
    void removesExpiredEvidenceBeforeServing() throws Exception {
        BrowserInspectionArtifactStorage storage = new BrowserInspectionArtifactStorage(tempDir, Path.of("artifacts"));
        String runId = "55-1123456789abcdef0123456789abcdef";
        assertTrue(storage.store(55, runId, png(32)));
        Path artifact = storage.find(55, runId);
        Files.setLastModifiedTime(artifact, FileTime.from(Instant.now().minusSeconds(8L * 24 * 60 * 60)));
        assertNull(storage.find(55, runId));
    }

    @Test
    void scheduledCleanupPhysicallyDeletesExpiredEvidence() throws Exception {
        BrowserInspectionArtifactStorage storage = new BrowserInspectionArtifactStorage(tempDir, Path.of("artifacts"));
        String runId = "55-2123456789abcdef0123456789abcdef";
        assertTrue(storage.store(55, runId, png(32)));
        Path artifact = storage.find(55, runId);
        Files.setLastModifiedTime(artifact, FileTime.from(Instant.now().minusSeconds(8L * 24 * 60 * 60)));

        storage.removeExpiredArtifacts();

        assertFalse(Files.exists(artifact));
    }

    private static byte[] png(int size) {
        byte[] bytes = new byte[size];
        byte[] signature = {(byte) 137, 80, 78, 71, 13, 10, 26, 10};
        System.arraycopy(signature, 0, bytes, 0, Math.min(size, signature.length));
        return bytes;
    }
}
