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

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.type.TypeReference;

/** Workspace rules and last completed delivery survive process restarts independently of the online log warehouse. */
@Service
public class LogArchiveStore {
    private final JdbcTemplate sql;

    /** Ordered inclusion rules with the revision required for replacement. */
    public record Rules(long revision, List<LogArchiveRule> rules) { }

    /** Latest delivery attempt and most recent success for one rule, using Unix milliseconds. */
    public record Delivery(String state, String reason, Long attemptedAt, String objectKey, Long lastSuccessAt) { }

    /** Consistent operator view of the policy and its per-rule outcomes. */
    public record State(long revision, List<LogArchiveRule> rules, Map<String, Delivery> deliveries) { }

    public LogArchiveStore(JdbcTemplate sql) {
        this.sql = sql;
    }

    Rules rules(String workspace) {
        var rows = sql.query("SELECT revision,rules FROM hzb_log_archive WHERE workspace_id=?",
                (rs, i) -> new Rules(rs.getLong(1), Objects.requireNonNull(JsonUtil.fromJson(rs.getString(2),
                        new TypeReference<List<LogArchiveRule>>() { }))), workspace);
        return rows.isEmpty() ? new Rules(0, List.of()) : rows.getFirst();
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public State read(String workspace) {
        var policy = rules(workspace);
        var deliveries = new LinkedHashMap<String, Delivery>();
        sql.query("SELECT rule_name,outcome,reason,attempted_at,object_key,last_success_at FROM hzb_log_archive_delivery"
                + " WHERE workspace_id=? AND revision=?", rs -> {
                    deliveries.put(rs.getString(1), new Delivery(rs.getString(2), rs.getString(3), rs.getObject(4, Long.class),
                            rs.getString(5), rs.getObject(6, Long.class)));
                }, workspace, policy.revision);
        return new State(policy.revision, policy.rules, deliveries);
    }

    @Transactional
    public State replace(String workspace, Rules change) {
        if (change == null || change.revision < 0 || change.revision == Long.MAX_VALUE) {
            throw new IllegalArgumentException("Invalid archive revision");
        }
        LogArchiveRule.compile(change.rules);
        var json = Objects.requireNonNull(JsonUtil.toJson(change.rules));
        if (change.revision == 0) {
            try {
                sql.update("INSERT INTO hzb_log_archive (workspace_id,revision,rules) VALUES (?,1,?)", workspace, json);
            } catch (DuplicateKeyException ex) {
                throw conflict();
            }
        } else if (sql.update("UPDATE hzb_log_archive SET revision=revision+1,rules=? WHERE workspace_id=? AND revision=?",
                json, workspace, change.revision) != 1) {
            throw conflict();
        }
        sql.update("DELETE FROM hzb_log_archive_delivery WHERE workspace_id=?", workspace);
        if (!change.rules.isEmpty()) {
            sql.batchUpdate("INSERT INTO hzb_log_archive_delivery (workspace_id,rule_name,revision,outcome) VALUES (?,?,?,'unobserved')",
                    change.rules, change.rules.size(), (statement, rule) -> {
                        statement.setString(1, workspace);
                        statement.setString(2, rule.name());
                        statement.setLong(3, change.revision + 1);
                    });
        }
        return read(workspace);
    }

    void delivery(String workspace, long revision, String rule, String key, String outcome, String reason) {
        long now = Instant.now().toEpochMilli();
        sql.update("UPDATE hzb_log_archive_delivery SET outcome=?,reason=?,attempted_at=?,object_key=?,last_success_at=COALESCE(?,last_success_at)"
                + " WHERE workspace_id=? AND rule_name=? AND revision=?", outcome, reason, now, key,
                reason == null ? now : null, workspace, rule, revision);
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "archive_rules_changed");
    }
}
