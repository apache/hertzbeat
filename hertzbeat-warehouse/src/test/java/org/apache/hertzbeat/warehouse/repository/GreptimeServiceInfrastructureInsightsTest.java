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
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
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
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceInfrastructureInsights.Status;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class GreptimeServiceInfrastructureInsightsTest {
    private static final String RUNNING = "kube_pod_container_status_running";
    private static final String WAITING = "kube_pod_container_status_waiting_reason";
    private static final Scope SCOPE = new Scope("team", 1000, 2000, null, "prod", "orders", "blue");
    private final GreptimeSqlQueryExecutor executor = mock();
    private final GreptimeServiceInfrastructureInsights source = new GreptimeServiceInfrastructureInsights(executor);
    private Connection db;

    @BeforeEach
    void open() throws SQLException {
        db = DriverManager.getConnection("jdbc:duckdb:");
        try (var sql = db.createStatement()) {
            sql.execute("CREATE MACRO to_timestamp_millis(t) AS t");
            sql.execute("CREATE SCHEMA catalog_fixture");
            sql.execute("CREATE TABLE catalog_fixture.table_semantics(table_catalog VARCHAR,table_schema VARCHAR,table_name VARCHAR,"
                    + "signal_type VARCHAR,metadata_quality VARCHAR,semantic_options JSON)");
            sql.execute("CREATE TABLE catalog_fixture.columns(table_catalog VARCHAR,table_schema VARCHAR,table_name VARCHAR,"
                    + "column_name VARCHAR,data_type VARCHAR,semantic_type VARCHAR)");
            sql.execute("CREATE MACRO parse_json(v) AS CAST(v AS JSON)");
            sql.execute("CREATE MACRO json_get_string(v,p) AS json_extract_string(v,'/' || substr(p,4,length(p)-5))");
            for (String table : List.of(RUNNING, WAITING)) {
                sql.execute("CREATE TABLE " + table + "(greptime_timestamp BIGINT,greptime_value DOUBLE,hertzbeat_workspace_id VARCHAR,"
                        + "service_name VARCHAR,service_namespace VARCHAR,deployment_environment_name VARCHAR,"
                        + "namespace VARCHAR,pod VARCHAR,container VARCHAR,uid VARCHAR" + (table.equals(WAITING) ? ",reason VARCHAR)" : ")"));
                sql.execute("INSERT INTO catalog_fixture.table_semantics VALUES ('greptime',current_schema(),'" + table
                        + "','metric','declared','{\"metric.type\":\"gauge\"}')");
                sql.execute("INSERT INTO catalog_fixture.columns SELECT 'greptime',current_schema(),table_name,column_name,"
                        + "CASE column_name WHEN 'greptime_timestamp' THEN 'timestamp(3)' WHEN 'greptime_value' THEN 'double' ELSE 'string' END,"
                        + "CASE column_name WHEN 'greptime_timestamp' THEN 'TIMESTAMP' WHEN 'greptime_value' THEN 'FIELD' ELSE 'TAG' END"
                        + " FROM information_schema.columns WHERE table_name='" + table + "'");
            }
        }
        when(executor.executeStrict(anyString())).thenAnswer(call -> query(call.getArgument(0)));
    }

    @AfterEach
    void close() throws SQLException {
        db.close();
    }

    @Test
    void countsRealContainerObservationsAndLinksTheEffectiveReason() throws SQLException {
        sample(RUNNING, 1000, 1, "stable", null);
        sample(RUNNING, 2000, 1, "stable", null);
        sample(WAITING, 1000, 1, "canary", "ContainerCreating");
        sample(WAITING, 1500, 1, "canary", "CrashLoopBackOff");
        sample(WAITING, 2000, 1, "canary", "CrashLoopBackOff");
        sample(WAITING, 2000, 1, "canary", "CrashLoopBackOff");
        sample(RUNNING, 2000, 0, "canary", null);
        var result = source.read(SCOPE);
        assertEquals(Status.READY, result.status());
        assertEquals(5, result.observations());
        assertEquals(2, result.observedContainers());
        assertEquals(1, result.totalFindings());
        var finding = result.findings().getFirst();
        assertEquals("CrashLoopBackOff", finding.reason());
        assertEquals("inventory", finding.namespace());
        assertEquals("canary", finding.pod());
        assertEquals("worker", finding.container());
        assertEquals("uid-canary", finding.uid());
        assertEquals(2, finding.samples());
        assertEquals(1500, finding.firstSeenAt());
        assertEquals(2000, finding.seenAt());
        for (String matcher : List.of("__name__=\"" + WAITING + "\"", "hertzbeat_workspace_id=\"team\"", "service_name=\"orders\"",
                "service_namespace=\"blue\"", "deployment_environment_name=\"prod\"", "namespace=\"inventory\"", "pod=\"canary\"",
                "container=\"worker\"", "uid=\"uid-canary\"", "reason=\"CrashLoopBackOff\"")) {
            assertTrue(finding.query().contains(matcher), matcher);
        }
    }

    @Test
    void recoveryUnknownReasonsAndDuplicateTimestampsDoNotConfirmWaiting() throws SQLException {
        sample(WAITING, 1050, 1, "pod", "ErrImagePull");
        sample(WAITING, 1100, 1, "pod", "ErrImagePull");
        sample(RUNNING, 1200, 1, "pod", null);
        assertEquals(Status.READY, source.read(SCOPE).status());
        assertEquals(0, source.read(SCOPE).totalFindings());
        sample(WAITING, 1300, 1, "pod", "ErrImagePull");
        sample(WAITING, 1300, 1, "pod", "ErrImagePull");
        assertEquals(Status.INSUFFICIENT_DATA, source.read(SCOPE).status());
        sample(WAITING, 1400, 1, "pod", "ContainerCreating");
        sample(WAITING, 1500, 1, "pod", "OtherProviderReason");
        sample(WAITING, 1600, 0, "pod", "CrashLoopBackOff");
        assertEquals(0, source.read(SCOPE).totalFindings());
        assertEquals(Status.INSUFFICIENT_DATA, source.read(SCOPE).status());
    }

    @Test
    void scopesEachRawSeriesBeforeCountingAndIncludesTheEnd() throws SQLException {
        sample(WAITING, 999, 1, "pod", "CrashLoopBackOff");
        sample(WAITING, 2001, 1, "pod", "CrashLoopBackOff");
        for (String column : List.of("hertzbeat_workspace_id", "service_name", "service_namespace", "deployment_environment_name")) {
            sample(WAITING, 1500, 1, column, "CrashLoopBackOff");
            execute("UPDATE " + WAITING + " SET " + column + "='other' WHERE pod='" + column + "'");
        }
        assertEquals(Status.NO_DATA, source.read(SCOPE).status());
        sample(WAITING, 2000, 1, "pod", "CrashLoopBackOff");
        var result = source.read(SCOPE);
        assertEquals(Status.INSUFFICIENT_DATA, result.status());
        assertEquals(1, result.observations());
        assertEquals(0, result.totalFindings());
    }

    @Test
    void distinguishesMissingDimensionsFromUnscopedSeriesAndSkipsWrongMetricTypes() throws SQLException {
        sample(RUNNING, 1600, 1, "stable", null);
        execute("UPDATE " + RUNNING + " SET service_namespace=NULL,deployment_environment_name=''");
        var missing = new Scope("team", 1000, 2000, null, null, "orders", null);
        assertEquals(Status.NO_DATA, source.read(SCOPE).status());
        assertEquals(Status.READY, source.read(missing).status());
        execute("ALTER TABLE " + RUNNING + " DROP COLUMN service_namespace");
        execute("DELETE FROM catalog_fixture.columns WHERE table_name='" + RUNNING + "' AND column_name='service_namespace'");
        assertEquals(Status.NO_DATA, source.read(SCOPE).status());
        assertEquals(Status.READY, source.read(missing).status());
        for (String options : List.of("{\"metric.type\":\"sum\"}", "{\"metric.type\":\"gauge\",\"metric.unit\":\"s\"}")) {
            execute("UPDATE catalog_fixture.table_semantics SET semantic_options='" + options + "'");
            assertEquals(Status.NO_DATA, source.read(missing).status());
        }
    }

    @Test
    void incompatibleColumnsCannotBecomeMissingIdentityOrNumericGauges() throws SQLException {
        sample(RUNNING, 1600, 1, "stable", null);
        execute("UPDATE catalog_fixture.columns SET data_type='int64' WHERE table_name='" + RUNNING + "' AND column_name='service_namespace'");
        var missing = new Scope("team", 1000, 2000, null, "prod", "orders", null);
        assertEquals(Status.NO_DATA, source.read(missing).status());
        execute("UPDATE catalog_fixture.columns SET data_type='string' WHERE column_name='service_namespace'");
        execute("UPDATE catalog_fixture.columns SET semantic_type='TAG',data_type='string' WHERE column_name='greptime_value'");
        assertEquals(Status.NO_DATA, source.read(SCOPE).status());
    }

    @Test
    void countsAllFindingsBeforeTheDeterministicPageLimit() throws SQLException {
        for (int i = 21; i >= 0; i--) {
            String pod = "pod-%02d".formatted(i);
            sample(WAITING, 1500, 1, pod, "ErrImagePull");
            sample(WAITING, 1800, 1, pod, "ErrImagePull");
        }
        var result = source.read(SCOPE);
        assertEquals(22, result.totalFindings());
        assertEquals(44, result.observations());
        assertEquals(20, result.findings().size());
        assertEquals("pod-00", result.findings().getFirst().pod());
        assertEquals("pod-19", result.findings().getLast().pod());
    }

    @Test
    void contradictoryReportsAndChangedPodUidCannotSupplySupport() throws SQLException {
        sample(WAITING, 1100, 1, "pod", "ImagePullBackOff");
        execute("UPDATE " + WAITING + " SET uid='previous'");
        sample(WAITING, 1200, 1, "pod", "ImagePullBackOff");
        assertEquals(0, source.read(SCOPE).totalFindings());
        sample(WAITING, 1300, 1, "pod", "ImagePullBackOff");
        sample(WAITING, 1300, 1, "pod", "CreateContainerConfigError");
        assertEquals(0, source.read(SCOPE).totalFindings());
        sample(WAITING, 1400, 1, "pod", "ImagePullBackOff");
        sample(RUNNING, 1400, 1, "pod", null);
        assertEquals(Status.INSUFFICIENT_DATA, source.read(SCOPE).status());
    }

    @Test
    void missingGaugesAndFailedQueriesHaveDifferentOutcomes() throws SQLException {
        execute("DELETE FROM catalog_fixture.table_semantics");
        assertEquals(Status.NO_DATA, source.read(SCOPE).status());
        doThrow(new IllegalStateException("provider failure")).when(executor).executeStrict(anyString());
        assertThrows(IllegalStateException.class, () -> source.read(SCOPE));
    }

    private void sample(String table, long time, int value, String pod, String reason) throws SQLException {
        String values = "(?,?,'team','orders','blue','prod','inventory',?,'worker',?" + (reason == null ? ")" : ",?)");
        try (var insert = db.prepareStatement("INSERT INTO " + table + " VALUES " + values)) {
            insert.setLong(1, time);
            insert.setInt(2, value);
            insert.setString(3, pod);
            insert.setString(4, "uid-" + pod);
            if (reason != null) {
                insert.setString(5, reason);
            }
            insert.executeUpdate();
        }
    }

    private void execute(String statement) throws SQLException {
        try (var sql = db.createStatement()) {
            sql.execute(statement);
        }
    }

    private List<Map<String, Object>> query(String statement) throws SQLException {
        try (var sql = db.createStatement(); var rows = sql.executeQuery(statement.replace("information_schema.", "catalog_fixture."))) {
            var result = new ArrayList<Map<String, Object>>();
            while (rows.next()) {
                var row = new HashMap<String, Object>();
                for (int i = 1; i <= rows.getMetaData().getColumnCount(); i++) {
                    row.put(rows.getMetaData().getColumnLabel(i), rows.getObject(i));
                }
                result.add(row);
            }
            return result;
        }
    }
}
