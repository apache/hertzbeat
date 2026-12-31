/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

package org.apache.hertzbeat.warehouse.repository;

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.TRACE_TABLE_NAME;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import tools.jackson.databind.json.JsonMapper;

class GreptimeIntegrationOverridesTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String BASE = "checkout";
    private static final String ALIAS = "sqlite";
    private static final String HASH = "hertzbeat.normalization.integration.input_hash";
    private static final String OBSERVED = "hertzbeat.normalization.integration.observed_at";
    private Connection db;
    private GreptimeIntegrationOverrides inventory;
    private GreptimeTraceQueryRepository traces;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void open() throws SQLException {
        db = DriverManager.getConnection("jdbc:duckdb:");
        GreptimeTraceSqlTestSupport.installFunctions(db);
        try (var sql = db.createStatement()) {
            sql.execute("CREATE MACRO json_get_string(doc, path) AS json_extract_string(doc, '/' || substr(path,4,length(path)-5))");
            sql.execute("CREATE MACRO to_timestamp_millis(ms) AS ms");
            sql.execute("CREATE TABLE " + TRACE_TABLE_NAME + " (timestamp BIGINT,timestamp_end BIGINT,duration_nano BIGINT,"
                    + "parent_span_id VARCHAR,trace_id VARCHAR,span_id VARCHAR,span_kind VARCHAR,span_name VARCHAR,"
                    + "span_status_code VARCHAR,span_status_message VARCHAR,trace_state VARCHAR,scope_name VARCHAR,scope_version VARCHAR,"
                    + "service_name VARCHAR,span_attributes JSON,scope_attributes JSON,resource_attributes JSON,span_events JSON,span_links JSON)");
        }
        var executor = mock(GreptimeSqlQueryExecutor.class);
        when(executor.discoverTables()).thenReturn(List.of(Map.of("Tables", TRACE_TABLE_NAME)));
        when(executor.executeStrict(anyString())).thenAnswer(call -> rows(call.getArgument(0)));
        ObjectProvider<GreptimeSqlQueryExecutor> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(executor);
        inventory = new GreptimeIntegrationOverrides(executor);
        traces = new GreptimeTraceQueryRepository(provider, null, null);
    }

    @AfterEach
    void close() throws SQLException {
        db.close();
    }

    @Test
    void firstClassificationPrecedesTracePredicatesInBothDirections() throws SQLException {
        replayBothWays();
        assertEquals(List.of("off-first"), matches("retry-before", "commerce"));
        assertEquals(List.of(), matches("retry-after", "commerce"));
        assertEquals(List.of("on-first"), matches(BASE, "commerce"));
        assertEquals(List.of("other-namespace"), matches(ALIAS, "support"));
        assertEquals(1, traces.queryTraceRows(query("on-first", "commerce", null), 10).size());
    }

    @Test
    void inventoryCountsTheSameDecisionAsTraceReads() throws SQLException {
        replayBothWays();
        var page = inventory.read("team", 0, 20, "retry-", "prod", 0);
        assertEquals(List.of(new GreptimeIntegrationOverrides.Row(BASE, "retry-after", 1, 1),
                new GreptimeIntegrationOverrides.Row(BASE, "retry-before", 1, 0)), page.rows());
    }

    @Test
    void equalClockUsesRevisionThenStablePayloadForOneInput() throws SQLException {
        for (String trace : List.of("first", "reversed")) {
            if ("first".equals(trace)) {
                add(trace, "commerce", BASE, ALIAS, null, "a", "9");
            }
            add(trace, "commerce", BASE, BASE, ALIAS, "a", "9");
            if ("reversed".equals(trace)) {
                add(trace, "commerce", BASE, ALIAS, null, "a", "9");
            }
        }
        try (var update = db.createStatement()) {
            update.execute("UPDATE " + TRACE_TABLE_NAME + " SET span_attributes=json_merge_patch(span_attributes,"
                    + "CASE WHEN json_get_string(span_attributes,'$[\"service.name\"]')='sqlite' THEN "
                    + "'{\"hertzbeat.normalization.revision\":\"9\"}' ELSE '{\"hertzbeat.normalization.revision\":\"10\"}' END)");
        }
        assertEquals(List.of("first", "reversed"), matches(ALIAS, "commerce"));
        assertEquals(List.of(), matches(BASE, "commerce"));
        try (var update = db.createStatement()) {
            update.execute("UPDATE " + TRACE_TABLE_NAME + " SET span_attributes=json_merge_patch(span_attributes,"
                    + "'{\"hertzbeat.normalization.revision\":\"10\"}')");
        }
        assertEquals(1, traces.queryTraceRows(query("first", "commerce", null), 10).size());
        assertEquals(1, traces.queryTraceRows(query("reversed", "commerce", null), 10).size());
        assertEquals(2, Math.max(matches(ALIAS, "commerce").size(), matches(BASE, "commerce").size()));
    }

    @Test
    void genuinelyDifferentInputsWithOneSpanIdRemainAvailableForConflictValidation() throws SQLException {
        add("conflict", "commerce", BASE, ALIAS, null, "a", "9");
        add("conflict", "commerce", BASE, BASE, ALIAS, "b", "10");
        assertEquals(2, traces.queryTraceRows(query("conflict", "commerce", null), 10).size());
        add("historical", "commerce", BASE, ALIAS, null, null, null);
        add("historical", "commerce", BASE, "another", null, null, null);
        assertEquals(2, traces.queryTraceRows(query("historical", "commerce", null), 10).size());
        add("conflict", "commerce", BASE, ALIAS, null, null, null);
        assertEquals(3, traces.queryTraceRows(query("conflict", "commerce", null), 10).size());
    }

    @Test
    void inventoryIncludesAliasGroupedReceiverHistoryAndPagesEveryPair() throws SQLException {
        for (int i = 0; i < 22; i++) {
            String alias = "alias-%02d".formatted(i);
            add(alias, "commerce", alias, null, null, null, null);
        }
        var first = inventory.read("team", 0, 20, "alias-", "prod", 0);
        var second = inventory.read("team", 0, 20, "alias-", "prod", 1);
        assertEquals(20, first.rows().size());
        assertEquals("alias-19", first.rows().getLast().overrideService());
        assertEquals(true, first.more());
        assertEquals(List.of(new GreptimeIntegrationOverrides.Row(BASE, "alias-20", 1, 0),
                new GreptimeIntegrationOverrides.Row(BASE, "alias-21", 1, 0)), second.rows());
        assertEquals(false, second.more());
    }

    @Test
    void nativeServiceFilterMatchesTheCaseInsensitiveDashboardPredicate() throws SQLException {
        add("case", "commerce", BASE, ALIAS, null, "a", "9");
        assertEquals(List.of("case"), matches("SQLITE", "commerce"));
    }

    @Test
    void escapedSqlAndNestedValuesKeepTheHistoricalDecision() throws SQLException {
        var business = Map.of("db.statement", "SELECT 'C:\\data', '{\"service.name\":[1,2]}'",
                "audit.details", Map.of("service.name", ALIAS, "hertzbeat.normalization.revision", "11",
                        "items", List.of(1, "1", true)));
        addHistoricalReplay("same", business, business);
        assertEquals(1, traces.queryTraceRows(query("same", "commerce", null), 10).size());
        assertEquals(List.of("same"), matches(ALIAS, "commerce"));
        assertEquals(List.of(), matches(BASE, "commerce"));
        assertEquals(List.of(new GreptimeIntegrationOverrides.Row(BASE, ALIAS, 1, 0)),
                inventory.read("team", 0, 20, ALIAS, "prod", 0).rows());
    }

    @Test
    void historicalBusinessValuesRetainTheirTypesAndContent() throws SQLException {
        Map<String, List<?>> changes = Map.of("nested-key", List.of(Map.of("service.name", "a"), Map.of("service.name", "b")),
                "escaped-text", List.of("string with \"service.name\"", "other"), "scalar-type", List.of(1, "1"),
                "array-order", List.of(List.of(1, "1"), List.of("1", 1)));
        for (var change : changes.entrySet()) {
            String trace = change.getKey();
            addHistoricalReplay(trace, Map.of("business", change.getValue().getFirst()), Map.of("business", change.getValue().getLast()));
            assertEquals(2, traces.queryTraceRows(query(trace, "commerce", null), 10).size(), trace);
        }
        String revision = "hertzbeat.normalization.revision";
        addHistoricalReplay("typed-revision", Map.of(revision, 11), Map.of(revision, "11"));
        assertEquals(2, traces.queryTraceRows(query("typed-revision", "commerce", null), 10).size());
    }

    private void addHistoricalReplay(String trace, Map<String, ?> before, Map<String, ?> after) throws SQLException {
        add(trace, "commerce", BASE, ALIAS, null, null, null);
        add(trace, "commerce", BASE, BASE, ALIAS, "a", "10");
        try (var update = db.prepareStatement("UPDATE " + TRACE_TABLE_NAME
                + " SET span_attributes=json_merge_patch(span_attributes,CAST(? AS JSON)) WHERE trace_id=?"
                + " AND (json_get_string(span_attributes,'$[\"" + HASH + "\"]') IS NULL)=?")) {
            update.setString(2, trace);
            for (boolean historical : List.of(true, false)) {
                update.setString(1, JSON.writeValueAsString(historical ? before : after));
                update.setBoolean(3, historical);
                update.executeUpdate();
            }
        }
    }

    private void replayBothWays() throws SQLException {
        // Arrival order in a query result is independent of the two intake decisions.
        add("off-first", "commerce", BASE, BASE, "retry-before", "a", "10");
        add("off-first", "commerce", BASE, "retry-before", null, "a", "9");
        add("on-first", "commerce", BASE, "retry-after", null, "b", "10");
        add("on-first", "commerce", BASE, BASE, "retry-after", "b", "9");
        add("other-namespace", "support", BASE, ALIAS, null, "c", "9");
    }

    @Test
    void historicalUnmarkedDecisionWinsOnlyForMatchingNativePayload() throws SQLException {
        add("history", "commerce", BASE, ALIAS, null, null, null);
        add("history", "commerce", BASE, BASE, ALIAS, "a", "10");
        assertEquals(List.of("history"), matches(ALIAS, "commerce"));
        assertEquals(List.of(), matches(BASE, "commerce"));
        assertEquals(1, traces.queryTraceRows(query("history", "commerce", null), 10).size());
        try (var sql = db.createStatement()) {
            sql.execute("UPDATE " + TRACE_TABLE_NAME + " SET span_attributes = json_merge_patch(span_attributes,"
                    + "'{\"db.system\":\"a different recorded value\"}') WHERE json_get_string(span_attributes,"
                    + "'$[\"" + HASH + "\"]') IS NOT NULL");
        }
        assertEquals(2, traces.queryTraceRows(query("history", "commerce", null), 10).size());
    }

    private List<String> matches(String alias, String namespace) {
        return traces.queryRecentTraceRows(query(null, namespace, alias), 20).stream()
                .map(row -> (String) row.get("trace_id")).toList();
    }

    private static TraceQueryRepository.TraceRowQuery query(String trace, String namespace, String alias) {
        return new TraceQueryRepository.TraceRowQuery(trace, null, 0L, 20L, BASE, namespace, "prod", null, null, null,
                "team", Map.of(), alias == null ? Map.of() : Map.of("service.name", Set.of(alias)), false);
    }

    private void add(String trace, String namespace, String resourceService, String spanService, String original,
                     String hash, String observed) throws SQLException {
        var attributes = new java.util.TreeMap<>(Map.of("_dd.base_service", BASE, "_dd.svc_src", "sqlite", "db.system", "sqlite"));
        if (spanService != null) {
            attributes.put("service.name", spanService);
        }
        if (original != null) {
            attributes.put("hertzbeat.normalization.integration.original", original);
        }
        if (hash != null) {
            attributes.put(HASH, hash.repeat(64));
            attributes.put(OBSERVED, observed);
        }
        try (var insert = db.prepareStatement("INSERT INTO " + TRACE_TABLE_NAME
                + "(timestamp,timestamp_end,trace_id,span_id,span_name,scope_name,service_name,span_attributes,resource_attributes)"
                + " VALUES (5,6,?,'92c1058dece8f942','sqlite.query','Datadog',?,?,?)")) {
            insert.setString(1, trace);
            insert.setString(2, resourceService);
            insert.setString(3, JSON.writeValueAsString(attributes));
            insert.setString(4, JSON.writeValueAsString(Map.of("hertzbeat.workspace_id", "team", "service.namespace", namespace,
                    "deployment.environment.name", "prod", "service.name", resourceService)));
            insert.executeUpdate();
        }
    }

    private List<Map<String, Object>> rows(String query) throws SQLException {
        try (var sql = db.createStatement(); var result = sql.executeQuery(GreptimeTraceSqlTestSupport.duckDbTypes(query))) {
            var rows = new ArrayList<Map<String, Object>>();
            var meta = result.getMetaData();
            while (result.next()) {
                var row = new LinkedHashMap<String, Object>();
                for (int i = 1; i <= meta.getColumnCount(); i++) {
                    row.put(meta.getColumnLabel(i), result.getObject(i));
                }
                rows.add(row);
            }
            return rows;
        }
    }
}
