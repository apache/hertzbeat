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

package org.apache.hertzbeat.observability.investigation.service;

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.TRACE_TABLE_NAME;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.db.GreptimeQueryGuard;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeInvestigationQueryRepository;
import org.apache.hertzbeat.warehouse.repository.GreptimeLogResourceContext;
import org.apache.hertzbeat.warehouse.repository.InvestigationQueryRepository.LogQuery;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.web.client.RestTemplate;

/** Checks session link admission against native SQL with read-only, request-local trace rows. */
@EnabledIfEnvironmentVariable(named = "HERTZBEAT_TEST_GREPTIME_HTTP", matches = ".+")
class LogActivityTraceDestinationNativeTest {
    private final LogQuery query = new LogQuery("default", "selected", 1000, 2000);
    private final GreptimeLogResourceContext.Keys keys = new GreptimeLogResourceContext.Keys(null, null, null, "session-a", true, null, null);

    @Test
    void treatsRedeliveryAsOneActivityAndRejectsConflictsCyclesAndMalformedSiblings() {
        var rows = new ArrayList<>(List.of(span(1, 1, 0, "one"), span(1, 2, 1, "two"), span(1, 2, 1, "other"),
                span(2, 1, 0, "root"), span(2, 2, 3, "cycle"), span(2, 3, 2, "cycle"),
                span(3, 1, 0, "root"), span(3, 2, 1, "x".repeat(513)), span(4, 1, 92, "observed")));
        rows.add(rows.getLast());
        var session = session(rows);
        assertEquals(List.of("%032x".formatted(4)), session.activities().stream().map(GreptimeLogResourceContext.Activity::traceId).toList());
        assertFalse(session.truncated());
    }

    @Test
    void fillsFiftyLinksInTieOrderAndCountsOnlyAnotherClickableActivityForTruncation() {
        var rows = new ArrayList<String>();
        for (int i = 1; i <= 55; i++) rows.add(span(1, i, 0, "excluded"));
        rows.add(span(1, 55, 0, "conflict"));
        for (int i = 50; i >= 1; i--) rows.add(span(2, i, 0, "visible"));
        var result = session(rows);
        assertEquals(50, result.activities().size());
        assertFalse(result.truncated());
        rows.add(span(2, 51, 0, "overflow"));
        var truncated = session(rows);
        assertTrue(truncated.truncated());
        assertEquals(result.activities(), truncated.activities());
        for (int i = 1; i <= 50; i++) {
            var item = result.activities().get(i - 1);
            assertEquals("%032x".formatted(2), item.traceId());
            assertEquals("%016x".formatted(i), item.spanId());
        }
    }

    @Test
    void ordersAllTiedCandidatesBeforeChoosingTheFirstFifty() {
        var rows = new ArrayList<String>();
        for (int i = 30; i >= 1; i--) {
            rows.add(span(2, i, 0, "second"));
            rows.add(span(1, i, 0, "first"));
        }
        var result = session(rows);
        assertTrue(result.truncated());
        assertEquals(50, result.activities().size());
        for (int i = 0; i < 50; i++) {
            var activity = result.activities().get(i);
            assertEquals("%032x".formatted(i / 30 + 1), activity.traceId());
            assertEquals("%016x".formatted(i % 30 + 1), activity.spanId());
        }
    }

    @Test
    void reconcilesNestedSessionDeclarationsAndStopsAtConflictingAncestors() {
        String nested = "{\"session\":{\"id\":\"session-a\"}}";
        var rows = List.of(span(1, 1, 0, "parent", nested, "{}"),
                span(1, 2, 1, "child", "{\"session.id\":\"other\"}", nested),
                span(1, 3, 1, "undeclared", "{}", "{}"),
                span(2, 1, 0, "resource", "{}", nested),
                span(2, 2, 1, "numeric", "{\"session.id\":123}", nested));
        var direct = session(rows);
        assertEquals(List.of("parent", "resource"), direct.activities().stream().map(GreptimeLogResourceContext.Activity::name).toList());
        assertNull(session(rows, inferred(1, 2)));
        assertEquals(direct, session(rows, inferred(1, 3)));
    }

    private static GreptimeLogResourceContext.Keys inferred(int trace, int span) {
        return new GreptimeLogResourceContext.Keys(null, null, null, null, false, "%032x".formatted(trace), "%016x".formatted(span));
    }

    @Test
    void rejectsInheritedSessionWhenChildDeclarationsConflict() {
        var rows = List.of(span(1, 1, 0, "parent"),
                span(1, 2, 1, "child", "{\"session.id\":\"other\"}", "{\"session.id\":\"session-a\"}"));
        assertNull(session(rows, inferred(1, 2)));
    }

    private static String span(int trace, int id, int parent, String name) {
        return span(trace, id, parent, name, "{\"session.id\":\"session-a\"}", "{}");
    }

    private static String span(int trace, int id, int parent, String name, String event, String resource) {
        return "('%032x','%016x','%016x','%s','%s','%s')".formatted(trace, id, parent, name, event, resource);
    }

    private GreptimeLogResourceContext.Session session(List<String> rows) {
        return session(rows, keys);
    }

    private GreptimeLogResourceContext.Session session(List<String> rows, GreptimeLogResourceContext.Keys selected) {
        var props = new GreptimeProperties(true, "", System.getenv("HERTZBEAT_TEST_GREPTIME_HTTP"), "public", null, null, null);
        try (var guard = new GreptimeQueryGuard(1, Duration.ofSeconds(15), Duration.ofSeconds(1))) {
            var nativeExecutor = new GreptimeSqlQueryExecutor(props, new RestTemplate(), guard);
            var executor = mock(GreptimeSqlQueryExecutor.class);
            String fixture = """
                    SELECT to_timestamp_nanos(1500000000) AS timestamp,to_timestamp_nanos(1501000000) AS timestamp_end,
                      1000000 AS duration_nano,NULLIF(parent,'0000000000000000') AS parent_span_id,trace_id,span_id,
                      'INTERNAL' AS span_kind,name AS span_name,'OK' AS span_status_code,'' AS span_status_message,'' AS trace_state,
                      'fixture' AS scope_name,'' AS scope_version,'web' AS service_name,parse_json('{}') AS scope_attributes,
                      parse_json(concat('{"hertzbeat.workspace_id":"default","telemetry.sdk.language":"webjs"',
                        CASE WHEN resource='{}' THEN '}' ELSE concat(',',substr(resource,2)) END)) AS resource_attributes,
                      parse_json('[]') AS span_events,parse_json('[]') AS span_links,parse_json(event) AS span_attributes
                      FROM (VALUES """ + " " + String.join(",", rows) + ") AS input(trace_id,span_id,parent,name,event,resource)";
            when(executor.executeStrict(anyString())).thenAnswer(call -> {
                String sql = call.getArgument(0);
                // VALUES supplies binary JSON. Native OTLP columns expose the same document via JSON2 root extraction.
                for (String column : List.of("span_attributes", "resource_attributes")) {
                    String root = "json_get(" + column + ",'$')";
                    sql = sql.replace("CAST(" + root + " AS BYTEA)", column).replace(root, "json_to_string(" + column + ")");
                }
                if (sql.contains(" AS detail_rank")) {
                    // Materialized native JSON columns arrive as documents. Binary VALUES need explicit HTTP serialization.
                    sql = "SELECT trace_id,span_id,parent_span_id,span_name,service_name,workspace_id,entity_id,entity_type,"
                            + "service_namespace,deployment_environment,start_time,start_time_unix_nano,end_time_unix_nano,duration_nano,"
                            + "span_status_code,span_status_message,span_kind,trace_state,scope_name,scope_version,detail_rank,"
                            + "json_to_string(resource_attributes) AS resource_attributes,json_to_string(span_attributes) AS span_attributes,"
                            + "json_to_string(span_events) AS span_events,json_to_string(span_links) AS span_links FROM (" + sql + ") detail";
                }
                return nativeExecutor.executeStrict("WITH fixture AS (" + fixture + ") " + sql.replace(TRACE_TABLE_NAME, "fixture"));
            });
            var beans = new StaticListableBeanFactory(Map.of("executor", executor, "admission", new InvestigationTraceAssembler()));
            var investigations = new GreptimeInvestigationQueryRepository(beans.getBeanProvider(GreptimeSqlQueryExecutor.class));
            return new GreptimeLogResourceContext(executor, investigations, beans.getBeanProvider(GreptimeLogResourceContext.TraceAdmission.class))
                    .browserSession(query, selected);
        }
    }
}
