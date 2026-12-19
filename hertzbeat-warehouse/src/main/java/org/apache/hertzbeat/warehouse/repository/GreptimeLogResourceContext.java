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

package org.apache.hertzbeat.warehouse.repository;

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.TRACE_TABLE_NAME;
import static org.apache.hertzbeat.warehouse.repository.GreptimeInvestigationQueryRepository.scalarResourceIdentity;
import static org.apache.hertzbeat.warehouse.repository.GreptimeInvestigationQueryRepository.window;
import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.literal;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.InvestigationQueryRepository.LogQuery;
import org.apache.hertzbeat.warehouse.repository.InvestigationQueryRepository.TraceSpanRow;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeNativeTraces;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

/** Identity evidence from the selected log and accepted browser spans in the same source. */
@Repository
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
public class GreptimeLogResourceContext {
    private static final Pattern TRACE_ID = Pattern.compile("(?!0{32})[0-9a-f]{32}");
    private static final Pattern SPAN_ID = Pattern.compile("(?!0{16})[0-9a-f]{16}");
    private static final int SESSION_LIMIT = 50;
    // At most 200 candidates receive destination checks. Each page also reads one lookahead row.
    private static final int MAX_CANDIDATE_PAGES = 4;
    private static final int TRACE_BATCH = 4;
    private static final String BROWSER = "(" + GreptimeNativeTraces.resource(null, "telemetry.sdk.language") + "='webjs' OR scope_name IN "
            + "('@opentelemetry/instrumentation-fetch','@opentelemetry/instrumentation-xml-http-request',"
            + "'@opentelemetry/instrumentation-document-load','@opentelemetry/instrumentation-user-interaction'))";
    private static final String SESSION_IDS = "array_distinct(array_compact(["
            + sessionDeclarations("span_attributes") + "," + sessionDeclarations("resource_attributes") + "]))";
    private final GreptimeSqlQueryExecutor executor;
    private final GreptimeInvestigationQueryRepository investigations;
    private final ObjectProvider<TraceAdmission> traceAdmission;

    /** Supplied by the destination that assembles the waterfall from decoded warehouse rows. */
    @FunctionalInterface
    public interface TraceAdmission {
        boolean accepts(String traceId, List<TraceSpanRow> rows);
    }

    /** Reported identities on the exact selected row. */
    public record Keys(String hostId, String hostName, String containerId, String sessionId, boolean sessionDeclared,
                       String traceId, String spanId) { }

    /** One accepted span in the bounded browser session. */
    public record Activity(String traceId, String spanId, String name, String service, String timeUnixNano) { }

    /** Observed activities for the exact session ID. */
    public record Session(String id, List<Activity> activities, boolean truncated) { }

    public Optional<Keys> selected(LogQuery query) {
        // The inspector's text preview can omit or truncate these keys. Resolve only complete native strings.
        var rows = executor.executeStrict(GreptimeInvestigationQueryRepository.selectedLogSql(query));
        if (rows.size() > 1) throw new IllegalStateException("Ambiguous selected log");
        return rows.stream().findFirst().map(row -> {
            if (!query.workspaceId().equals(row.get("hertzbeat_workspace_id")) || !query.logRecordUid().equals(row.get("log_record_uid"))) {
                throw new IllegalStateException("Selected log identity does not match its scope");
            }
            var event = GreptimeInvestigationQueryRepository.structuredMap(row.get("log_attributes"));
            var resource = GreptimeInvestigationQueryRepository.structuredMap(row.get("resource_attributes"));
            var session = declaredKey(event, "session", "id").merge(declaredKey(resource, "session", "id"));
            return new Keys(declaredKey(resource, "host", "id").value(), declaredKey(resource, "host", "name").value(),
                    declaredKey(resource, "container", "id").value(), session.value(), session.declared(),
                    (String) row.get("trace_id"), (String) row.get("span_id"));
        });
    }

    public Session browserSession(LogQuery query, Keys keys) {
        String id = keys.sessionId();
        if (id == null && !keys.sessionDeclared() && valid(TRACE_ID, keys.traceId()) && valid(SPAN_ID, keys.spanId())) {
            id = ancestorSession(query, keys.traceId(), keys.spanId());
        }
        if (id == null) return null;
        var visible = new ArrayList<Activity>(SESSION_LIMIT + 1);
        Set<String> rejected = new HashSet<>();
        Activity cursor = null;
        for (int read = 0; read < MAX_CANDIDATE_PAGES; read++) {
            var candidates = activityPage(query, id, cursor, rejected);
            var page = candidates.subList(0, Math.min(SESSION_LIMIT, candidates.size()));
            var available = destinations(query, page, rejected);
            page.stream().filter(item -> available.getOrDefault(item.traceId(), Set.of()).contains(item.spanId()))
                    .limit(SESSION_LIMIT + 1L - visible.size()).forEach(visible::add);
            if (visible.size() > SESSION_LIMIT) return new Session(id, List.copyOf(visible.subList(0, SESSION_LIMIT)), true);
            if (candidates.size() == page.size()) return visible.isEmpty() ? null : new Session(id, List.copyOf(visible), false);
            cursor = page.getLast();
        }
        throw new IllegalStateException("Browser activity destination scan limit exceeded");
    }

    private Map<String, Set<String>> destinations(LogQuery query, List<Activity> page, Set<String> rejected) {
        var requested = new LinkedHashMap<String, Set<String>>();
        page.forEach(item -> requested.computeIfAbsent(item.traceId(), ignored -> new HashSet<>()).add(item.spanId()));
        var traces = new ArrayList<>(requested.keySet());
        var available = new HashMap<String, Set<String>>();
        for (int i = 0; i < traces.size(); i += TRACE_BATCH) {
            var batch = new LinkedHashMap<String, Set<String>>();
            traces.subList(i, Math.min(i + TRACE_BATCH, traces.size())).forEach(trace -> batch.put(trace, requested.get(trace)));
            available.putAll(investigations.traceDestinations(query, batch, traceAdmission.getObject()));
        }
        traces.stream().filter(trace -> !available.containsKey(trace)).forEach(rejected::add);
        return available;
    }

    private List<Activity> activityPage(LogQuery query, String id, Activity cursor, Set<String> rejected) {
        String scope = traceScope(query);
        if (!rejected.isEmpty()) {
            scope += " AND trace_id NOT IN (" + rejected.stream().map(GreptimePeerCalls::literal).collect(Collectors.joining(",")) + ")";
        }
        String sessionMatches = SESSION_IDS + "=[" + literal(id) + "]";
        // Only immutable trace IDs from the prefilter go into retry resolution. Recheck the session on accepted rows.
        String candidates = "SELECT trace_id FROM " + TRACE_TABLE_NAME + " WHERE " + scope + " AND " + sessionMatches;
        String rows = GreptimeNativeTraces.acceptedRows(scope + " AND trace_id IN (" + candidates + ")");
        String sql = "SELECT * FROM (SELECT trace_id,span_id,span_name,service_name,CAST(timestamp AS BIGINT) AS nanos FROM (SELECT *,"
                + "COUNT(*) OVER (PARTITION BY trace_id,span_id) AS copies FROM (" + rows + ") accepted) spans WHERE copies=1"
                + " AND regexp_like(trace_id,'^[0-9a-f]{32}$') AND trace_id<>'00000000000000000000000000000000'"
                + " AND regexp_like(span_id,'^[0-9a-f]{16}$') AND span_id<>'0000000000000000'"
                + " AND " + BROWSER + " AND " + sessionMatches + ") candidates";
        if (cursor != null) {
            sql += " WHERE (nanos,trace_id,span_id) > (" + Long.parseLong(cursor.timeUnixNano()) + ","
                    + literal(cursor.traceId()) + "," + literal(cursor.spanId()) + ")";
        }
        // Greptime can push a LIMIT below the sort and discard ties before the cursor is chosen.
        String ranked = "SELECT *,ROW_NUMBER() OVER (ORDER BY nanos,trace_id,span_id) AS activity_rank FROM (" + sql + ") page";
        String bounded = "SELECT * FROM (" + ranked + ") ranked WHERE activity_rank<=" + (SESSION_LIMIT + 1) + " ORDER BY activity_rank";
        return executor.executeStrict(bounded).stream().map(row -> {
            String trace = (String) row.get("trace_id");
            String span = (String) row.get("span_id");
            if (!valid(TRACE_ID, trace) || !valid(SPAN_ID, span) || row.get("nanos") == null) {
                throw new IllegalStateException("Incomplete browser span identity");
            }
            return new Activity(trace, span, (String) row.get("span_name"), (String) row.get("service_name"), row.get("nanos").toString());
        }).toList();
    }

    private String ancestorSession(LogQuery query, String traceId, String spanId) {
        String scope = traceScope(query) + " AND trace_id=" + literal(traceId);
        String sql = "SELECT span_id,parent_span_id,CASE WHEN " + BROWSER + " THEN " + SESSION_IDS + " END AS session_ids FROM ("
                + GreptimeNativeTraces.acceptedRows(scope) + ") accepted LIMIT " + (InvestigationQueryRepository.MAX_TRACE_SPANS + 1);
        List<Map<String, Object>> rows = executor.executeStrict(sql);
        if (rows.size() > InvestigationQueryRepository.MAX_TRACE_SPANS) throw new IllegalStateException("Trace ancestry exceeds the read limit");
        return ancestorSession(rows, spanId);
    }

    static String ancestorSession(List<Map<String, Object>> rows, String spanId) {
        var spans = new HashMap<String, Map<String, Object>>();
        var ambiguous = new HashSet<String>();
        for (var row : rows) {
            String id = (String) row.get("span_id");
            if (spans.putIfAbsent(id, row) != null) ambiguous.add(id);
        }
        var seen = new HashSet<String>();
        String id = spanId;
        String found = null;
        while (valid(SPAN_ID, id) && spans.containsKey(id)) {
            if (!seen.add(id) || ambiguous.contains(id)) return null;
            var row = spans.get(id);
            if (row.get("session_ids") instanceof List<?> declarations && !declarations.isEmpty()) {
                String session = scalarResourceIdentity(declarations.getFirst());
                if (declarations.size() != 1 || session == null || found != null && !found.equals(session)) return null;
                found = session;
            }
            id = (String) row.get("parent_span_id");
        }
        return found;
    }

    private static String traceScope(LogQuery query) {
        return GreptimeNativeTraces.resource(null, "hertzbeat.workspace_id") + "=" + literal(query.workspaceId())
                + window("timestamp", query.start(), query.end());
    }

    private static boolean valid(Pattern format, String value) {
        return value != null && format.matcher(value).matches();
    }

    private static DeclaredKey declaredKey(Map<?, ?> map, String group, String name) {
        String dotted = group + "." + name;
        var flat = new DeclaredKey(map.containsKey(dotted), scalarResourceIdentity(map.get(dotted)));
        if (!(map.get(group) instanceof Map<?, ?> nested)) return flat;
        return flat.merge(new DeclaredKey(nested.containsKey(name), scalarResourceIdentity(nested.get(name))));
    }

    private record DeclaredKey(boolean declared, String value) {
        DeclaredKey merge(DeclaredKey other) {
            if (!declared) return other;
            if (!other.declared || Objects.equals(value, other.value)) return this;
            return new DeclaredKey(true, null);
        }
    }

    private static String sessionDeclarations(String column) {
        return sessionDeclaration(column, "$[\"session.id\"]") + "," + sessionDeclaration(column, "$[\"session\"][\"id\"]");
    }

    private static String sessionDeclaration(String column, String path) {
        String document = "CAST(json_get(" + column + ",'$') AS BYTEA)";
        // A missing declaration contributes NULL. A present non-string contributes an invalid (empty) ID.
        return "CASE WHEN json_path_exists(" + document + ",'" + path + " ? (@ >= \" \")') THEN json_get_string("
                + column + ",'" + path + "') WHEN json_path_exists(" + document + ",'" + path + "') THEN '' END";
    }
}
