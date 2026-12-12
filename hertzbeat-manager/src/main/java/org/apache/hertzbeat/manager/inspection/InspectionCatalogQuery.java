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
import java.net.URI;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Page-scoped read projection. Never loads historical snapshots or resolves credentials. */
@Service
public class InspectionCatalogQuery {
    private static final int MAX_CHECKS = 2000;
    private final JdbcTemplate sql;

    public InspectionCatalogQuery(JdbcTemplate sql) { this.sql = sql; }

    public Page page(int page, int size, String search) {
        if (page < 0 || page > 100000 || size < 1 || size > 50 || search == null || search.length() > 100) {
            throw new InspectionWorkflowStore.WorkflowException("INVALID_CATALOG_PAGE");
        }
        String pattern = "%" + search.strip().toLowerCase(java.util.Locale.ROOT)
                .replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
        String filter = " where w.draft_version>0 and lower(w.name) like ? escape '!'";
        long total = sql.queryForObject("select count(*) from hzb_inspection_workflow w" + filter, Long.class, pattern);
        // The correlated lookup uses (workflow_id, created_at). It is one SQL request for the page,
        // not one application request per row and not a window over the complete run history.
        List<Row> rows = sql.query("select w.id,w.name,w.draft_version,w.published_version,w.definition_json,"
                + "r.id run_id,r.status run_status,r.created_at run_created_at,r.finished_at run_finished_at,"
                + "s.enabled schedule_enabled,s.interval_ms,s.next_fire_at from (select w.* from hzb_inspection_workflow w"
                + filter + " order by w.updated_at desc,w.id limit ? offset ?) w "
                + "left join hzb_inspection_workflow_run r on r.id=(select r2.id from hzb_inspection_workflow_run r2 "
                + "where r2.workflow_id=w.id order by r2.created_at desc,r2.id desc limit 1) "
                + "left join hzb_inspection_schedule s on s.workflow_id=w.id order by w.updated_at desc,w.id",
                this::row, pattern, size, page * size);
        Map<String, String> outcomes = outcomes(rows.stream().filter(row -> row.run() != null).map(row -> row.run().id()).toList());
        List<Item> items = rows.stream().map(row -> new Item(row.id(), row.name(), row.draftVersion(), row.publishedVersion(),
                row.scope(), row.run() == null ? null : new RecentRun(row.run().id(), row.run().status(), row.run().createdAt(),
                row.run().finishedAt(), outcomes.getOrDefault(row.run().id(), "NOT_RECORDED")), row.schedule())).toList();
        return new Page(items, total, page, size);
    }

    private Map<String, String> outcomes(List<String> ids) {
        if (ids.isEmpty()) return Map.of();
        String placeholders = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        var args = new ArrayList<Object>(ids);
        args.add(MAX_CHECKS + 1);
        List<Check> checks = sql.query("select run_id,action_type,state,detail_json from hzb_inspection_action where run_id in ("
                + placeholders + ") and action_type in ('inspection','browserCheck','readCheck') order by run_id,node_run_id limit ?",
                (row, index) -> new Check(row.getString("run_id"), row.getString("action_type"), row.getString("state"), row.getString("detail_json")), args.toArray());
        // Never turn a truncated set of observed checks into an all-passed claim.
        if (checks.size() > MAX_CHECKS) return ids.stream().collect(java.util.stream.Collectors.toMap(id -> id, id -> "UNAVAILABLE"));
        Map<String, String> result = new HashMap<>();
        for (Check check : checks) {
            String outcome = InspectionReportProjection.outcome(check.action(), check.state(), InspectionReportProjection.object(check.detail()));
            result.merge(check.runId(), outcome, InspectionCatalogQuery::mergeOutcome);
        }
        return result;
    }

    private static String mergeOutcome(String left, String right) {
        if ("FAILED".equals(left) || "FAILED".equals(right)) return "FAILED";
        if ("INCOMPLETE".equals(left) || "INCOMPLETE".equals(right)) return "INCOMPLETE";
        return "PASSED";
    }

    private Row row(ResultSet row, int index) throws SQLException {
        RecentRun run = row.getString("run_id") == null ? null : new RecentRun(row.getString("run_id"), row.getString("run_status"),
                row.getLong("run_created_at"), (Long) row.getObject("run_finished_at"), "NOT_RECORDED");
        Schedule schedule = row.getObject("schedule_enabled") == null ? null : new Schedule(row.getBoolean("schedule_enabled"),
                row.getLong("interval_ms"), (Long) row.getObject("next_fire_at"));
        return new Row(row.getString("id"), row.getString("name"), row.getInt("draft_version"), row.getInt("published_version"),
                scope(row.getString("definition_json")), run, schedule);
    }

    static Scope scope(String json) {
        JsonObject definition = InspectionReportProjection.object(json);
        var origins = new LinkedHashSet<String>();
        int references = 0;
        for (var node : InspectionReportProjection.array(InspectionReportProjection.child(definition, "graph"), "nodes")) {
            if (!node.isJsonObject()) continue;
            JsonObject data = InspectionReportProjection.child(node.getAsJsonObject(), "data");
            String type = InspectionReportProjection.text(data, "type");
            if ("hb.call".equals(type) || "hb.foreach".equals(type)) references++;
            String raw = InspectionReportProjection.text(InspectionReportProjection.child(data, "parameters"), "url");
            try {
                URI url = URI.create(raw);
                if (url.getHost() != null && ("http".equals(url.getScheme()) || "https".equals(url.getScheme()))) {
                    origins.add(new URI(url.getScheme(), null, url.getHost(), url.getPort(), null, null, null).toString());
                }
            } catch (Exception ignored) { /* Invalid or dynamic targets have no static origin. */ }
        }
        return new Scope(List.copyOf(origins), references);
    }

    private record Check(String runId, String action, String state, String detail) { }

    private record Row(String id, String name, int draftVersion, int publishedVersion, Scope scope, RecentRun run, Schedule schedule) { }

    /** Bounded catalog page and matching count. */
    public record Page(List<Item> items, long total, int page, int size) { }

    /** Operator summary without raw workflow configuration. */
    public record Item(String id, String name, int draftVersion, int publishedVersion, Scope scope, RecentRun recentRun, Schedule schedule) { }

    /** Static public origins and directly referenced workflow count. */
    public record Scope(List<String> origins, int references) { }

    /** checkOutcome describes recorded checks only, independently from execution status. */
    public record RecentRun(String id, String status, long createdAt, Long finishedAt, String checkOutcome) { }

    /** Existing interval configuration; dispatch availability is separate. */
    public record Schedule(boolean enabled, long intervalMs, Long nextFireAt) { }
}
