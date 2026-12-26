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

package org.apache.hertzbeat.manager.service.logs;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** The scoped registry row serializes triage actions, the background reader and their history. */
@Repository
@RequiredArgsConstructor
public class LogIssueLifecycle {
    static final String OPEN = "open";
    static final String REVIEWED = "reviewed";
    static final String RESOLVED = "resolved";
    static final String EXCLUDED = "excluded";
    private static final int HISTORY_PAGE = 20;
    private final JdbcTemplate sql;

    /** A recorded decision and the occurrence supporting an automatic transition. */
    public record Change(long revision, String status, String owner, String actor, String reason, String changedNs, String evidenceNs) { }

    /** Current ownership and one page of changes in reverse revision order. */
    public record Timeline(String status, String owner, long revision, List<Change> changes) { }

    /** Writes compare the revision observed by the operator. */
    public record Edit(Long revision, String action) { }

    record Period(long from, Long until) {
        boolean contains(long nanos) { return nanos >= from && (until == null || nanos < until); }
    }

    record View(String status, String owner, long revision, long changed, Long regression, List<Period> exclusions) {
        static final View NEW = new View(OPEN, null, 0, 0, null, List.of());
    }

    Map<String, View> views(String workspace, String source, Set<String> keys, long start, long end) {
        if (keys.isEmpty()) return Map.of();
        var args = new ArrayList<Object>(List.of(end, start, workspace, source));
        args.addAll(keys);
        var result = new HashMap<String, View>();
        sql.query("""
                SELECT i.fingerprint,i.issue_status,i.owner_name,i.revision,i.changed_ns,c.changed_ns,c.excluded_until_ns,
                  (SELECT MAX(r.evidence_ns) FROM hzb_log_issue_change r WHERE r.issue_id=i.issue_id AND r.reason='regression')
                FROM hzb_log_error_issue i LEFT JOIN hzb_log_issue_change c ON i.issue_id=c.issue_id
                  AND c.issue_status='excluded' AND c.changed_ns<=? AND (c.excluded_until_ns IS NULL OR c.excluded_until_ns>?)
                WHERE i.workspace_id=? AND i.source_kind=? AND i.revision>0 AND i.fingerprint IN (
                """ + String.join(",", Collections.nCopies(keys.size(), "?")) + ") ORDER BY c.changed_ns",
                (RowCallbackHandler) row -> {
                    String key = row.getString(1);
                    var view = result.get(key);
                    if (view == null) {
                        view = new View(row.getString(2), row.getString(3), row.getLong(4), row.getLong(5), row.getObject(8, Long.class), new ArrayList<>());
                        result.put(key, view);
                    }
                    if (row.getObject(6) != null) view.exclusions().add(new Period(row.getLong(6), row.getObject(7, Long.class)));
                }, args.toArray());
        return result;
    }

    // A historical read can discover a late delivery behind the background cursor.
    // Rewind to the decision so the unfiltered reader can identify the first regression.
    void revisit(String workspace, String source, String key, View view, long candidate) {
        sql.update("""
                UPDATE hzb_log_error_issue SET checked_ms=?,next_check_ms=? WHERE workspace_id=? AND source_kind=?
                AND fingerprint=? AND revision=? AND checked_ms>=?
                """, view.changed() / 1_000_000L, System.currentTimeMillis(), workspace, source, key, view.revision(), candidate / 1_000_000L);
    }

    record Head(String id, String status, String owner, long revision, long changed, Long seen, Long cursor) { }

    private Head head(String workspace, String source, UUID id, boolean lock) {
        var rows = sql.query("""
                SELECT issue_id,issue_status,owner_name,revision,changed_ns,last_seen_ns,checked_ms FROM hzb_log_error_issue
                WHERE workspace_id=? AND source_kind=? AND issue_id=?
                """ + (lock ? " FOR UPDATE" : ""), (r, n) -> new Head(r.getString(1), r.getString(2), r.getString(3),
                        r.getLong(4), r.getLong(5), r.getObject(6, Long.class), r.getObject(7, Long.class)), workspace, source, id.toString());
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "log_issue_missing");
        return rows.getFirst();
    }

    @Transactional(readOnly = true)
    public Timeline timeline(String workspace, String source, UUID id, int page) {
        if (page < 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid_issue_page");
        var head = head(workspace, source, id, false);
        var history = sql.query("""
                SELECT revision,issue_status,owner_name,actor,reason,changed_ns,evidence_ns FROM hzb_log_issue_change
                WHERE issue_id=? AND revision<=? ORDER BY revision DESC LIMIT ? OFFSET ?
                """, (r, n) -> change(r), head.id(), head.revision(), HISTORY_PAGE, (long) page * HISTORY_PAGE);
        return new Timeline(head.status(), head.owner(), head.revision(), history);
    }

    private static Change change(ResultSet row) throws SQLException {
        return new Change(row.getLong(1), row.getString(2), row.getString(3), row.getString(4), row.getString(5),
                row.getString(6), row.getString(7));
    }

    @Transactional
    public void edit(String workspace, String source, UUID id, Edit edit, String actor) {
        if (edit == null || edit.revision() == null || edit.revision() < 0 || edit.action() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid_issue_change");
        }
        var current = head(workspace, source, id, true);
        if (current.revision() != edit.revision()) throw new ResponseStatusException(HttpStatus.CONFLICT, "stale_issue_revision");
        String status = current.status();
        String owner = current.owner();
        String reason = "manual";
        switch (edit.action()) {
            case OPEN, REVIEWED, RESOLVED, EXCLUDED -> status = edit.action();
            case "claim", "unassign" -> {
                if (EXCLUDED.equals(status) || RESOLVED.equals(status)) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "issue_not_active");
                }
                reason = edit.action();
                if ("claim".equals(reason)) {
                    status = REVIEWED;
                    owner = actor;
                } else {
                    owner = null;
                }
            }
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid_issue_action");
        }
        if (status.equals(current.status()) && java.util.Objects.equals(owner, current.owner())) return;
        long now = nowNanos();
        append(current, status, owner, actor, reason, now, null);
        // A manual decision supersedes errors that happened before it, including late deliveries.
        sql.update("UPDATE hzb_log_error_issue SET checked_ms=?,next_check_ms=? WHERE issue_id=?",
                now / 1_000_000L, EXCLUDED.equals(status) ? null : now / 1_000_000L, current.id());
    }

    private void append(Head head, String status, String owner, String actor, String reason, long now, Long evidence) {
        if (EXCLUDED.equals(head.status())) {
            sql.update("UPDATE hzb_log_issue_change SET excluded_until_ns=? WHERE issue_id=? AND revision=?", now, head.id(), head.revision());
        }
        long revision = head.revision() + 1;
        sql.update("""
                INSERT INTO hzb_log_issue_change(issue_id,revision,issue_status,owner_name,actor,reason,changed_ns,evidence_ns)
                VALUES (?,?,?,?,?,?,?,?)
                """, head.id(), revision, status, owner, actor, reason, now, evidence);
        sql.update("UPDATE hzb_log_error_issue SET issue_status=?,owner_name=?,revision=?,changed_ns=? WHERE issue_id=?",
                status, owner, revision, now, head.id());
    }

    record Watch(String workspace, String source, String key, UUID id, long revision, long cursor) { }

    List<Watch> due(long now) {
        return sql.query("""
                SELECT workspace_id,source_kind,fingerprint,issue_id,revision,checked_ms FROM hzb_log_error_issue
                WHERE next_check_ms<=? AND checked_ms IS NOT NULL ORDER BY next_check_ms,issue_id LIMIT 32
                """, (r, n) -> new Watch(r.getString(1), r.getString(2), r.getString(3), UUID.fromString(r.getString(4)),
                        r.getLong(5), r.getLong(6)), now);
    }

    void defer(Watch watch, long next) {
        sql.update("UPDATE hzb_log_error_issue SET next_check_ms=? WHERE issue_id=? AND revision=? AND checked_ms=?",
                next, watch.id().toString(), watch.revision(), watch.cursor());
    }

    @Transactional
    public void advance(Watch watch, List<Long> times, long end, long now, long idleMs, long pollMs) {
        var current = head(watch.workspace(), watch.source(), watch.id(), true);
        if (current.revision() != watch.revision() || current.cursor() != watch.cursor() || EXCLUDED.equals(current.status())) return;
        long latest = times.stream().mapToLong(Long::longValue).max().orElse(0L);
        long seen = Math.max(current.seen() == null ? 0 : current.seen(), latest);
        long idleAt = Math.max(seen, current.changed()) / 1_000_000L + idleMs;
        boolean resolved = RESOLVED.equals(current.status());
        if (resolved) {
            var first = times.stream().mapToLong(Long::longValue).filter(t -> t > current.changed()).min();
            if (first.isPresent()) {
                append(current, OPEN, current.owner(), null, "regression", first.getAsLong(), first.getAsLong());
                resolved = false;
            }
        } else if (end == now && end > idleAt) {
            append(current, RESOLVED, current.owner(), null, "inactive", end * 1_000_000L, seen > 0 ? seen : null);
            resolved = true;
        }
        long next = end < now ? now : resolved ? now + pollMs : Math.max(now + pollMs, idleAt);
        sql.update("UPDATE hzb_log_error_issue SET checked_ms=?,last_seen_ns=?,next_check_ms=? WHERE issue_id=?",
                end, seen, next, current.id());
    }

    static long nowNanos() {
        Instant now = Instant.now();
        return Math.addExact(Math.multiplyExact(now.getEpochSecond(), 1_000_000_000L), now.getNano());
    }
}
