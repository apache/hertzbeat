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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceInsights.Finding;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceInsights.Kind;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceInsights.Population;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceInsights.Result;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Execute the warehouse query against in-memory rows. Native timestamps are represented as epoch nanoseconds. */
class GreptimeServiceInsightsTest {
    private static final Scope SCOPE = new Scope("tenant-a", 1000, 2000, null, null, "orders", null);
    private Connection db;
    private final GreptimeSqlQueryExecutor executor = mock();
    private final List<String> queries = new ArrayList<>();

    @BeforeEach
    void createTables() throws SQLException {
        db = DriverManager.getConnection("jdbc:duckdb:");
        GreptimeTraceSqlTestSupport.installFunctions(db);
        execute("""
                CREATE MACRO to_timestamp_millis(x) AS (CAST(x AS BIGINT)*1000000);
                CREATE MACRO json_get_string(v,p) AS json_extract_string(v,replace(replace(p,'$["','$."'),'"]','"'));
                CREATE TABLE hertzbeat_otlp_traces(timestamp BIGINT,timestamp_end BIGINT,duration_nano BIGINT,parent_span_id VARCHAR,
                    trace_id VARCHAR,span_id VARCHAR,span_kind VARCHAR,span_name VARCHAR,span_status_code VARCHAR,span_status_message VARCHAR,
                    trace_state VARCHAR,scope_name VARCHAR,scope_version VARCHAR,service_name VARCHAR,scope_attributes VARCHAR,
                    resource_attributes VARCHAR,span_events VARCHAR,span_links VARCHAR,span_attributes VARCHAR);
                CREATE TABLE hertzbeat_otlp_logs(timestamp BIGINT,service_name VARCHAR,resource_attributes VARCHAR,log_attributes VARCHAR,event_name VARCHAR)
                """);
        when(executor.executeStrict(anyString())).thenAnswer(call -> query(call.getArgument(0)));
    }

    @AfterEach
    void closeDatabase() throws SQLException {
        db.close();
    }

    @Test
    void countsOnlyDeduplicatedServerRequestsOfTheExactIdentityIncludingBothBoundaryInstants() throws SQLException {
        requests("ok", 16, null, 10, 0);
        execute("""
                UPDATE hertzbeat_otlp_traces SET timestamp=2000000000 WHERE span_id='ok-1';
                UPDATE hertzbeat_otlp_traces SET timestamp=2000000001 WHERE span_id='ok-2';
                UPDATE hertzbeat_otlp_traces SET timestamp=999999999 WHERE span_id='ok-3';
                UPDATE hertzbeat_otlp_traces SET service_name='other' WHERE span_id='ok-4';
                UPDATE hertzbeat_otlp_traces SET span_kind='CLIENT' WHERE span_id='ok-5';
                UPDATE hertzbeat_otlp_traces SET resource_attributes='{"hertzbeat.workspace_id":"tenant-b"}' WHERE span_id='ok-6';
                UPDATE hertzbeat_otlp_traces SET resource_attributes='{"hertzbeat.workspace_id":"tenant-a","service.namespace":"other"}'
                    WHERE span_id='ok-7';
                UPDATE hertzbeat_otlp_traces SET resource_attributes='{"hertzbeat.workspace_id":"tenant-a","deployment.environment.name":"other"}'
                    WHERE span_id='ok-8';
                UPDATE hertzbeat_otlp_traces SET span_kind='SPAN_KIND_SERVER' WHERE span_id='ok-9';
                UPDATE hertzbeat_otlp_traces SET span_id='' WHERE span_id='ok-10';
                INSERT INTO hertzbeat_otlp_traces SELECT * FROM hertzbeat_otlp_traces WHERE span_id='ok-0'
                """);
        assertEquals(new Result(1000, 2000, 8, 0, 0, List.of()), insights());
        assertEquals(1, queries.size());
        assertEquals(1, new GreptimeServiceContext(executor).insights(new Scope("tenant-a", 1000, 2000, null, "other", "orders", null)).requests());
    }

    @Test
    void pairsEachKindWithItsOwnRealSpanAndLatestEligibleExplicitDeployment() throws SQLException {
        requests("new", 24, "2.0", 100, 12);
        requests("rest", 24, null, 10, 0);
        execute("""
                UPDATE hertzbeat_otlp_traces SET timestamp=2000000000 WHERE span_id IN ('new-10','new-11');
                UPDATE hertzbeat_otlp_traces SET duration_nano=900000000 WHERE span_id='new-23';
                INSERT INTO hertzbeat_otlp_traces SELECT * FROM hertzbeat_otlp_traces WHERE span_id='new-0'
                """);
        deployment("2.0", 1_000_000_000L, "first");
        deployment("2.0", 2_000_000_000L, "last-b");
        deployment("2.0", 2_000_000_000L, "last-a");
        deployment("2.0", 2_000_000_001L, "outside");
        for (int i = 0; i < 8; i++) {
            deployment("other-" + i, 1_999_999_999L, "other");
        }
        execute("""
                INSERT INTO hertzbeat_otlp_logs SELECT timestamp,service_name,resource_attributes,'{"log.record.uid":"a-false"}',
                    'dev.cdevents.service.published.0.3.0' FROM hertzbeat_otlp_logs WHERE event_name LIKE '%deployed%';
                INSERT INTO hertzbeat_otlp_logs SELECT timestamp,service_name,'{"service.version":"2.0","hertzbeat.workspace_id":"tenant-b"}',
                    '{"log.record.uid":"a-foreign"}',event_name FROM hertzbeat_otlp_logs
                """);
        var result = insights();
        assertEquals(48, result.requests());
        assertEquals(1, result.comparableGroups());
        assertEquals(2, result.totalFindings());
        var error = finding(result, Kind.ERROR_RATE);
        assertEquals(24, error.cohort().requests());
        assertEquals(12, error.cohort().errors());
        assertEquals(3200.0 / 24, error.cohort().meanLatencyMs(), 1e-10);
        assertEquals(new Population(24, 0, 10.0), error.comparison());
        assertEquals("new-10", error.spanId());
        assertEquals("t-new-10", error.traceId());
        assertEquals(2000, error.seenAt());
        assertEquals(new GreptimeServiceContext.Deployment(2000, "2.0", "last-a"), error.deployment());
        var latency = finding(result, Kind.LATENCY);
        assertEquals("new-13", latency.spanId());
        assertEquals("t-new-13", latency.traceId());
        assertEquals(1013, latency.seenAt());
        assertEquals(new GreptimeServiceContext.Deployment(1000, "2.0", "first"), latency.deployment());
        assertEquals(2, queries.size());
    }

    @Test
    void comparesOnlyAllowlistedValuesAgainstAllRemainingRequestsIncludingUntaggedOnes() throws SQLException {
        requests("affected", 20, "same", 50, 20);
        requests("rest", 20, "same", 50, 0);
        execute("""
                UPDATE hertzbeat_otlp_traces SET resource_attributes=json_object('hertzbeat.workspace_id','tenant-a',
                    'cloud.availability_zone','east','k8s.cluster.name','red','service.version','same','user.id','private-id'),
                    span_attributes='{"hertzbeat.normalization.resource":"GET /orders/{id}","http.route":"/superseded"}'
                    WHERE starts_with(span_id,'affected');
                UPDATE hertzbeat_otlp_traces SET span_name='/user/private-id',span_attributes='{"url.path":"/user/private-id"}'
                    WHERE starts_with(span_id,'rest')
                """);
        deployment("request-less", 1_000_000_000L, "orphan");
        var result = insights();
        assertEquals(40, result.requests());
        assertEquals(3, result.comparableGroups());
        assertEquals(List.of("cloud.availability_zone=east", "endpoint=GET /orders/{id}", "k8s.cluster.name=red"), result.findings().stream()
                .map(f -> f.dimension() + "=" + f.value()).toList());
        for (var item : result.findings()) {
            assertEquals(Kind.ERROR_RATE, item.kind());
            assertEquals(new Population(20, 0, 50.0), item.comparison());
            assertNull(item.deployment());
        }
        assertEquals(1, queries.size());
    }

    @Test
    void distinguishesSparseUniformAndSingleSlowRequestWindows() throws SQLException {
        assertEquals(new Result(1000, 2000, 0, 0, 0, List.of()), insights());
        requests("bad", 11, "2.0", 50, 0);
        requests("base", 12, null, 50, 0);
        assertEquals(new Result(1000, 2000, 23, 0, 0, List.of()), insights());
        requests("extra", 1, "2.0", 50, 0);
        assertEquals(new Result(1000, 2000, 24, 1, 0, List.of()), insights());
        execute("UPDATE hertzbeat_otlp_traces SET duration_nano=90000000000,span_status_code='ERROR' WHERE span_id='extra-0'");
        assertEquals(new Result(1000, 2000, 24, 1, 0, List.of()), insights());
        execute("UPDATE hertzbeat_otlp_traces SET duration_nano=51000000 WHERE starts_with(span_id,'bad')");
        assertTrue(insights().findings().isEmpty());
    }

    @Test
    void requiresMeasuredSamplesOnBothSidesAndPreservesMissingMeans() throws SQLException {
        requests("bad", 24, "bad", 1000, 24);
        requests("base", 24, null, 10, 0);
        execute("""
                UPDATE hertzbeat_otlp_traces SET duration_nano=NULL WHERE starts_with(span_id,'bad');
                UPDATE hertzbeat_otlp_traces SET duration_nano=-1 WHERE starts_with(span_id,'base')
                """);
        var error = finding(insights(), Kind.ERROR_RATE);
        assertNull(error.cohort().meanLatencyMs());
        assertNull(error.comparison().meanLatencyMs());
        execute("""
                UPDATE hertzbeat_otlp_traces SET duration_nano=1000000000 WHERE starts_with(span_id,'bad') AND timestamp<1011000000;
                UPDATE hertzbeat_otlp_traces SET duration_nano=0 WHERE starts_with(span_id,'base')
                """);
        var missing = insights();
        assertEquals(1, missing.totalFindings());
        assertEquals(1000.0, missing.findings().getFirst().cohort().meanLatencyMs());
        assertEquals(0.0, missing.findings().getFirst().comparison().meanLatencyMs());
        execute("UPDATE hertzbeat_otlp_traces SET duration_nano=1000000000 WHERE span_id='bad-11'");
        assertEquals(2, insights().totalFindings());
    }

    @Test
    void evaluatesAllGroupsBeforeLimitingAndBreaksRankingTiesDeterministically() throws SQLException {
        requests("other", 600, null, 10, 0);
        for (int i = 0; i < 25; i++) {
            String version = "v" + (i + 10);
            requests(version, 12, version, 10, 12);
        }
        requests("strongest", 24, "z-last", 10, 24);
        var result = insights();
        assertEquals(26, result.comparableGroups());
        assertEquals(26, result.totalFindings());
        assertEquals(20, result.findings().size());
        assertEquals("z-last", result.findings().getFirst().value());
        assertEquals("v10", result.findings().get(1).value());
        assertEquals("v28", result.findings().getLast().value());
        assertEquals(2, queries.size());
        assertEquals(result, insights());
    }

    @Test
    void includesTheExactErrorRateEffectThreshold() throws SQLException {
        requests("bad", 2400, "2.0", 10, 720);
        requests("base", 2400, null, 10, 600);
        execute("UPDATE hertzbeat_otlp_traces SET timestamp=1000000000");
        assertEquals(1, insights().totalFindings());
        execute("UPDATE hertzbeat_otlp_traces SET span_status_code='OK' WHERE span_id='bad-719'");
        assertEquals(0, insights().totalFindings());
    }

    @Test
    void correctsForTheNumberOfEligibleGroupsEvenWhenMostAreUnaffected() throws SQLException {
        requests("bad", 40, null, 10, 8);
        requests("rest", 40, null, 10, 0);
        execute("""
                UPDATE hertzbeat_otlp_traces SET span_attributes='{"http.route":"/checkout","http.request.method":"POST"}'
                    WHERE starts_with(span_id,'bad');
                """);
        assertEquals("POST /checkout", finding(insights(), Kind.ERROR_RATE).value());
        execute("""
                UPDATE hertzbeat_otlp_traces SET resource_attributes=json_object('hertzbeat.workspace_id','tenant-a',
                    'service.version',concat('v',substring(span_id,-1,1)::INT % 3),'k8s.cluster.name',concat('k',substring(span_id,-1,1)::INT % 3),
                    'cloud.availability_zone',concat('az',substring(span_id,-1,1)::INT % 3))
                """);
        var adjusted = insights();
        assertEquals(10, adjusted.comparableGroups());
        assertTrue(adjusted.findings().isEmpty());
    }

    private Result insights() {
        return new GreptimeServiceContext(executor).insights(SCOPE);
    }

    private static Finding finding(Result result, Kind kind) {
        return result.findings().stream().filter(row -> row.kind() == kind).findFirst().orElseThrow();
    }

    private void requests(String prefix, int count, String version, int millis, int failures) throws SQLException {
        try (var s = db.prepareStatement("""
                INSERT INTO hertzbeat_otlp_traces(timestamp,timestamp_end,duration_nano,trace_id,span_id,span_kind,span_name,span_status_code,
                    service_name,resource_attributes,span_attributes)
                SELECT 1000000000+i*1000000,1000000000+i*1000000+?, ?,concat('t-',?,'-',i),concat(?,'-',i),'SERVER','raw private name',
                    CASE WHEN i<? THEN 'STATUS_CODE_ERROR' ELSE 'OK' END,'orders',
                    json_object('hertzbeat.workspace_id','tenant-a','service.version',CAST(? AS VARCHAR)),'{}' FROM range(?) r(i)
                """)) {
            s.setLong(1, millis * 1_000_000L);
            s.setLong(2, millis * 1_000_000L);
            s.setString(3, prefix);
            s.setString(4, prefix);
            s.setInt(5, failures);
            s.setString(6, version);
            s.setInt(7, count);
            s.executeUpdate();
        }
    }

    private void deployment(String version, long time, String uid) throws SQLException {
        try (var s = db.prepareStatement("""
                INSERT INTO hertzbeat_otlp_logs VALUES (?,'orders',json_object('hertzbeat.workspace_id','tenant-a','service.version',CAST(? AS VARCHAR)),
                    json_object('log.record.uid',CAST(? AS VARCHAR)),'dev.cdevents.service.deployed.0.3.0')
                """)) {
            s.setLong(1, time);
            s.setString(2, version);
            s.setString(3, uid);
            s.executeUpdate();
        }
    }

    private void execute(String sql) throws SQLException {
        try (var statement = db.createStatement()) {
            statement.execute(sql);
        }
    }

    private List<Map<String, Object>> query(String sql) throws SQLException {
        queries.add(sql);
        // DuckDB names the ordered FIRST_VALUE aggregate FIRST.
        try (var statement = db.createStatement(); var rs = statement.executeQuery(
                GreptimeTraceSqlTestSupport.duckDbTypes(sql).replace("first_value(", "first("))) {
            var rows = new ArrayList<Map<String, Object>>();
            while (rs.next()) {
                var row = new HashMap<String, Object>();
                for (int i = 1; i <= rs.getMetaData().getColumnCount(); i++) {
                    row.put(rs.getMetaData().getColumnLabel(i), rs.getObject(i));
                }
                rows.add(row);
            }
            return rows;
        }
    }
}
