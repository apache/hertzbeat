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

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Retains public issue IDs independently of the selected window and telemetry retention. */
@Repository
@RequiredArgsConstructor
class LogIssueCatalog {
    private final JdbcTemplate sql;

    record Observation(long first, long last) { }


    record Identity(UUID id, Long firstSeen) { }

    Map<String, Identity> resolve(String workspace, String source, Map<String, Observation> observations) {
        var keys = observations.keySet();
        if (keys.isEmpty()) return Map.of();
        Object[] args = java.util.stream.Stream.concat(java.util.stream.Stream.of(workspace, source), keys.stream()).toArray();
        var result = new HashMap<String, Identity>();
        var unobserved = new java.util.ArrayList<String>();
        sql.query("SELECT fingerprint, issue_id, checked_ms, first_seen_ns FROM hzb_log_error_issue WHERE workspace_id=? AND source_kind=? AND fingerprint IN ("
                + String.join(",", java.util.Collections.nCopies(keys.size(), "?")) + ")",
                (org.springframework.jdbc.core.RowCallbackHandler) row -> {
                    String key = row.getString(1);
                    result.put(key, new Identity(UUID.fromString(row.getString(2)), row.getObject(4, Long.class)));
                    if (row.getObject(3) == null) unobserved.add(key);
                }, args);
        for (String key : keys) {
            if (!result.containsKey(key)) {
                result.put(key, register(workspace, source, key, observations.get(key).first()));
                unobserved.add(key);
            }
            var identity = result.get(key);
            long first = observations.get(key).first();
            if (identity.firstSeen() != null && first < identity.firstSeen()) {
                sql.update("UPDATE hzb_log_error_issue SET first_seen_ns=? WHERE issue_id=? AND first_seen_ns>?",
                        first, identity.id().toString(), first);
                result.put(key, new Identity(identity.id(), first));
            }
        }
        // V233 rows acquire a scan cursor on their first observation after upgrade.
        for (String key : unobserved) {
            long seen = observations.get(key).last();
            long now = System.currentTimeMillis();
            long cursor = Math.min(now, seen / 1_000_000L);
            sql.update("UPDATE hzb_log_error_issue SET last_seen_ns=?, checked_ms=?, next_check_ms=? WHERE issue_id=? AND checked_ms IS NULL",
                    seen, cursor, now, result.get(key).id().toString());
        }
        return result;
    }

    // Each registration commits independently. A simultaneous first observation converges on the winner's ID.
    private Identity register(String workspace, String source, String fingerprint, long first) {
        UUID id = UUID.randomUUID();
        try {
            sql.update("INSERT INTO hzb_log_error_issue (workspace_id,source_kind,fingerprint,issue_id,first_seen_ns) VALUES (?,?,?,?,?)",
                    workspace, source, fingerprint, id.toString(), first);
            return new Identity(id, first);
        } catch (DuplicateKeyException existing) {
            return sql.queryForObject("SELECT issue_id,first_seen_ns FROM hzb_log_error_issue WHERE workspace_id=? AND source_kind=? AND fingerprint=?",
                    (r, n) -> new Identity(UUID.fromString(r.getString(1)), r.getObject(2, Long.class)), workspace, source, fingerprint);
        }
    }

    String fingerprint(String workspace, String source, UUID id) {
        var rows = sql.queryForList("SELECT fingerprint FROM hzb_log_error_issue WHERE workspace_id=? AND source_kind=? AND issue_id=?",
                String.class, workspace, source, id.toString());
        return rows.isEmpty() ? null : rows.getFirst();
    }
}
