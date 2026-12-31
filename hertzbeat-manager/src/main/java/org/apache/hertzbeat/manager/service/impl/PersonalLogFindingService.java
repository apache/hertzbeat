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
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.apache.commons.codec.digest.DigestUtils;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** Captures private findings under the exact authenticated workspace and reader. */
@Service
@RequiredArgsConstructor
public class PersonalLogFindingService {
    private static final int PAGE_SIZE = 25;
    private final JdbcTemplate sql;

    /** Captures or replaces a cell, or changes only the annotation at its saved revision. */
    public record Edit(Long revision, JsonNode cell, JsonNode annotation) {
        public Edit(Long revision, JsonNode cell) {
            this(revision, cell, null);
        }
    }

    /** A snapshot and its revision, used for subsequent edits or removal. */
    public record Finding(UUID key, long revision, JsonNode cell) { }

    /** Original JSON of the private finding at the revision selected by the reader. */
    public record Source(UUID key, long revision, String snapshot) { }

    /** A bounded page of the reader's findings, in capture order. */
    public record Page(List<Finding> items, boolean hasNext) { }

    public Page list(String workspace, String reader, int page) {
        ExploreEvidenceDocument.require(page >= 0);
        var items = sql.query("""
                SELECT finding_key, revision, cell_json FROM hzb_log_finding WHERE owner_key = ?
                ORDER BY created_at DESC, finding_key LIMIT ? OFFSET ?
                """, (row, index) -> new Finding(UUID.fromString(row.getString(1)), row.getLong(2),
                ExploreEvidenceDocument.readStoredJson(row.getString(3))), owner(workspace, reader), PAGE_SIZE + 1, (long) page * PAGE_SIZE);
        return new Page(items.stream().limit(PAGE_SIZE).toList(), items.size() > PAGE_SIZE);
    }

    public Source source(String workspace, String reader, UUID key, long revision) {
        ExploreEvidenceDocument.require(revision >= 0);
        return new Source(key, revision, snapshot(owner(workspace, reader), key, revision));
    }

    @Transactional
    public Finding save(String workspace, String reader, UUID key, Edit edit) {
        ExploreEvidenceDocument.require(edit != null && (edit.revision() == null || edit.revision() >= 0));
        String owner = owner(workspace, reader);
        JsonNode cell = edit.annotation() == null ? edit.cell() : annotate(owner, key, edit);
        if (edit.revision() == null && cell != null && "logSnapshot".equals(cell.path("kind").asString(""))) {
            cell = LogFindingDocument.readSnapshot(cell);
        }
        String encoded = LogFindingDocument.encode(cell);
        if (edit.revision() == null) {
            try {
                sql.update("""
                        INSERT INTO hzb_log_finding (owner_key, finding_key, created_at, revision, cell_json)
                        VALUES (?, ?, ?, 0, ?)
                        """, owner, key.toString(), System.currentTimeMillis(), encoded);
            } catch (DuplicateKeyException duplicate) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Finding already exists", duplicate);
            }
            return new Finding(key, 0, cell);
        }
        requireChanged(sql.update("""
                UPDATE hzb_log_finding SET cell_json = ?, revision = revision + 1
                WHERE owner_key = ? AND finding_key = ? AND revision = ?
                """, encoded, owner, key.toString(), edit.revision()));
        return new Finding(key, edit.revision() + 1, cell);
    }

    private JsonNode annotate(String owner, UUID key, Edit edit) {
        JsonNode annotation = edit.annotation();
        ExploreEvidenceDocument.require(edit.revision() != null && edit.cell() == null && annotation.isObject()
                && annotation.has("title") && Set.of("title", "note").containsAll(annotation.propertyNames()));
        var stored = ExploreEvidenceDocument.readStoredJson(snapshot(owner, key, edit.revision()));
        ExploreEvidenceDocument.require(stored instanceof ObjectNode);
        var cell = (ObjectNode) stored;
        cell.set("title", annotation.get("title"));
        if (annotation.has("note")) {
            cell.set("note", annotation.get("note"));
        } else {
            cell.remove("note");
        }
        return cell;
    }

    private String snapshot(String owner, UUID key, long revision) {
        return sql.query("""
                SELECT cell_json FROM hzb_log_finding WHERE owner_key = ? AND finding_key = ? AND revision = ?
                """, (row, index) -> row.getString(1), owner, key.toString(), revision)
                .stream().findFirst().orElseThrow(PersonalLogFindingService::revisionConflict);
    }

    public void remove(String workspace, String reader, UUID key, long revision) {
        ExploreEvidenceDocument.require(revision >= 0);
        requireChanged(sql.update("DELETE FROM hzb_log_finding WHERE owner_key = ? AND finding_key = ? AND revision = ?",
                owner(workspace, reader), key.toString(), revision));
    }

    private static String owner(String workspace, String reader) {
        ExploreEvidenceDocument.require(workspace != null && !workspace.isBlank() && reader != null && !reader.isBlank());
        return DigestUtils.sha256Hex(ExploreEvidenceDocument.JSON.writeValueAsBytes(List.of(workspace, reader)));
    }

    private static void requireChanged(int changed) {
        if (changed != 1) {
            throw revisionConflict();
        }
    }

    private static ResponseStatusException revisionConflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "Finding revision changed");
    }
}
