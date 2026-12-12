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

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.scheduling.annotation.Scheduled;

/** Durable node receipts and private run-owned files. Unknown side effects are never automatically replayed. */
@Service
public class InspectionActionStore {
    private static final int MAX_FILE_BYTES = 512 * 1024;
    private final JdbcTemplate sql;
    private final Path root;
    private final InspectionArtifactRetention retention;
    @Value("${hertzbeat.inspection.artifact.retention-ms:604800000}")
    private long retentionMs = 604800000L;

    @Autowired
    public InspectionActionStore(JdbcTemplate sql, Environment environment) {
        this(sql, InspectionStoragePaths.home(environment));
    }

    public InspectionActionStore(JdbcTemplate sql, Path home) {
        this.sql = sql;
        this.root = home.toAbsolutePath().normalize().resolve("data/inspection-artifacts");
        this.retention = new InspectionArtifactRetention(root);
    }

    public boolean claim(String runId, String nodeRunId, String nodeId, String action) {
        return claim(runId, nodeRunId, nodeId, action, new JsonObject());
    }

    public boolean claim(String runId, String nodeRunId, String nodeId, String action, JsonObject detail) {
        identity(runId);
        if (nodeRunId == null || !nodeRunId.matches("[A-Za-z0-9_-]{1,128}")) throw new IllegalArgumentException("INVALID_NODE_RUN");
        if (detail.toString().length() > 16_384) throw new IllegalArgumentException("ACTION_RESULT_TOO_LARGE");
        try {
            sql.update("insert into hzb_inspection_action (run_id,node_run_id,node_id,action_type,state,detail_json,created_at) values (?,?,?,?, 'STARTED',?,?)",
                    runId, nodeRunId, nodeId, action, InspectionSecretBoundary.publicResult(detail.toString()), System.currentTimeMillis());
            return true;
        } catch (DuplicateKeyException duplicate) {
            return false;
        }
    }

    public void finish(String runId, String nodeRunId, String state, JsonObject detail) {
        String value = detail.toString();
        if (value.length() > 256 * 1024) throw new IllegalArgumentException("ACTION_RESULT_TOO_LARGE");
        sql.update("update hzb_inspection_action set state=?,detail_json=?,finished_at=? where run_id=? and node_run_id=? and state='STARTED'",
                state, InspectionSecretBoundary.publicResult(value), System.currentTimeMillis(), runId, nodeRunId);
    }

    public void settle(String runId) {
        sql.update("update hzb_inspection_action set state='UNKNOWN',finished_at=? where run_id=? and state='STARTED'",
                System.currentTimeMillis(), runId);
    }

    public void settle(String runId, String rootStatus) {
        if (("CANCELLED".equals(rootStatus) || "TIMED_OUT".equals(rootStatus))) {
            for (var receipt : list(runId)) {
                if (!"STARTED".equals(receipt.state()) || !"control".equals(receipt.action()) || !receipt.nodeId().isEmpty()) continue;
                var detail = JsonParser.parseString(receipt.detailJson()).getAsJsonObject();
                if (!new JsonPrimitive("root").equals(detail.get("executionScopeId"))
                        || !new JsonPrimitive("root").equals(detail.get("callType"))
                        || !new JsonPrimitive("").equals(detail.get("parentInvocationId"))
                        || !new JsonPrimitive("").equals(detail.get("callerNodeId"))
                        || !detail.has("invocationId") || !detail.get("invocationId").isJsonPrimitive()
                        || !receipt.nodeRunId().equals("invocation-" + detail.get("invocationId").getAsString())) continue;
                detail.addProperty("outcome", rootStatus);
                finish(runId, receipt.nodeRunId(), rootStatus, detail);
            }
        }
        // Interrupted side effects and child lifecycles retain their independently unknown outcomes.
        settle(runId);
    }

    public void recoverInterrupted() {
        sql.update("update hzb_inspection_action set state='UNKNOWN',finished_at=? where state='STARTED'",
                System.currentTimeMillis());
    }

    public List<Receipt> list(String runId) {
        identity(runId);
        return sql.query("select * from hzb_inspection_action where run_id=? order by created_at,node_run_id",
                (row, index) -> new Receipt(row.getString("node_run_id"), row.getString("node_id"),
                        row.getString("action_type"), row.getString("state"), InspectionSecretBoundary.publicResult(row.getString("detail_json")),
                        row.getLong("created_at"), row.getObject("finished_at", Long.class)), runId);
    }

    public synchronized String write(String runId, byte[] bytes, String extension) throws IOException {
        identity(runId);
        if (bytes.length > fileLimit(extension) || !List.of("png", "json", "eml", "html").contains(extension)) throw new IOException("ARTIFACT_LIMIT");
        Files.createDirectories(root);
        if (Files.isSymbolicLink(root)) throw new IOException("ARTIFACT_PATH_UNSAFE");
        privateMode(root, true);
        Path directory = root.resolve(runId);
        Files.createDirectories(directory);
        if (Files.isSymbolicLink(directory)) throw new IOException("ARTIFACT_PATH_UNSAFE");
        privateMode(directory, true);
        try (var files = Files.walk(root, 2)) {
            long size = files.filter(path -> Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)).mapToLong(path -> {
                try {
                    return Files.size(path);
                } catch (IOException unavailable) {
                    return MAX_FILE_BYTES;
                }
            }).sum();
            if (size + bytes.length > 64L * 1024 * 1024) throw new IOException("ARTIFACT_STORAGE_FULL");
        }
        String id = UUID.randomUUID() + "." + extension;
        Path temporary = Files.createTempFile(directory, ".artifact-", ".tmp");
        try {
            privateMode(temporary, false);
            Files.write(temporary, bytes);
            Files.move(temporary, directory.resolve(id), StandardCopyOption.ATOMIC_MOVE);
            try {
                retention.enroll(directory.resolve(id), Math.addExact(System.currentTimeMillis(), Math.max(1000L, retentionMs)));
            } catch (IOException failed) {
                Files.deleteIfExists(directory.resolve(id));
                throw failed;
            }
        } finally { Files.deleteIfExists(temporary); }
        return id;
    }

    public Path read(String runId, String id) throws IOException {
        identity(runId);
        if (id == null || !id.matches("[a-f0-9-]{36}\\.(png|json|eml|html)")) throw new IOException("ARTIFACT_NOT_FOUND");
        Path file = root.resolve(runId).resolve(id);
        if (Files.isSymbolicLink(root) || Files.isSymbolicLink(file.getParent()) || Files.isSymbolicLink(file)
                || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > fileLimit(id.substring(id.lastIndexOf('.') + 1))) {
            throw new IOException("ARTIFACT_NOT_FOUND");
        }
        if (retention.expired(file, System.currentTimeMillis())) throw new IOException("ARTIFACT_EXPIRED");
        return file;
    }

    @Scheduled(fixedDelayString = "${hertzbeat.inspection.artifact.cleanup-ms:3600000}")
    public synchronized void cleanupExpired() throws IOException {
        var active = new java.util.HashSet<>(sql.queryForList(
                "select id from hzb_inspection_workflow_run where status in ('QUEUED','RUNNING')", String.class));
        retention.cleanup(System.currentTimeMillis(), active);
    }

    private static int fileLimit(String extension) {
        return switch (extension) {
            case "png" -> 2 * 1024 * 1024;
            case "html" -> 12 * 1024 * 1024;
            default -> MAX_FILE_BYTES;
        };
    }

    private static void identity(String value) {
        if (value == null || !value.matches("[a-f0-9-]{36}")) throw new IllegalArgumentException("INVALID_RUN_ID");
    }

    private static void privateMode(Path path, boolean directory) throws IOException {
        try { Files.setPosixFilePermissions(path, PosixFilePermissions.fromString(directory ? "rwx------" : "rw-------")); }
        catch (UnsupportedOperationException ignored) { /* Use platform ACLs on platforms without POSIX support. */ }
    }

    /** Durable receipt metadata and bounded result, without resolved credentials. */
    public record Receipt(String nodeRunId, String nodeId, String action, String state, String detailJson,
                          long createdAt, Long finishedAt) { }
}
