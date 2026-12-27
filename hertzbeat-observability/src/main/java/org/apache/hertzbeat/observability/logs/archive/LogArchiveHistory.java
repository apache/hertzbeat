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

package org.apache.hertzbeat.observability.logs.archive;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.type.TypeReference;

/** Stores immutable search results independently of the live warehouse and the source object store. */
@Service
class LogArchiveHistory {
    private static final String TABLE = "hzb_log_archive_view";
    private static final String COLUMNS = "id,archive_name,query_text,start_ms,end_ms,created_at,expires_at,view_name,retention_days,"
            + "object_count,compressed_bytes,match_count";
    private static final int PAGE_SIZE = 25;
    private final JdbcTemplate sql;
    private final LogArchiveSearch search;

    LogArchiveHistory(JdbcTemplate sql, LogArchiveSearch search) {
        this.sql = sql;
        this.search = search;
    }

    record Summary(String workspace, String id, LogArchiveSearch.Query source, long createdAt, long expiresAt, String name, Integer days,
                   LogArchiveSearch.Estimate scan, int matches) { }

    record View(Summary info, List<LogArchiveSearch.Match> records) { }

    record Page(String workspace, List<Summary> items, boolean more) { }

    record Retention(String name, int days) { }

    View create(String workspace, UUID id, LogArchiveSearch.Query source) {
        if (source == null || id == null) {
            throw new IllegalArgumentException("Archive search and request ID required");
        }
        var existing = find(workspace, id);
        if (existing != null) {
            return sameSource(existing, source);
        }
        var result = search.search(workspace, source);
        long now = Instant.now().toEpochMilli();
        long expires = now + Duration.ofDays(1).toMillis();
        String records = Objects.requireNonNull(JsonUtil.toJson(result.records()));
        try {
            sql.update("INSERT INTO " + TABLE + " (workspace_id," + COLUMNS + ",records_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    workspace, id.toString(), source.archive(), source.query(), source.start(), source.end(), now, expires, null, null,
                    result.scan().objects(), result.scan().compressedBytes(), result.records().size(), records);
        } catch (DuplicateKeyException concurrent) {
            return sameSource(read(workspace, id), source);
        }
        return read(workspace, id);
    }

    Page list(String workspace, int page) {
        if (page < 0) {
            throw new IllegalArgumentException("Invalid archive result page");
        }
        var rows = sql.query("SELECT workspace_id," + COLUMNS + " FROM " + TABLE + " WHERE workspace_id=? AND expires_at>?"
                + " ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?", (rs, i) -> summary(rs), workspace, Instant.now().toEpochMilli(),
                PAGE_SIZE + 1, (long) page * PAGE_SIZE);
        return new Page(workspace, rows.stream().limit(PAGE_SIZE).toList(), rows.size() > PAGE_SIZE);
    }

    View read(String workspace, UUID id) {
        var view = find(workspace, id);
        if (view == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "archive_view_unavailable");
        }
        return view;
    }

    View retain(String workspace, UUID id, Retention retention) {
        if (retention == null || retention.name() == null || retention.name().isBlank() || retention.name().length() > 100
                || retention.days() < 1 || retention.days() > 30) {
            throw new IllegalArgumentException("Invalid view name or retention");
        }
        String name = retention.name().trim();
        long now = Instant.now().toEpochMilli();
        sql.update("UPDATE " + TABLE + " SET view_name=?,retention_days=?,expires_at=? "
                + "WHERE workspace_id=? AND id=? AND expires_at>? AND view_name IS NULL", name, retention.days(),
                now + Duration.ofDays(retention.days()).toMillis(), workspace, id.toString(), now);
        var view = read(workspace, id);
        if (!name.equals(view.info().name()) || !Integer.valueOf(retention.days()).equals(view.info().days())) {
            throw conflict();
        }
        return view;
    }

    @Scheduled(fixedDelayString = "PT15M")
    void expire() {
        sql.update("DELETE FROM " + TABLE + " WHERE expires_at<=?", Instant.now().toEpochMilli());
    }

    private View find(String workspace, UUID id) {
        var rows = sql.query("SELECT workspace_id," + COLUMNS + ",records_json FROM " + TABLE + " WHERE workspace_id=? AND id=? AND expires_at>?",
                (rs, i) -> new View(summary(rs), Objects.requireNonNull(JsonUtil.fromJson(rs.getString("records_json"),
                        new TypeReference<List<LogArchiveSearch.Match>>() { }))), workspace, id.toString(), Instant.now().toEpochMilli());
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private static Summary summary(ResultSet rs) throws SQLException {
        var query = new LogArchiveSearch.Query(rs.getString("archive_name"), rs.getString("query_text"), rs.getLong("start_ms"), rs.getLong("end_ms"));
        var scan = new LogArchiveSearch.Estimate(rs.getInt("object_count"), rs.getLong("compressed_bytes"));
        return new Summary(rs.getString("workspace_id"), rs.getString("id"), query, rs.getLong("created_at"), rs.getLong("expires_at"), rs.getString("view_name"),
                rs.getObject("retention_days", Integer.class), scan, rs.getInt("match_count"));
    }

    private static View sameSource(View existing, LogArchiveSearch.Query source) {
        if (!source.equals(existing.info().source())) {
            throw conflict();
        }
        return existing;
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "archive_view_changed");
    }
}
