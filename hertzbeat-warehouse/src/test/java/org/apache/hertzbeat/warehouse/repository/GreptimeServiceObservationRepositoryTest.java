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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.RequestSample;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.RequestSamples;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.Test;

class GreptimeServiceObservationRepositoryTest {
    private final GreptimeSqlQueryExecutor executor = mock(GreptimeSqlQueryExecutor.class);
    private final GreptimeServiceObservationRepository repository = new GreptimeServiceObservationRepository(executor);

    @Test
    void groupsSignalsOnlyFromWorkspaceAwareSourcesBeforePaging() {
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("information_schema.columns")) {
                assertTrue(sql.contains("'hertzbeat_otlp_traces'"));
                return List.of(column("hertzbeat_otlp_traces", "resource_attributes"),
                        column("hertzbeat_otlp_logs", "resource_attributes"), column("greptime_physical_table", "service_name"));
            }
            assertTrue(sql.contains("json_get_string(resource_attributes, '$[\"hertzbeat.workspace_id\"]') = 'demo'"));
            assertTrue(sql.contains("FROM hertzbeat_otlp_logs WHERE json_get_string(resource_attributes, '$[\"hertzbeat.workspace_id\"]') = 'demo'"));
            assertTrue(sql.contains("service_name = 'shop''s api'"));
            assertTrue(sql.contains("COALESCE(json_get_string(resource_attributes, '$[\"service.namespace\"]'), '') = ''"));
            assertTrue(sql.contains("COALESCE(json_get_string(resource_attributes, '$[\"deployment.environment.name\"]'), '') = 'dev'"));
            assertTrue(sql.contains("GROUP BY name, ns, env ORDER BY name"));
            assertTrue(sql.endsWith("LIMIT 2 OFFSET 1"));
            assertFalse(sql.contains("greptime_physical_table"));
            return List.of(Map.of("name", "shop's api", "env", "dev", "logs", 1, "metrics", 0,
                    "traces", 1, "requests", 10, "errors", 2));
        });
        var rows = repository.find(new Scope("demo", 1, 2, null, "dev", "shop's api", null), 2, 1);
        assertEquals(List.of("logs", "traces"), rows.getFirst().signals());
        assertEquals(10, rows.getFirst().requests());
        assertEquals(2, rows.getFirst().errors());
    }

    @Test
    void boundsEveryQueryAndHandlesAnEmptyWarehouse() {
        var scope = new Scope("demo", 1, 2, null, null, null, null);
        assertThrows(IllegalArgumentException.class, () -> new Scope(" ", 1, 2, null, null, null, null));
        assertThrows(IllegalArgumentException.class, () -> new Scope("demo", 1, Long.MAX_VALUE, null, null, null, null));
        assertThrows(IllegalArgumentException.class, () -> repository.find(scope, 102, 0));
        assertThrows(IllegalArgumentException.class, () -> repository.find(scope, 1, -1));
        assertTrue(repository.find(scope, 1, 0).isEmpty());
    }

    @Test
    void endpointFlowUsesDistinctQuotedTraceIdsAsValues() {
        var samples = new RequestSamples(3, 1, List.of(new RequestSample("a", "1", 1),
                new RequestSample("a", "2", 1), new RequestSample("b'c", "3", 2)));
        GreptimeEndpointFlow.read(executor, "shop", samples);
        verify(executor).executeStrict(contains(GreptimeServiceSpans.tenant("shop") + " AND trace_id IN ('a','b''c')"));
    }

    @Test
    void rejectsAnOversizedMapBeforeRankingOrGroupingAnyRows() {
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("information_schema.columns")) {
                return List.of(column("hertzbeat_otlp_traces", "resource_attributes"));
            }
            assertTrue(sql.contains("AS over_budget"));
            assertTrue(sql.contains("LIMIT 1 OFFSET 250000"));
            assertFalse(sql.contains("GROUP BY"));
            return List.of(Map.of("over_budget", 1));
        });
        var scope = new Scope("demo", 1, 60_000, null, null, null, null);
        assertThrows(TelemetryStorageUnavailableException.class, () -> repository.findTraced(scope, 501, true));
    }

    @Test
    void newArrivalInvalidatesTheUniqueSpanOptimization() {
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("information_schema.columns")) {
                return List.of(column("hertzbeat_otlp_traces", "resource_attributes"));
            }
            if (sql.contains("AS over_budget")) {
                return List.of();
            }
            if (sql.contains("AS unique_count")) {
                assertTrue(sql.contains(GreptimeServiceSpans.tenant("demo")));
                return List.of(Map.of("scan_count", 2L, "local_count", 2L, "unique_count", 2L));
            }
            if (sql.contains("AS scan_count")) {
                return List.of(Map.of("scan_count", 3L));
            }
            assertTrue(sql.contains(GreptimeServiceSpans.tenant("demo")));
            return List.of(Map.of("name", sql.contains("span_rank = 1") ? "verified" : "stale",
                    "traces", 1, "metrics", 0, "logs", 0, "requests", 1L, "errors", 0L));
        });
        var scope = new Scope("demo", 1, 60_000, null, null, null, null);
        assertEquals("verified", repository.findTraced(scope, 501, true).getFirst().name());
    }

    private Map<String, Object> column(String table, String name) {
        return Map.of("table_name", table, "column_name", name);
    }
}
