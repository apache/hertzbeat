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

package org.apache.hertzbeat.manager.service.metrics;

import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.observability.metrics.governance.MetricGovernance;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

/** Independent setting histories for each workspace, capability and metric identity. */
@Service
@RequiredArgsConstructor
public class MetricGovernanceStore implements MetricGovernance {
    private final JdbcTemplate sql;
    private final TransactionTemplate transaction;

    /** Persisted setting at a compare-and-set revision. */
    public record Entry(String metric, String key, long revision, String current, String previous) { }

    /** One member of an atomic edit. */
    public record Change(Entry entry, String proposed) { }

    private static final String SELECT = "SELECT metric_name,metric_key,revision,setting,previous_setting FROM hzb_metric_governance";
    private static final RowMapper<Entry> ENTRY = (rs, index) ->
            new Entry(rs.getString(1), rs.getString(2), rs.getLong(3), rs.getString(4), rs.getString(5));

    List<Entry> findPrefix(String workspace, String kind, String prefix, int limit) {
        return sql.query(SELECT + " WHERE workspace_id=? AND policy_kind=? AND metric_name LIKE ? ESCAPE '!'"
                        + " ORDER BY metric_name,metric_key LIMIT ?", ENTRY, workspace, kind, prefix.replace("_", "!_") + "%", limit);
    }

    @Override
    public Map<String, String> settings(String workspace, String kind, Set<String> keys) {
        return entries(workspace, kind, keys).values().stream().collect(Collectors.toMap(Entry::key, Entry::current));
    }

    Map<String, Entry> entries(String workspace, String kind, Set<String> keys) {
        if (keys.isEmpty()) {
            return Map.of();
        }
        var args = new MapSqlParameterSource("workspace", workspace).addValue("kind", kind).addValue("keys", keys);
        return new NamedParameterJdbcTemplate(sql).query(SELECT
                        + " WHERE workspace_id=:workspace AND policy_kind=:kind AND metric_key IN (:keys)", args, ENTRY)
                .stream().collect(Collectors.toMap(Entry::key, entry -> entry));
    }

    void save(String workspace, String kind, Collection<Change> changes) {
        try {
            transaction.executeWithoutResult(tx -> changes.stream().sorted(Comparator.comparing(change -> change.entry().key()))
                    .forEach(change -> update(workspace, kind, change)));
        } catch (DuplicateKeyException conflict) {
            throw stale();
        }
    }

    private void update(String workspace, String kind, Change change) {
        Entry old = change.entry();
        if (old.revision() == 0) {
            sql.update("INSERT INTO hzb_metric_governance (workspace_id,policy_kind,metric_key,metric_name,revision,setting,previous_setting)"
                    + " VALUES (?,?,?,?,1,?,?)", workspace, kind, old.key(), old.metric(), change.proposed(), INHERIT);
            return;
        }
        // An already-matching member still participates in the compare-and-set, preserving its undo target.
        String previous = old.current().equals(change.proposed()) ? old.previous() : old.current();
        if (sql.update("UPDATE hzb_metric_governance SET revision=revision+1,metric_name=?,setting=?,previous_setting=?"
                        + " WHERE workspace_id=? AND policy_kind=? AND metric_key=? AND revision=?",
                old.metric(), change.proposed(), previous, workspace, kind, old.key(), old.revision()) != 1) {
            throw stale();
        }
    }

    static ResponseStatusException stale() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "metric_governance_preview_stale");
    }
}
