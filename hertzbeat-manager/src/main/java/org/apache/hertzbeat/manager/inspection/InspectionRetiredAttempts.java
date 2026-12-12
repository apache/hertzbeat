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

import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Supplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Service;

/** Content-free durable request tombstones, retained independently of deleted run history. */
@Service
public class InspectionRetiredAttempts {
    private static final ConcurrentHashMap<Path, ReentrantLock> LOCKS = new ConcurrentHashMap<>();
    private final Path root;

    @Autowired
    public InspectionRetiredAttempts(Environment environment) {
        this(InspectionStoragePaths.home(environment));
    }

    public InspectionRetiredAttempts(Path home) {
        root = home.toAbsolutePath().normalize().resolve("data/inspection-retired-attempts");
    }

    public void requireActive(String requestId) {
        Path marker = marker(requestId);
        try {
            if (!Files.readAttributes(root, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS).isDirectory()) {
                throw new IOException("Unsafe retirement directory");
            }
            Files.readAttributes(marker, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
            throw InspectionWorkflowStore.error("TRIAL_REQUEST_RETIRED");
        } catch (NoSuchFileException absent) {
            // A new request has no retirement marker.
        } catch (IOException unavailable) {
            throw InspectionWorkflowStore.error("TRIAL_RETIREMENT_UNAVAILABLE");
        }
    }

    /** Serialize admission and retirement through the complete database transaction. */
    public <T> T exclusive(Supplier<T> operation) {
        try {
            Files.createDirectories(root);
            if (!Files.readAttributes(root, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS).isDirectory()) {
                throw new IOException("Unsafe retirement directory");
            }
            var lock = LOCKS.computeIfAbsent(root.toRealPath(), ignored -> new ReentrantLock());
            if (lock.isHeldByCurrentThread()) return operation.get();
            lock.lock();
            try (var channel = FileChannel.open(root.resolve(".admission.lock"), StandardOpenOption.CREATE,
                    StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
                 var fileLock = channel.lock()) {
                return operation.get();
            } finally {
                lock.unlock();
            }
        } catch (IOException unavailable) {
            throw InspectionWorkflowStore.error("TRIAL_RETIREMENT_UNAVAILABLE");
        }
    }

    /** Persist before deleting receipts; nested calls retain the admission lock until commit. */
    public void retire(String requestId) throws IOException {
        exclusive(() -> {
            try {
                persist(requestId);
                return null;
            } catch (IOException unavailable) {
                throw InspectionWorkflowStore.error("TRIAL_RETIREMENT_UNAVAILABLE");
            }
        });
    }

    private void persist(String requestId) throws IOException {
        persistMarker(marker(requestId));
    }

    public boolean versionRetired(String reference) {
        if (reference == null || !reference.matches("[a-f0-9-]{36}@[1-9][0-9]{0,8}")) {
            throw InspectionWorkflowStore.error("INVALID_WORKFLOW_REVISION");
        }
        try {
            if (!Files.readAttributes(root, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS).isDirectory()) {
                throw new IOException("Unsafe retirement directory");
            }
            Files.readAttributes(root.resolve("version-" + reference), BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
            return true;
        } catch (NoSuchFileException absent) {
            return false;
        } catch (IOException unavailable) {
            throw InspectionWorkflowStore.error("TRIAL_RETIREMENT_UNAVAILABLE");
        }
    }

    public void retireVersion(String reference) {
        exclusive(() -> {
            versionRetired(reference);
            try { persistMarker(root.resolve("version-" + reference)); }
            catch (IOException unavailable) { throw InspectionWorkflowStore.error("TRIAL_RETIREMENT_UNAVAILABLE"); }
            return null;
        });
    }

    private void persistMarker(Path marker) throws IOException {
        Files.createDirectories(root);
        if (Files.isSymbolicLink(root)) throw new IOException("Unsafe retirement directory");
        try (var file = FileChannel.open(marker, StandardOpenOption.CREATE, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS)) {
            file.force(true);
        }
        try (var directory = FileChannel.open(root, StandardOpenOption.READ);
             var parent = FileChannel.open(root.getParent(), StandardOpenOption.READ)) {
            directory.force(true);
            parent.force(true);
        }
    }

    private Path marker(String requestId) {
        try {
            if (requestId == null || !UUID.fromString(requestId).toString().equals(requestId)) throw new IllegalArgumentException();
            return root.resolve(requestId);
        } catch (IllegalArgumentException invalid) {
            throw InspectionWorkflowStore.error("INVALID_RUN_REQUEST");
        }
    }
}
