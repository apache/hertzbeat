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
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeDependencyTrends.Call;
import org.apache.hertzbeat.warehouse.repository.GreptimeDependencyTrends.Endpoint;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class GreptimeDependencyTrendsTest {
    private final Endpoint source = new Endpoint("check'out", "shop", "production");
    private final Endpoint service = new Endpoint("ledger", "", "production");
    private final Call direct = new Call(source, service, null, null);
    private final Call database = new Call(source, service, "postgresql", "db.namespace");

    @Test
    void mixedRowsUseOneAggregateAndKeepTheRequestedIndex() {
        var executor = mock(GreptimeSqlQueryExecutor.class);
        when(executor.executeStrict(contains("FROM matched GROUP BY 1,2"))).thenReturn(List.of(Map.of("idx", 1, "bucket_ns", 2_000_000L,
                "requests", 7L, "errors", 0L)));
        var scope = new GreptimeServiceObservationRepository.Scope("tenant-a", 1, 1001, null, null, null, null);
        var result = new GreptimeServiceObservationRepository(executor).dependencyTrends(scope, true, List.of(direct, database));
        assertEquals(List.of(new GreptimeDependencyTrends.Bucket(1, 2, 7, 0)), result);
        var sql = ArgumentCaptor.forClass(String.class);
        verify(executor, org.mockito.Mockito.times(3)).executeStrict(sql.capture());
        String aggregate = sql.getAllValues().get(1);
        assertTrue(aggregate.contains("tenant-a"));
        assertTrue(aggregate.contains("to_timestamp_millis(1) AND to_timestamp_millis(1001)"));
        assertTrue(aggregate.contains("check''out"));
        assertTrue(aggregate.contains("JOIN requested r ON"));
        assertTrue(aggregate.contains("FROM peers p JOIN requested r"));
        assertTrue(aggregate.contains("COALESCE(p.peer_ns,'')=r.dns"));
        assertTrue(aggregate.contains("server.service.name"));
        assertFalse(aggregate.contains("rpc.service"));
        assertTrue(aggregate.contains("FROM reported c JOIN requested r"));
        assertTrue(aggregate.contains("UNION ALL"));
    }

    @Test
    void reportedOnlySkipsPeerInferenceAndCanJoinTwoEnvironments() {
        String sql = GreptimeDependencyTrends.sql(GreptimeCallScope.general("tenant-a", 1L, 25L), true, List.of(
                new Call(source, new Endpoint("receiver", null, "staging"), null, null)));
        assertFalse(sql.contains("peers AS ("));
        assertFalse(sql.contains("= 'production'"));
        assertTrue(sql.contains("c.trace_id=p.trace_id AND c.parent_span_id=p.span_id"));
    }

    @Test
    void resourceInvestigationGroupsByOneSelectedDimensionBeforeRanking() {
        var scope = new GreptimeServiceObservationRepository.Scope("tenant-a", 1, 1001, null, null, null, null);
        for (boolean byOperation : List.of(false, true)) {
            var executor = mock(GreptimeSqlQueryExecutor.class);
            var options = new GreptimeDependencyResources.Options(GreptimeDependencyResources.Sort.errors, 0, byOperation, "");
            var result = GreptimeDependencyResources.read(executor, scope, direct, true, options);
            assertEquals(new GreptimeDependencyResources.Page(List.of(), false, 0L), result);
            var query = ArgumentCaptor.forClass(String.class);
            verify(executor, org.mockito.Mockito.times(3)).executeStrict(query.capture());
            String group = byOperation ? "operation" : "resource";
            assertTrue(query.getAllValues().get(1).contains("FROM matched GROUP BY " + group + ")"));
        }
    }

    @Test
    void validatesMetadataShapeAndBatchSize() {
        assertTrue(GreptimeDependencyTrends.valid(List.of(direct, database)));
        var named = new Endpoint("ledger", "billing", "production");
        assertTrue(GreptimeDependencyTrends.valid(List.of(new Call(source, named, "remote-service", "peer.service"))));
        assertFalse(GreptimeDependencyTrends.valid(List.of(new Call(source, named, "redis", "db.namespace"))));
        assertFalse(GreptimeDependencyTrends.valid(List.of()));
        assertFalse(GreptimeDependencyTrends.valid(Collections.nCopies(GreptimeDependencyTrends.MAX_CALLS + 1, direct)));
        assertFalse(GreptimeDependencyTrends.valid(List.of(new Call(service, new Endpoint("ledger", null, "production"), null, null))));
        assertFalse(GreptimeDependencyTrends.valid(List.of(new Call(source, service, null, "db.namespace"))));
        assertFalse(GreptimeDependencyTrends.valid(List.of(new Call(source, service, "redis", "other"))));
        assertFalse(GreptimeDependencyTrends.valid(List.of(new Call(source, new Endpoint("ledger", "", "staging"), "redis", "db.namespace"))));
    }
}
