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

import static org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore.error;

import com.google.gson.Gson;
import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.NoSuchFileException;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Service;

/** Content-free durable deletion intents. SQL commit precedes artifact deletion; pending jobs survive restart. */
@Service
public class InspectionDeletionJournal {
    private static final Gson GSON = new Gson();
    private final Path root;
    private final Path artifacts;

    @Autowired
    public InspectionDeletionJournal(Environment environment) {
        this(InspectionStoragePaths.home(environment));
    }

    public InspectionDeletionJournal(Path home) {
        root = home.toAbsolutePath().normalize().resolve("data/inspection-deletions");
        artifacts = home.toAbsolutePath().normalize().resolve("data/inspection-artifacts");
    }

    public Job find(String id) {
        Path file = path(id);
        try {
            var attributes = Files.readAttributes(file, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
            if (Files.isSymbolicLink(root) || !attributes.isRegularFile() || attributes.size() > 262_144) throw new IOException();
            Job job = GSON.fromJson(Files.readString(file), Job.class);
            if (job == null || !id.equals(job.id()) || job.runIds() == null || job.checkpointIds() == null) throw new IOException();
            return job;
        } catch (NoSuchFileException absent) {
            return null;
        } catch (IOException | RuntimeException failed) {
            throw error("INSPECTION_DELETE_STORAGE_UNAVAILABLE");
        }
    }

    public List<Job> pending() {
        try (var files = Files.list(root)) {
            if (Files.isSymbolicLink(root)) throw new IOException();
            return files.filter(p -> p.getFileName().toString().matches("[a-f0-9-]{36}\\.json"))
                    .map(p -> find(p.getFileName().toString().replace(".json", "")))
                    .filter(job -> !"DONE".equals(job.state())).toList();
        } catch (NoSuchFileException absent) { return List.of(); }
        catch (IOException failed) { throw error("INSPECTION_DELETE_STORAGE_UNAVAILABLE"); }
    }

    public Job save(Job job) {
        try {
            Files.createDirectories(root);
            if (Files.isSymbolicLink(root)) throw new IOException();
            Path destination = path(job.id());
            Path temporary = Files.createTempFile(root, "pending-", ".tmp");
            try {
                Files.writeString(temporary, GSON.toJson(job));
                try (var file = FileChannel.open(temporary, StandardOpenOption.WRITE)) { file.force(true); }
                Files.move(temporary, destination, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
                try (var directory = FileChannel.open(root, StandardOpenOption.READ);
                     var parent = FileChannel.open(root.getParent(), StandardOpenOption.READ)) {
                    directory.force(true);
                    parent.force(true);
                }
            } finally { Files.deleteIfExists(temporary); }
            return job;
        } catch (IOException failed) { throw error("INSPECTION_DELETE_STORAGE_UNAVAILABLE"); }
    }

    public void deleteArtifacts(List<String> runIds) throws IOException {
        if (Files.isSymbolicLink(artifacts)) throw new IOException();
        for (String id : runIds) {
            uuid(id);
            Path directory = artifacts.resolve(id);
            try {
                if (!Files.readAttributes(directory, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS).isDirectory()) throw new IOException();
            } catch (NoSuchFileException absent) { continue; }
            try (var files = Files.list(directory)) {
                for (Path file : files.toList()) {
                    if (!file.getFileName().toString().matches("[a-f0-9-]{36}\\.(png|json|html|eml)(\\.expires)?")
                            || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) throw new IOException();
                    Files.deleteIfExists(file);
                }
            }
            try (var channel = FileChannel.open(directory, StandardOpenOption.READ)) { channel.force(true); }
            Files.deleteIfExists(directory);
            try (var channel = FileChannel.open(artifacts, StandardOpenOption.READ)) { channel.force(true); }
        }
    }

    private Path path(String id) {
        uuid(id);
        return root.resolve(id + ".json");
    }

    static void uuid(String id) {
        try {
            if (id == null || !UUID.fromString(id).toString().equals(id)) throw error("INVALID_DELETE_REQUEST");
        } catch (IllegalArgumentException invalid) { throw error("INVALID_DELETE_REQUEST"); }
    }

    /** Durable intent retained for idempotent retries across process restarts. */
    public record Job(String id, String kind, String workflowId, String previewToken, boolean stopSchedule,
                      List<String> runIds, List<String> checkpointIds, String state) {
        Job state(String value) { return new Job(id, kind, workflowId, previewToken, stopSchedule, runIds, checkpointIds, value); }
    }
}
