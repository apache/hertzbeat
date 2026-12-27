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

package org.apache.hertzbeat.manager.service.impl;

import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

/** Immutable workspace incidents declared with their first graph signal. */
@Service
@RequiredArgsConstructor
public class WorkspaceIncidentService {
    private static final int PAGE_SIZE = 25;
    private static final Set<String> SEVERITIES = Set.of("SEV1", "SEV2", "SEV3", "SEV4", "SEV5", "UNKNOWN");
    private final JdbcTemplate sql;
    private final IncidentGraphEvidence evidence;

    /** Explicit declaration with the native reads observed on the applied graph. */
    public record Declaration(String title, String severity, JsonNode signal) {
    }

    /** Durable graph evidence and its authenticated declaring principal. */
    public record Document(UUID key, String title, String severity, String creator, long createdAt, JsonNode signal) {
    }

    /** Directory entries omit the measurement payload. */
    public record Entry(UUID key, String title, String severity, long createdAt) {
    }

    /** A stable, bounded page ordered by declaration time. */
    public record Directory(List<Entry> items, boolean hasNext) {
    }

    public Directory list(String workspace, int page) {
        require(page >= 0);
        var items = sql.query("""
                SELECT incident_key, title, severity, created_at FROM hzb_workspace_incident
                WHERE workspace_id = ? ORDER BY created_at DESC, incident_key LIMIT ? OFFSET ?
                """, (row, index) -> new Entry(UUID.fromString(row.getString(1)), row.getString(2), row.getString(3), row.getLong(4)),
                workspace, PAGE_SIZE + 1, (long) page * PAGE_SIZE);
        return new Directory(items.stream().limit(PAGE_SIZE).toList(), items.size() > PAGE_SIZE);
    }

    public Document get(String workspace, UUID key) {
        return find(workspace, key).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
    }

    private Optional<Document> find(String workspace, UUID key) {
        return sql.query("""
                SELECT title, severity, creator, created_at, signal_json FROM hzb_workspace_incident
                WHERE workspace_id = ? AND incident_key = ?
                """, (row, index) -> new Document(key, row.getString(1), row.getString(2), row.getString(3), row.getLong(4),
                ExploreEvidenceDocument.JSON.readTree(row.getString(5))), workspace, key.toString()).stream().findFirst();
    }

    public Document declare(String workspace, String creator, UUID key, Declaration draft) {
        require(draft != null && draft.title() != null && !draft.title().isBlank() && draft.title().length() <= 120
                && draft.severity() != null && SEVERITIES.contains(draft.severity()) && draft.signal() != null);
        var saved = find(workspace, key);
        if (saved.isPresent()) {
            return sameDeclaration(saved.get(), creator, draft);
        }
        evidence.verify(workspace, draft.signal());
        var document = new Document(key, draft.title().strip(), draft.severity(), creator, System.currentTimeMillis(), draft.signal());
        // One insert commits the incident and the entire verified first signal together.
        try {
            sql.update("""
                    INSERT INTO hzb_workspace_incident (workspace_id, incident_key, title, severity, creator, created_at, signal_json)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """, workspace, key.toString(), document.title(), document.severity(), creator, document.createdAt(), draft.signal().toString());
            return document;
        } catch (DuplicateKeyException concurrent) {
            return sameDeclaration(get(workspace, key), creator, draft);
        }
    }

    private Document sameDeclaration(Document saved, String creator, Declaration draft) {
        if (!saved.creator().equals(creator) || !saved.title().equals(draft.title().strip())
                || !saved.severity().equals(draft.severity()) || !saved.signal().equals(draft.signal())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Incident key already used");
        }
        return saved;
    }

    static void require(boolean valid) {
        if (!valid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid incident declaration");
        }
    }
}
