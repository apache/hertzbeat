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
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.SemanticGraphQueryRepository.EntityKey;
import org.apache.hertzbeat.warehouse.repository.SemanticGraphQueryRepository.RelationshipQuery;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

@ExtendWith(MockitoExtension.class)
class GreptimeSemanticGraphQueryRepositoryTest {

    private static final long NOW = 1_770_000_000_000L;

    @Mock
    private ObjectProvider<GreptimeSqlQueryExecutor> executorProvider;

    @Mock
    private GreptimeSqlQueryExecutor executor;

    private GreptimeSemanticGraphQueryRepository repository;

    @BeforeEach
    void setUp() {
        repository = new GreptimeSemanticGraphQueryRepository(
                executorProvider,
                Clock.fixed(Instant.ofEpochMilli(NOW), ZoneOffset.UTC),
                Duration.ofMinutes(10));
    }

    @Test
    void readsOnlyBoundedAdjacentRelationshipsAndEscapesEntityValues() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        var table = List.of(Map.<String, Object>of("table_name", "hertzbeat_otlp_traces", "service_id", "service_name",
                "table_schema", "public", "active_schema", "public"));
        var owned = List.of(Map.<String, Object>of("scan_count", 84L, "owned_count", 84L));
        when(executor.executeStrict(anyString()))
                .thenReturn(List.of(Map.of("table_name", "semantic_relationships")))
                .thenReturn(table).thenReturn(List.of()).thenReturn(owned)
                .thenReturn(List.of(Map.ofEntries(
                        Map.entry("observed_at", "2026-02-02T02:40:00Z"),
                        Map.entry("src_type", "service"),
                        Map.entry("src_id", "check'out"),
                        Map.entry("dst_type", "service"),
                        Map.entry("dst_id", "payment"),
                        Map.entry("rel_type", "calls"),
                        Map.entry("provenance", "trace"),
                        Map.entry("confidence", 1.0D),
                        Map.entry("request_count", 42L),
                        Map.entry("error_count", 2L),
                        Map.entry("duration_sum", 12.5D),
                        Map.entry("duration_count", 42L))))
                .thenReturn(table).thenReturn(List.of()).thenReturn(owned);

        var result = repository.queryRelationships(new RelationshipQuery("team-a",
                Set.of(new EntityKey("service", "check'out")), NOW - 900_000L, NOW, 64));

        assertTrue(result.available());
        assertEquals(1, result.relationships().size());
        assertEquals("payment", result.relationships().getFirst().target().id());
        assertEquals(42L, result.relationships().getFirst().requestCount());

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(executor, times(8)).executeStrict(sql.capture());
        assertTrue(sql.getAllValues().get(1).contains("entity_declarations IS NOT NULL"));
        assertTrue(sql.getAllValues().get(2).contains("FROM information_schema.tables"));
        assertTrue(sql.getAllValues().get(2).contains("semantic_relationships_declared"));
        assertTrue(sql.getAllValues().get(3).contains(GreptimeServiceSpans.tenant("team-a")));
        assertEquals(sql.getAllValues().subList(1, 4), sql.getAllValues().subList(5, 8));
        String relationshipSql = sql.getAllValues().get(4);
        assertTrue(relationshipSql.contains("observed_at >= to_timestamp_millis(" + (NOW - 900_000L) + ")"));
        assertTrue(relationshipSql.contains("observed_at < to_timestamp_millis(" + NOW + ")"));
        assertTrue(relationshipSql.contains("src_id = 'check''out'"));
        assertTrue(relationshipSql.contains("dst_id = 'check''out'"));
        assertTrue(relationshipSql.endsWith("ORDER BY observed_at DESC LIMIT 64"));
    }

    @Test
    void rejectsSameNameDeclaredEdgesEvenWhenOnlyLocalTracesHaveSemanticOptions() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        var graphReads = new AtomicInteger();
        var declared = new AtomicInteger();
        when(executor.executeStrict(anyString())).thenAnswer(call -> {
            String sql = call.getArgument(0);
            if (sql.contains("information_schema.tables")) {
                if (sql.contains("semantic_relationships_declared")) {
                    assertTrue(sql.contains("table_schema = 'greptime_private'"));
                    return declared.decrementAndGet() <= 0
                            ? List.of(Map.of("table_name", "semantic_relationships_declared")) : List.of();
                }
                return List.of(Map.of("table_name", "semantic_relationships"));
            }
            if (sql.contains("information_schema.table_semantics")) {
                // GreptimeDB 1.3.2 does not list the TTL-only declaration table here.
                return List.of(Map.of("table_name", "hertzbeat_otlp_traces", "service_id", "service_name",
                        "table_schema", "public", "active_schema", "public"));
            }
            if (sql.contains("AS owned_count")) {
                return List.of(Map.of("scan_count", 2L, "owned_count", 2L));
            }
            assertTrue(sql.contains("FROM greptime_private.semantic_relationships"));
            graphReads.incrementAndGet();
            return List.of(Map.of("observed_at", NOW - 60_000L, "src_type", "service", "src_id", "checkout",
                    "dst_type", "service", "dst_id", "payment", "rel_type", "calls", "provenance", "trace",
                    "confidence", 1.0D, "request_count", 42L));
        });
        var query = new RelationshipQuery("team-a",
                Set.of(new EntityKey("service", "checkout"), new EntityKey("service", "payment")), NOW - 900_000L, NOW, 32);
        for (int appearsAt : List.of(1, 2)) {
            declared.set(appearsAt);
            var result = repository.queryRelationships(query);
            assertFalse(result.available());
            assertTrue(result.relationships().isEmpty());
            assertEquals(appearsAt - 1, graphReads.get());
        }
    }

    @Test
    void rejectsSharedInputEvenWhenBothServiceNamesAreAccessible() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString()))
                .thenReturn(List.of(Map.of("table_name", "semantic_relationships")))
                .thenReturn(List.of(Map.of("table_name", "hertzbeat_otlp_traces", "service_id", "service_name",
                        "table_schema", "public", "active_schema", "public")))
                .thenReturn(List.of())
                .thenReturn(List.of(Map.of("scan_count", 3L, "owned_count", 2L)));
        var result = repository.queryRelationships(new RelationshipQuery("team-a",
                Set.of(new EntityKey("service", "checkout")), NOW - 900_000L, NOW, 32));
        assertFalse(result.available());
        assertTrue(result.relationships().isEmpty());
        verify(executor, times(4)).executeStrict(anyString());
    }

    @Test
    void cachesUnsupportedCapabilityWithoutQueryingTheComputedGraph() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of());
        RelationshipQuery query = new RelationshipQuery("team-a",
                Set.of(new EntityKey("service", "checkout")), NOW - 900_000L, NOW, 32);

        var first = repository.queryRelationships(query);
        var second = repository.queryRelationships(query);

        assertFalse(first.available());
        assertFalse(second.available());
        assertTrue(first.relationships().isEmpty());
        verify(executor, times(1)).executeStrict(anyString());
    }

    @Test
    void probesUnsupportedCapabilityOnlyOnceUnderConcurrentLoad() {
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        when(executor.executeStrict(anyString())).thenReturn(List.of());
        RelationshipQuery query = new RelationshipQuery("team-a",
                Set.of(new EntityKey("service", "checkout")), NOW - 900_000L, NOW, 32);

        IntStream.range(0, 32).parallel()
                .mapToObj(ignored -> repository.queryRelationships(query))
                .forEach(result -> assertFalse(result.available()));

        verify(executor, times(1)).executeStrict(anyString());
    }

    @Test
    void greptimeEnabledContextWiresTheRepositoryConstructor() {
        new ApplicationContextRunner()
                .withPropertyValues("warehouse.store.greptime.enabled=true")
                .withBean(GreptimeSqlQueryExecutor.class, () -> executor)
                .withBean(GreptimeSemanticGraphQueryRepository.class)
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    assertThat(context).hasSingleBean(GreptimeSemanticGraphQueryRepository.class);
                });
    }
}
