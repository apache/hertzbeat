/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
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

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeTableRetention;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.beans.factory.ObjectProvider;

@ExtendWith(MockitoExtension.class)
class GreptimeTraceRetentionTest {

    private static final long NOW_MILLIS = 2_000_000_000_000L;
    private static final long NOW_NANOS = TimeUnit.MILLISECONDS.toNanos(NOW_MILLIS);

    @Mock
    private ObjectProvider<GreptimeSqlQueryExecutor> executorProvider;

    @Mock
    private GreptimeSqlQueryExecutor executor;

    @Test
    void readsNativeTraceTableAndAppliesPhysicalTtlOverride() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of(Map.of(
                "database_options", "'ttl'='30days'",
                "physical_options", "write_buffer_size=8MiB ttl=1h compression_type=zstd",
                "now_ns", NOW_NANOS)));

        assertTrue(GreptimeTableRetention.TRACES.isWindowExpired(
                executorProvider, NOW_MILLIS - TimeUnit.HOURS.toMillis(1) - 1));
        assertFalse(GreptimeTableRetention.TRACES.isWindowExpired(
                executorProvider, NOW_MILLIS - TimeUnit.HOURS.toMillis(1)));

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(executor, org.mockito.Mockito.times(2)).executeStrict(sql.capture());
        assertTrue(sql.getValue().contains("t.table_name='hertzbeat_otlp_traces'"));
        assertTrue(sql.getValue().contains("s.schema_name=current_schema()"));
    }

    @Test
    void inheritsDatabaseTtlWhenThePhysicalTableHasNoOverride() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of(Map.of(
                "database_options", "'ttl'='2h'",
                "physical_options", "write_buffer_size=8MiB",
                "now_ns", NOW_NANOS)));

        assertTrue(GreptimeTableRetention.TRACES.isWindowExpired(
                executorProvider, NOW_MILLIS - TimeUnit.HOURS.toMillis(2) - 1));
        assertFalse(GreptimeTableRetention.TRACES.isWindowExpired(
                executorProvider, NOW_MILLIS - TimeUnit.HOURS.toMillis(2)));
    }

    @Test
    void physicalForeverOverridesFiniteDatabaseTtl() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of(Map.of(
                "database_options", "'ttl'='1h'",
                "physical_options", "write_buffer_size=8MiB ttl=forever compression_type=zstd",
                "now_ns", NOW_NANOS)));

        assertFalse(GreptimeTableRetention.TRACES.isWindowExpired(executorProvider, 1L));
    }

    @Test
    void absentTtlMeansForever() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of(Map.of(
                "database_options", "",
                "physical_options", "write_buffer_size=8MiB",
                "now_ns", NOW_NANOS)));

        assertFalse(GreptimeTableRetention.TRACES.isWindowExpired(executorProvider, 1L));
    }

    @Test
    void instantTtlUsesTheCurrentInstantAsTheCutoff() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of(Map.of(
                "database_options", "",
                "physical_options", "write_buffer_size=8MiB ttl=instant",
                "now_ns", NOW_NANOS)));

        assertTrue(GreptimeTableRetention.TRACES.isWindowExpired(executorProvider, NOW_MILLIS - 1));
        assertFalse(GreptimeTableRetention.TRACES.isWindowExpired(executorProvider, NOW_MILLIS));
    }

    @Test
    void missingTableMetadataCannotClaimExpiry() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        Map<String, Object> row = new HashMap<>();
        row.put("database_options", "'ttl'='1h'");
        row.put("physical_options", null);
        row.put("now_ns", NOW_NANOS);
        when(executor.executeStrict(anyString())).thenReturn(List.of(row));

        assertFalse(GreptimeTableRetention.TRACES.isWindowExpired(executorProvider, 1L));
    }

    @Test
    void unavailableExecutorCannotClaimExpiry() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenThrow(new IllegalStateException("storage unavailable"));

        assertFalse(GreptimeTableRetention.TRACES.isWindowExpired(executorProvider, 1L));
        assertFalse(GreptimeTableRetention.TRACES.isWindowExpired(null, 1L));
    }

    @Test
    void ambiguousTableOverrideCannotConfirmExpiryFromTheDatabaseDefault() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of(Map.of(
                "database_options", "'ttl'='1h'",
                "physical_options", "compression_type=zstd ttl=forever",
                "now_ns", NOW_NANOS)));

        assertFalse(GreptimeTableRetention.TRACES.isWindowExpired(executorProvider, 1L));
    }

    @Test
    void unknownTtlCannotClaimExpiry() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of(Map.of(
                "database_options", "",
                "physical_options", "write_buffer_size=8MiB ttl=unknown",
                "now_ns", NOW_NANOS)));

        assertFalse(GreptimeTableRetention.TRACES.isWindowExpired(executorProvider, 1L));
    }
}
