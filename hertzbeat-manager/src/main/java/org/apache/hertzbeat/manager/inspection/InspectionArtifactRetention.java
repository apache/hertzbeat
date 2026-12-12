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
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Set;

/** Opt-in per-file expiry. Pre-existing files without an enrollment marker are never removed. */
final class InspectionArtifactRetention {
    private final Path root;

    InspectionArtifactRetention(Path root) { this.root = root; }

    void enroll(Path file, long expiresAt) throws IOException {
        Path marker = Path.of(file + ".expires");
        Files.createFile(marker);
        try {
            Files.setPosixFilePermissions(marker, PosixFilePermissions.fromString("rw-------"));
        } catch (UnsupportedOperationException ignored) { /* Platform ACL applies. */ }
        Files.writeString(marker, Long.toString(expiresAt));
    }

    boolean expired(Path file, long now) throws IOException {
        Path marker = Path.of(file + ".expires");
        if (!Files.isRegularFile(marker, LinkOption.NOFOLLOW_LINKS) || Files.size(marker) > 24) return false;
        try { return Long.parseLong(Files.readString(marker)) <= now; }
        catch (NumberFormatException malformed) { return false; }
    }

    int cleanup(long now, Set<String> activeRuns) throws IOException {
        if (!Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) return 0;
        int removed = 0;
        try (var files = Files.walk(root, 2)) {
            for (Path file : files.filter(path -> path.getFileName().toString().matches("[a-f0-9-]{36}\\.(png|json|eml|html)")).toList()) {
                String run = file.getParent().getFileName().toString();
                if (!run.matches("[a-f0-9-]{36}") || activeRuns.contains(run) || Files.isSymbolicLink(file.getParent())
                        || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || !expired(file, now)) continue;
                Files.delete(file);
                Files.deleteIfExists(Path.of(file + ".expires"));
                removed++;
            }
        }
        return removed;
    }
}
