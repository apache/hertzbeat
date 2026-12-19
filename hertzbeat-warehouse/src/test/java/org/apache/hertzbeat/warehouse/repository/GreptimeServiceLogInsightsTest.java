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
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceLogInsights.Population;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceLogInsights.Result;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceLogInsights.Status;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Executes the production aggregate and evidence lookup on native-shaped records; timestamps are nanoseconds. */
class GreptimeServiceLogInsightsTest {
    private static final Scope SCOPE = new Scope("tenant", 1000, 2000, null, "prod", "checkout", "retail");
    private final GreptimeSqlQueryExecutor executor = mock();
    private Connection db;

    @BeforeEach
    void createLogTable() throws SQLException {
        db = DriverManager.getConnection("jdbc:duckdb:");
        execute("""
                CREATE MACRO to_timestamp_millis(x) AS (CAST(x AS BIGINT)*1000000);
                CREATE MACRO json_get_string(v,p) AS json_extract_string(v,replace(replace(p,'$["','$."'),'"]','"'));
                CREATE MACRO regexp_like(v,p) AS regexp_matches(v,p);
                CREATE MACRO json_to_string(v) AS CAST(json(v) AS VARCHAR);
                CREATE MACRO parse_json(v) AS json(v);
                CREATE MACRO json_path_exists(v,p) AS json_exists(v,replace(replace(p,'$["','$."'),'"]','"'));
                CREATE MACRO regexp_count(v,p) AS length(regexp_extract_all(v,p));
                CREATE MACRO regexp_instr(v,p,start_pos,n) AS 1 + length(array_to_string(regexp_split_to_array(v,p)[1:n],''))
                    + coalesce(length(array_to_string(regexp_extract_all(v,p)[1:n-1],'')),0);
                CREATE TABLE hertzbeat_otlp_logs(timestamp BIGINT, service_name VARCHAR, resource_attributes VARCHAR,
                    log_attributes VARCHAR, event_name VARCHAR, severity_number INTEGER, observed_timestamp BIGINT,body VARCHAR,
                    trace_id VARCHAR,span_id VARCHAR,trace_flags INTEGER,severity_text VARCHAR,scope_name VARCHAR,
                    scope_version VARCHAR,scope_attributes VARCHAR,scope_schema_url VARCHAR,resource_schema_url VARCHAR)
                """);
        when(executor.executeStrict(anyString())).thenAnswer(call -> query(call.getArgument(0)));
    }

    @AfterEach
    void closeDatabase() throws SQLException {
        db.close();
    }

    @Test
    void distinguishesAbsentUnknownSparseAndComparableHealthyData() throws SQLException {
        assertEquals(new Result(1000, 2000, Status.NO_DATA, 0, 0, null, 0, 0, List.of()), read());
        logs("old", 1, 0);
        execute("UPDATE hertzbeat_otlp_logs SET severity_number=0");
        assertEquals(new Result(1000, 2000, Status.INSUFFICIENT_DATA, 1, 0, null, 0, 0, List.of()), read());
        logs("new", 4, 4);
        assertEquals(new Result(1000, 2000, Status.INSUFFICIENT_DATA, 5, 4, 4L, 0, 0, List.of()), read());
        logs("healthy", 24, 0);
        assertEquals(Status.INSUFFICIENT_DATA, read().status());
        logs("other", 24, 0);
        var result = read();
        assertEquals(Status.READY, result.status());
        assertEquals(4L, result.errors());
        assertEquals(2, result.comparableGroups());
        assertTrue(result.findings().isEmpty());
    }

    @Test
    void comparesTheWholeScopedPopulationAndOpensAnActualErrorFromTheWinningFacet() throws SQLException {
        logs("bad", 24, 16);
        logs("peer", 24, 1);
        logs("unknown", 2, 0);
        execute("""
                UPDATE hertzbeat_otlp_logs SET severity_number=NULL WHERE log_attributes LIKE '%unknown%';
                UPDATE hertzbeat_otlp_logs SET severity_number=24 WHERE log_attributes LIKE '%bad-15%';
                UPDATE hertzbeat_otlp_logs SET timestamp=2000000000 WHERE log_attributes LIKE '%bad-15%';
                UPDATE hertzbeat_otlp_logs SET log_attributes=json_merge_patch(log_attributes,'{"exception.type":"DatabaseBusy"}')
                    WHERE severity_number>=17 AND log_attributes LIKE '%bad%';
                """);
        var result = read();
        assertEquals(50, result.logs());
        assertEquals(48, result.classifiedLogs());
        assertEquals(17L, result.errors());
        assertEquals(2, result.totalFindings());
        assertEquals(Status.READY, result.status());
        var version = result.findings().stream().filter(row -> row.dimension().equals("service.version")).findFirst().orElseThrow();
        assertEquals("bad", version.value());
        assertEquals(new Population(24, 16), version.cohort());
        assertEquals(new Population(24, 1), version.comparison());
        assertEquals("bad-15", version.logRecordUid());
        assertEquals(2000, version.seenAt());
        var exception = result.findings().stream().filter(row -> row.dimension().equals("exception.type")).findFirst().orElseThrow();
        assertEquals(new Population(16, 16), exception.cohort());
        assertEquals(new Population(32, 1), exception.comparison());
        assertEquals("bad-15", exception.logRecordUid());
    }

    @Test
    void excludesDeploymentsAndForeignIdentitiesBeforeChoosingPeersOrEvidence() throws SQLException {
        logs("ok", 24, 0);
        for (String field : List.of("service.namespace", "deployment.environment.name", "hertzbeat.workspace_id")) {
            logs(field, 24, 24);
            execute("UPDATE hertzbeat_otlp_logs SET resource_attributes=json_merge_patch(resource_attributes,'{\"" + field + "\":\"other\"}')"
                    + " WHERE log_attributes LIKE '%" + field + "%'");
        }
        logs("deployment", 24, 24);
        logs("outside", 24, 24);
        logs("foreign", 24, 24);
        execute("""
                UPDATE hertzbeat_otlp_logs SET event_name='dev.cdevents.service.deployed.0.3.0' WHERE log_attributes LIKE '%deployment-%';
                UPDATE hertzbeat_otlp_logs SET timestamp=2000000001 WHERE log_attributes LIKE '%outside%';
                UPDATE hertzbeat_otlp_logs SET service_name='other' WHERE log_attributes LIKE '%foreign%';
                """);
        assertEquals(new Result(1000, 2000, Status.INSUFFICIENT_DATA, 24, 24, 0L, 0, 0, List.of()), read());
    }

    @Test
    void fallsBackFromMalformedAndAmbiguousUidsIncludingDuplicatesOutsideTheService() throws SQLException {
        logs("bad", 24, 20);
        logs("peer", 24, 0);
        execute("""
                UPDATE hertzbeat_otlp_logs SET log_attributes='{"log.record.uid":"not openable"}' WHERE log_attributes LIKE '%bad-19%';
                UPDATE hertzbeat_otlp_logs SET timestamp=2000000000 WHERE log_attributes LIKE '%bad-18%';
                INSERT INTO hertzbeat_otlp_logs(timestamp,service_name,resource_attributes,log_attributes,event_name,severity_number)
                    SELECT 2000999999,'other',resource_attributes,log_attributes,event_name,9
                    FROM hertzbeat_otlp_logs WHERE log_attributes LIKE '%bad-18%';
                """);
        var result = read();
        assertEquals(Status.READY, result.status());
        assertEquals("bad-17", result.findings().getFirst().logRecordUid());
        assertEquals(1017, result.findings().getFirst().seenAt());
        execute("UPDATE hertzbeat_otlp_logs SET log_attributes='{}'");
        var missing = read();
        assertEquals(Status.INSUFFICIENT_DATA, missing.status());
        assertEquals(1, missing.totalFindings());
        assertTrue(missing.findings().isEmpty());
    }

    @Test
    void suppressesSporadicErrorsAndEqualPeerRates() throws SQLException {
        logs("one", 40, 1);
        logs("none", 40, 0);
        assertEquals(Status.READY, read().status());
        assertEquals(0, read().totalFindings());
        execute("UPDATE hertzbeat_otlp_logs SET severity_number=17");
        assertEquals(80L, read().errors());
        assertTrue(read().findings().isEmpty());
    }

    @Test
    void correctsSignificanceForEveryComparableFacetValue() throws SQLException {
        logs("affected", 40, 13);
        logs("peer", 40, 0);
        assertEquals(1, read().totalFindings());
        execute("""
                UPDATE hertzbeat_otlp_logs SET resource_attributes=json_merge_patch(resource_attributes,
                    json_object('cloud.availability_zone',concat('zone-',timestamp%2000000),
                        'k8s.cluster.name',concat('cluster-',timestamp%2000000)));
                """);
        var adjusted = read();
        assertEquals(6, adjusted.comparableGroups());
        assertEquals(0, adjusted.totalFindings());
    }

    @Test
    void preservesAnOpenableFindingWhenAnotherSupportedFacetHasNoOpenableError() throws SQLException {
        logs("affected", 24, 20);
        logs("peer", 24, 0);
        execute("""
                UPDATE hertzbeat_otlp_logs SET log_attributes='{"exception.type":"DatabaseBusy"}'
                WHERE log_attributes LIKE '%affected%' AND timestamp<1012000000
                """);
        var partial = read();
        assertEquals(Status.INSUFFICIENT_DATA, partial.status());
        assertEquals(2, partial.totalFindings());
        assertEquals(1, partial.findings().size());
        assertEquals("service.version", partial.findings().getFirst().dimension());
        assertEquals("affected-19", partial.findings().getFirst().logRecordUid());
    }

    @Test
    void includesTheExactFivePointDifferenceAndExcludesOneFewerError() throws SQLException {
        logs("affected", 2400, 720);
        logs("peer", 2400, 600);
        execute("UPDATE hertzbeat_otlp_logs SET timestamp=1000000000");
        assertEquals(1, read().totalFindings());
        execute("UPDATE hertzbeat_otlp_logs SET severity_number=9 WHERE log_attributes LIKE '%affected-719%'");
        assertEquals(0, read().totalFindings());
    }

    @Test
    void countsIdenticalDeliveriesOnceAndKeepsMissingUidsAndConflictingPayloads() throws SQLException {
        logs("bad", 24, 16);
        logs("peer", 24, 0);
        execute("""
                UPDATE hertzbeat_otlp_logs SET log_attributes=json_merge_patch(log_attributes,
                    '{"data":{"hertzbeat.ingest_id":"first","values":[1,"1"]},"hertzbeat.ingest_id":"first"}');
                INSERT INTO hertzbeat_otlp_logs SELECT * REPLACE (json_merge_patch(log_attributes,
                    '{"hertzbeat.ingest_id":"second"}') AS log_attributes) FROM hertzbeat_otlp_logs;
                """);
        var original = read();
        assertEquals(48, original.classifiedLogs());
        assertEquals(16L, original.errors());
        assertEquals("bad-15", original.findings().getFirst().logRecordUid());
        execute("""
                INSERT INTO hertzbeat_otlp_logs SELECT * REPLACE ('different message' AS body)
                    FROM hertzbeat_otlp_logs WHERE log_attributes LIKE '%bad-15%' LIMIT 1;
                INSERT INTO hertzbeat_otlp_logs SELECT * REPLACE (json_merge_patch(log_attributes,
                    '{"data":{"hertzbeat.ingest_id":"changed"}}') AS log_attributes)
                    FROM hertzbeat_otlp_logs WHERE log_attributes LIKE '%bad-14%' LIMIT 1;
                INSERT INTO hertzbeat_otlp_logs SELECT * REPLACE (json_merge_patch(log_attributes,
                    '{"data":{"values":["1",1]}}') AS log_attributes)
                    FROM hertzbeat_otlp_logs WHERE log_attributes LIKE '%bad-13%' LIMIT 1;
                INSERT INTO hertzbeat_otlp_logs SELECT * REPLACE (1000000001 AS observed_timestamp)
                    FROM hertzbeat_otlp_logs WHERE log_attributes LIKE '%bad-12%' LIMIT 1;
                INSERT INTO hertzbeat_otlp_logs SELECT * REPLACE ('{}' AS log_attributes)
                    FROM hertzbeat_otlp_logs WHERE log_attributes LIKE '%peer-0%';
                """);
        var conflicting = read();
        assertEquals(54, conflicting.classifiedLogs());
        assertEquals(20L, conflicting.errors());
        assertEquals("bad-11", conflicting.findings().getFirst().logRecordUid());
    }

    @Test
    void bridgesUnmarkedRowsAndPreservesMalformedHistoricalMarkerValues() throws SQLException {
        logs("legacy", 1, 1);
        execute("""
                UPDATE hertzbeat_otlp_logs SET log_attributes=json_merge_patch(log_attributes,'{"nested":{"hertzbeat.ingest_id":"inner"}}');
                INSERT INTO hertzbeat_otlp_logs SELECT * REPLACE (json_merge_patch(log_attributes,'{"hertzbeat.ingest_id":"delivery"}') AS log_attributes)
                    FROM hertzbeat_otlp_logs;
                """);
        assertEquals(1, read().logs());
        execute("""
                INSERT INTO hertzbeat_otlp_logs SELECT * REPLACE (json_merge_patch(log_attributes,'{"hertzbeat.ingest_id":5}') AS log_attributes)
                    FROM hertzbeat_otlp_logs LIMIT 1;
                """);
        assertEquals(2, read().logs());
    }

    private Result read() {
        return new GreptimeServiceContext(executor).logInsights(SCOPE);
    }

    private void logs(String version, int count, int errors) throws SQLException {
        try (var statement = db.prepareStatement("""
                INSERT INTO hertzbeat_otlp_logs(timestamp,service_name,resource_attributes,log_attributes,event_name,severity_number)
                    SELECT 1000000000+i*1000000,'checkout',
                    json_object('service.namespace','retail','deployment.environment.name','prod','hertzbeat.workspace_id','tenant',
                        'service.version',CAST(? AS VARCHAR)), json_object('log.record.uid',concat(?,'-',i)),NULL,
                    CASE WHEN i<? THEN 17 ELSE 9 END FROM range(?) r(i)
                """)) {
            statement.setString(1, version);
            statement.setString(2, version);
            statement.setInt(3, errors);
            statement.setInt(4, count);
            statement.executeUpdate();
        }
    }

    private void execute(String sql) throws SQLException {
        try (var statement = db.createStatement()) {
            statement.execute(sql);
        }
    }

    private List<Map<String, Object>> query(String sql) throws SQLException {
        // DuckDB calls Greptime's ordered FIRST_VALUE aggregate FIRST.
        try (var statement = db.createStatement(); var rows = statement.executeQuery(sql.replace("first_value(", "first("))) {
            var result = new ArrayList<Map<String, Object>>();
            while (rows.next()) {
                var record = new HashMap<String, Object>();
                for (int i = 1; i <= rows.getMetaData().getColumnCount(); i++) {
                    record.put(rows.getMetaData().getColumnLabel(i), rows.getObject(i));
                }
                result.add(record);
            }
            return result;
        }
    }
}
