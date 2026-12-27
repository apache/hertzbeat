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

package org.apache.hertzbeat.observability.logs.metrics;

import tools.jackson.core.type.TypeReference;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** A single revision protects configuration writes and receipt admission within a workspace. */
@Service
public class LogMetricPolicy {
    /** All definitions visible in a single workspace revision. */
    public record State(long revision, List<LogMetricRule> rules) { }

    /** Change one rule at the revision shown in the editor. */
    public record Change(long revision, LogMetricRule rule, String editing) { }

    private final JdbcTemplate sql;

    LogMetricPolicy(JdbcTemplate sql) {
        this.sql = sql;
    }

    State read(String workspace, boolean lock) {
        var rows = sql.query("SELECT revision,rules FROM hzb_log_metric_policy WHERE workspace_id=?" + (lock ? " FOR UPDATE" : ""),
                (rs, index) -> new State(rs.getLong(1), Objects.requireNonNull(JsonUtil.fromJson(rs.getString(2),
                        new TypeReference<List<LogMetricRule>>() { }))), workspace);
        return rows.isEmpty() ? new State(0, List.of()) : rows.getFirst();
    }

    @Transactional
    public State save(String workspace, Change change) {
        if (change == null || change.rule == null) {
            throw new IllegalArgumentException("Missing log metric rule");
        }
        change.rule.compile();
        State stored = read(workspace, true);
        if (change.revision != stored.revision) {
            throw conflict();
        }
        var rules = new ArrayList<>(stored.rules);
        var previous = rules.stream().filter(rule -> rule.name().equals(change.rule.name())).findFirst();
        if (change.editing != null && !change.editing.equals(change.rule.name())) {
            throw new IllegalArgumentException("Existing metric names cannot change");
        }
        if (previous.isPresent() != (change.editing != null)) {
            throw conflict();
        }
        if (previous.isPresent()) {
            if (!Objects.equals(previous.get().measure(), change.rule.measure())) {
                throw new IllegalArgumentException("Create a different name to change metric type or measure");
            }
            rules.set(rules.indexOf(previous.get()), change.rule);
        } else {
            if (rules.size() >= 32) {
                throw new IllegalArgumentException("A workspace supports at most 32 log metrics");
            }
            rules.add(change.rule);
        }
        var names = new java.util.HashSet<String>();
        if (!rules.stream().flatMap(rule -> rule.outputNames().stream()).allMatch(names::add)) {
            throw new IllegalArgumentException("A metric output with this name already exists");
        }
        String json = Objects.requireNonNull(JsonUtil.toJson(rules));
        if (stored.revision == 0) {
            try {
                sql.update("INSERT INTO hzb_log_metric_policy(workspace_id,revision,rules) VALUES (?,1,?)", workspace, json);
            } catch (DuplicateKeyException concurrentCreate) {
                throw conflict();
            }
        } else {
            sql.update("UPDATE hzb_log_metric_policy SET rules=?, revision=revision+1 WHERE workspace_id=?", json, workspace);
        }
        return new State(stored.revision + 1, List.copyOf(rules));
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "Log metric definitions changed");
    }
}
