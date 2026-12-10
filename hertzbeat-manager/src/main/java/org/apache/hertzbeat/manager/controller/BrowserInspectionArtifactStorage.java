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

import java.io.IOException;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.scheduling.annotation.Scheduled;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** Private, bounded filesystem storage shared by local and remote Collector artifact deliveries. */
@Component
public class BrowserInspectionArtifactStorage implements org.apache.hertzbeat.manager.inspection.BrowserInspectionArtifactAvailability {

    private static final Logger LOGGER = LoggerFactory.getLogger(BrowserInspectionArtifactStorage.class);

    public static final int MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;
    private static final long MAX_STORAGE_BYTES = 32L * 1024 * 1024;
    private static final long RETENTION_SECONDS = 7L * 24 * 60 * 60;
    private static final byte[] PNG_SIGNATURE = {(byte) 137, 80, 78, 71, 13, 10, 26, 10};

    private final Path root;

    @Autowired
    public BrowserInspectionArtifactStorage(BrowserRuntimeProperties properties) {
        this(Path.of("."), properties.resolveArtifacts());
    }

    public BrowserInspectionArtifactStorage(Path home, Path artifacts) {
        this.root = (artifacts.isAbsolute() ? artifacts : home.resolve(artifacts)).toAbsolutePath().normalize();
    }

    public synchronized boolean store(long monitorId, String runId, byte[] image) {
        if (monitorId < 1 || runId == null || !runId.matches("[1-9][0-9]{0,18}-[a-f0-9]{32}")
                || !runId.startsWith(monitorId + "-") || image == null || image.length < PNG_SIGNATURE.length
                || image.length > MAX_SCREENSHOT_BYTES || !hasPngSignature(image)) return false;
        Path temporary = null;
        try {
            Files.createDirectories(root);
            setPrivatePermissions(root, true);
            Path realRoot = root.toRealPath();
            Path directory = root.resolve(String.valueOf(monitorId)).normalize();
            if (!directory.startsWith(root)) return false;
            Files.createDirectories(directory);
            setPrivatePermissions(directory, true);
            Path realDirectory = directory.toRealPath();
            if (!realDirectory.startsWith(realRoot)) return false;
            Path target = realDirectory.resolve(runId + ".png");
            if (!target.normalize().startsWith(realRoot) || Files.exists(target)) return false;
            purgeExpired(realRoot);
            ensureCapacity(realRoot, image.length);
            temporary = Files.createTempFile(realDirectory, ".browser-artifact-", ".tmp");
            setPrivatePermissions(temporary, false);
            Files.write(temporary, image);
            try {
                Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException unsupported) {
                Files.move(temporary, target);
            }
            return true;
        } catch (IOException | RuntimeException failure) {
            return false;
        } finally {
            if (temporary != null) {
                try {
                    Files.deleteIfExists(temporary);
                } catch (IOException ignored) {
                    // Private temporary files are removed on the next quota sweep.
                }
            }
        }
    }

    @Scheduled(fixedDelayString = "PT1H")
    public synchronized void removeExpiredArtifacts() {
        if (!Files.isDirectory(root)) return;
        try {
            purgeExpired(root.toRealPath());
        } catch (IOException | RuntimeException failure) {
            LOGGER.warn("Could not enforce browser artifact retention.");
        }
    }

    public Path find(long monitorId, String runId) {
        try {
            Path realRoot = root.toRealPath();
            Path file = root.resolve(String.valueOf(monitorId)).resolve(runId + ".png").normalize();
            if (!file.startsWith(root) || !Files.isRegularFile(file)
                    || Files.size(file) > MAX_SCREENSHOT_BYTES) return null;
            if (Files.getLastModifiedTime(file).toInstant().isBefore(Instant.now().minusSeconds(RETENTION_SECONDS))) {
                Files.deleteIfExists(file);
                return null;
            }
            Path realFile = file.toRealPath();
            return realFile.startsWith(realRoot) && hasPngSignature(Files.readAllBytes(realFile)) ? realFile : null;
        } catch (IOException unavailable) {
            return null;
        }
    }

    @Override
    public boolean isAvailable(long taskId, String screenshotRunId) {
        return find(taskId, screenshotRunId) != null;
    }

    private void purgeExpired(Path realRoot) throws IOException {
        Instant cutoff = Instant.now().minusSeconds(RETENTION_SECONDS);
        try (Stream<Path> files = Files.walk(realRoot)) {
            for (Path file : files.filter(Files::isRegularFile).filter(path -> path.toString().endsWith(".png")).toList()) {
                if (Files.getLastModifiedTime(file).toInstant().isBefore(cutoff)) Files.deleteIfExists(file);
            }
        }
    }

    private void ensureCapacity(Path realRoot, long newSize) throws IOException {
        List<Path> files;
        try (Stream<Path> stream = Files.walk(realRoot)) {
            files = stream.filter(Files::isRegularFile).filter(path -> path.toString().endsWith(".png"))
                    .sorted(Comparator.comparing(path -> {
                        try {
                            return Files.getLastModifiedTime(path).toInstant();
                        } catch (IOException unavailable) {
                            return Instant.EPOCH;
                        }
                    })).toList();
        }
        long total = files.stream().mapToLong(path -> {
            try {
                return Files.size(path);
            } catch (IOException unavailable) {
                return 0;
            }
        }).sum();
        for (Path oldest : files) {
            if (total + newSize <= MAX_STORAGE_BYTES) break;
            long size = Files.size(oldest);
            if (Files.deleteIfExists(oldest)) total -= size;
        }
        if (total + newSize > MAX_STORAGE_BYTES) throw new IOException("browser artifact quota exceeded");
    }

    private static boolean hasPngSignature(byte[] image) {
        for (int index = 0; index < PNG_SIGNATURE.length; index++) {
            if (image[index] != PNG_SIGNATURE[index]) return false;
        }
        return true;
    }

    private static void setPrivatePermissions(Path path, boolean directory) throws IOException {
        try {
            Files.setPosixFilePermissions(path,
                    PosixFilePermissions.fromString(directory ? "rwx------" : "rw-------"));
        } catch (UnsupportedOperationException ignored) {
            // Windows ACLs are managed by the process account; supported deployment target is Linux.
        }
    }
}
