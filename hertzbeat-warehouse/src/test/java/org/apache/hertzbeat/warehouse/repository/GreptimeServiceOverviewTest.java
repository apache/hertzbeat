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
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.sql.DriverManager;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySource;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;

class GreptimeServiceOverviewTest {

    private static final long START = 1_798_275_240_000L;
    private static final long END = START + 1_800_000L - 1;
    private final List<String> statements = new ArrayList<>();
    private final GreptimeSqlQueryExecutor sql = mock(GreptimeSqlQueryExecutor.class);

    private GreptimeTraceQueryRepository repository() {
        var beans = new DefaultListableBeanFactory();
        beans.registerSingleton("sql", sql);
        return new GreptimeTraceQueryRepository(beans.getBeanProvider(GreptimeSqlQueryExecutor.class), null, null);
    }

    @Test
    void overviewUsesTheComputedGraphButDoesNotReadItForFocusedInvestigation() {
        when(sql.executeStrict(anyString())).thenAnswer(invocation -> {
            String query = invocation.getArgument(0);
            statements.add(query);
            return answer(query);
        });
        var repository = repository();
        var page = repository.serviceGraphPage(START, END, null, "shop", null, true, "");
        assertEquals(5L, page.rows().getFirst().get("request_count"));
        assertEquals(1, statements.stream().filter(q -> q.contains("FROM greptime_private.semantic_relationships")).count());
        statements.clear();
        var focus = new TraceQueryRepository.ServiceGraphFocus("checkout", "commerce", "downstream", 2);
        repository.serviceGraphPage(START, END, "prod", "shop", focus, true, "");
        assertFalse(statements.stream().anyMatch(q -> q.contains("semantic_relationships")));
        assertTrue(statements.stream().anyMatch(q -> q.contains("outbound_neighbors")));
    }

    @Test
    void qualifiedGraphAddsOnlyTheUncoveredPopulationAndCallerOnlyFailures() {
        var inferred = new HashMap<>(nativeCall());
        inferred.put("confidence", 0.5D);
        inferred.put("requests", 97L);
        var rows = GreptimeServiceOverview.qualify(List.of(nativeCall(), inferred), List.of(evidence())).orElseThrow();
        assertEquals(1, rows.size());
        var edge = rows.getFirst();
        assertEquals(5L, edge.get("request_count"));
        assertEquals(3L, edge.get("error_count"));
        assertEquals(5L, edge.get("duration_count"));
        assertEquals(25_000_000L, edge.get("duration_sum_nano"));
        assertEquals(5D, edge.get("latency_avg_ms"));
        assertEquals("caller-error", edge.get("sample_span_id"));
    }

    @Test
    void neverSpreadsOneServiceNameAggregateAcrossDistinctDeployments() {
        var other = new HashMap<>(evidence());
        other.put("source_namespace", "unrelated");
        assertTrue(GreptimeServiceOverview.qualify(List.of(nativeCall()), List.of(evidence(), other)).isEmpty());
        assertTrue(GreptimeServiceOverview.qualify(List.of(), List.of(evidence())).isEmpty());
        assertTrue(GreptimeServiceOverview.qualify(List.of(nativeCall(), nativeCall()), List.of(evidence())).isEmpty());
        for (var change : Map.of("requests", 4L, "durations", 1L, "errors", 4L, "seconds", Double.NaN).entrySet()) {
            var unmatched = new HashMap<>(nativeCall());
            unmatched.put(change.getKey(), change.getValue());
            assertTrue(GreptimeServiceOverview.qualify(List.of(unmatched), List.of(evidence())).isEmpty());
        }
    }

    @Test
    void onlyCompleteMinutesUseNativeCallsAndBothSidesOfTheWindowRemainScoped() {
        var input = new GreptimeMapWindow("team'a", START + 987, END - 543);
        var request = new GreptimeServiceOverview.Request(input, "a'b", true, "", null);
        String graph = request.graphSql();
        assertTrue(graph.contains("observed_at >= to_timestamp_millis(" + (START + 60_000) + ")"));
        assertTrue(graph.contains("observed_at < to_timestamp_millis(" + (END + 1 - 60_000) + ")"));
        assertTrue(graph.contains("unmatched_count IS NOT NULL"));
        assertTrue(graph.contains("confidence=1.0"));
        for (String scoped : List.of(request.callsSql(true), request.peersSql())) {
            assertTrue(scoped.contains(GreptimeServiceSpans.tenant("team'a")));
            assertTrue(scoped.contains(input.window()));
            assertTrue(scoped.contains("'a''b'"));
        }
        input.eligibleCalls(q -> {
            assertTrue(q.contains("timestamp >= to_timestamp_millis(" + (START - 240_000L) + ")"));
            assertTrue(q.contains("timestamp < to_timestamp_millis(" + (END + 1 + 3_540_000L) + ")"));
            assertTrue(q.contains("NOT COALESCE(" + GreptimeServiceSpans.tenant("team'a")));
            return List.of(eligible());
        }, true, false);
    }

    @Test
    void usesOriginalScopedReaderForDuplicatesMessagingOrUntrustedSources() {
        for (String key : List.of("foreign_count", "unique_count", "complex_count", "extra_table", "missing_capability")) {
            var overview = new GreptimeServiceOverview(q -> {
                assertFalse(q.contains("FROM greptime_private.semantic_relationships"));
                if (q.contains("information_schema.tables") && "missing_capability".equals(key)) {
                    return List.of();
                }
                if (q.contains("table_semantics") && "extra_table".equals(key)) {
                    return List.of(source(), source());
                }
                if (q.contains("AS scan_count")) {
                    var input = new HashMap<>(eligible());
                    input.put(key, 1L);
                    return List.of(input);
                }
                return answer(q);
            });
            assertSame(PRECISE, overview.read(request(), scope -> PRECISE));
        }
    }

    @Test
    void foreignBackfillOrNewTraceTableInvalidatesTheCompletedRead() {
        for (String guard : List.of("AS scan_count", "table_semantics")) {
            var checks = new AtomicInteger();
            var overview = new GreptimeServiceOverview(q -> {
                if (q.contains(guard) && checks.incrementAndGet() == 2) {
                    if (guard.equals("table_semantics")) {
                        return List.of(source(), source());
                    }
                    var changed = new HashMap<>(eligible());
                    changed.put("foreign_count", 1L);
                    return List.of(changed);
                }
                return answer(q);
            });
            assertSame(PRECISE, overview.read(request(), scope -> PRECISE));
            assertEquals(2, checks.get());
        }
    }

    @Test
    void countsPhysicalParentsBeforeRankingTheFirstExpandedPage() throws Exception {
        checkHistoricalBudget(false);
    }

    @Test
    void rechecksTheExpandedBudgetWhenAnotherParentBackfillsTheSameTrace() throws Exception {
        checkHistoricalBudget(true);
    }

    private void checkHistoricalBudget(boolean backfill) throws Exception {
        // Run the actual admission SQL. The unrelated trace is inside the wider time range,
        // but only the two rows of the referenced trace belong to the expanded input.
        try (var db = DriverManager.getConnection("jdbc:duckdb:"); var fixture = db.createStatement()) {
            fixture.execute("CREATE MACRO to_timestamp_millis(t) AS t");
            fixture.execute("CREATE VIEW hertzbeat_otlp_traces AS "
                    + "SELECT 1500 AS timestamp, 'linked' AS trace_id FROM range(249999) "
                    + "UNION ALL VALUES (900,'linked'),(800,'linked'),(950,'unrelated')");
            var first = new AtomicInteger(backfill ? 900 : 800);
            var checks = new AtomicInteger();
            var joins = new AtomicInteger();
            when(sql.executeStrict(anyString())).thenAnswer(invocation -> {
                String q = invocation.getArgument(0);
                if (q.contains("AS over_budget")) {
                    checks.incrementAndGet();
                    try (var overflow = fixture.executeQuery(q)) {
                        return overflow.next() ? List.of(Map.of("over_budget", 1)) : List.of();
                    }
                }
                if (q.contains("AS history_first_ms")) {
                    return List.of(Map.of("history_first_ms", first.get(), "history_last_ms", 900));
                }
                if (q.contains("AS outside_trace_id")) {
                    return List.of(Map.of("outside_trace_id", "linked", "outside_first_ms", first.getAndSet(800), "outside_last_ms", 900));
                }
                if (q.contains("AS span_rank")) {
                    joins.incrementAndGet();
                }
                return List.of();
            });
            var reader = repository();
            assertThrows(TelemetryStorageUnavailableException.class, () ->
                    reader.serviceGraphPage(1000, 2000, null, "shop", null, true, ""));
            assertEquals(backfill ? 3 : 2, checks.get());
            // Exactly 250,000 rows may run both direct and peer queries. A 250,001st must run neither.
            assertEquals(backfill ? 2 : 0, joins.get());
        }
    }

    @Test
    void costLimitAndFailedGraphNeverIssueAnExpensiveRetryOrReturnAnEmptySuccess() {
        for (String failure : List.of("AS over_budget", "AS scan_count", "FROM greptime_private.semantic_relationships")) {
            var overview = new GreptimeServiceOverview(q -> {
                if (!q.contains(failure)) {
                    return answer(q);
                }
                if (failure.contains("over_budget")) {
                    assertTrue(q.contains("LIMIT 1 OFFSET 250000"));
                    return List.of(Map.of("over_budget", 1));
                }
                if (failure.contains("scan_count")) {
                    return List.of(Map.of("scan_count", 250_001L));
                }
                throw new TelemetryStorageUnavailableException();
            });
            assertThrows(TelemetryStorageUnavailableException.class, () -> overview.read(request(), scope -> fail("Unexpected retry")));
        }
    }

    @Test
    void checksReferencedHistoryBeforeRankingTheCompleteFallback() {
        var checks = new AtomicInteger();
        when(sql.executeStrict(anyString())).thenAnswer(invocation -> {
            String q = invocation.getArgument(0);
            if (q.contains("AS over_budget")) {
                if (checks.incrementAndGet() == 1) {
                    return List.of();
                }
                assertTrue(q.contains("SELECT producer_trace FROM message_refs"));
                assertTrue(q.contains("UNION ALL SELECT 1 AS over_budget"));
                assertTrue(q.endsWith("LIMIT 1 OFFSET 250000"));
                return List.of(Map.of("over_budget", 1));
            }
            if (q.contains("AS history_first_ms")) {
                return List.of(Map.of("history_first_ms", 900, "history_last_ms", 900));
            }
            if (q.contains("AS outside_trace_id")) {
                // Too many historical traces to inline. Admission still applies to the complete read.
                return IntStream.range(0, 257).mapToObj(i -> Map.<String, Object>of(
                        "outside_trace_id", "trace-" + i, "outside_first_ms", 900, "outside_last_ms", 900)).toList();
            }
            return fail("Unexpected aggregate");
        });
        var reader = repository();
        assertThrows(TelemetryStorageUnavailableException.class, () ->
                reader.queryTraceServiceGraphRows(100, 1000L, 2000L, null, "shop", List.of(), true));
        assertEquals(2, checks.get());
    }

    @Test
    void anOmittedTimeRangeCannotBypassAdmission() {
        when(sql.executeStrict(anyString())).thenAnswer(invocation -> {
            String query = invocation.getArgument(0);
            assertTrue(query.contains("AS over_budget"));
            assertTrue(query.contains("WHERE true LIMIT 1 OFFSET 250000"));
            return List.of(Map.of("over_budget", 1));
        });
        var repository = repository();
        assertThrows(TelemetryStorageUnavailableException.class, () ->
                repository.queryTraceServiceGraphRows(1501, null, null, null, "shop", List.of(), true));
    }

    @Test
    void rejectsUnscopedRequestsAndMismatchedInternalRouteBeforeExecutingSql() {
        assertThrows(IllegalArgumentException.class, () -> new GreptimeMapWindow(" ", START, END));
        var route = new TelemetrySourceContext.Route(TelemetrySource.SELF, "hb_internal", "other");
        assertThrows(TelemetryStorageUnavailableException.class, () -> TelemetrySourceContext.call(route,
                () -> repository().serviceGraphPage(START, END, null, "shop", null, false, "")));
    }

    @Test
    void concurrentRefreshesShareOnlyTheirInFlightReadAndRecoverAfterErrors() throws Exception {
        var reads = new GreptimeMapReads<String, String>();
        var entered = new CountDownLatch(1);
        var resume = new CountDownLatch(1);
        var first = new FutureTask<>(() -> reads.read("same", () -> {
            entered.countDown();
            try {
                assertTrue(resume.await(5, TimeUnit.SECONDS));
            } catch (InterruptedException error) {
                throw new AssertionError(error);
            }
            return "initial";
        }));
        Thread.startVirtualThread(first);
        try {
            assertTrue(entered.await(5, TimeUnit.SECONDS));
            var second = new FutureTask<>(() -> reads.read("same", () -> fail("Duplicate query")));
            Thread waiter = Thread.startVirtualThread(second);
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
            while (waiter.getState() != Thread.State.TIMED_WAITING && System.nanoTime() < deadline) {
                Thread.yield();
            }
            resume.countDown();
            assertEquals("initial", first.get(5, TimeUnit.SECONDS));
            assertEquals("initial", second.get(5, TimeUnit.SECONDS));
        } finally {
            resume.countDown();
        }
        assertThrows(TelemetryStorageUnavailableException.class, () -> reads.read("same", () -> {
            throw new TelemetryStorageUnavailableException();
        }));
        assertEquals("refreshed", reads.read("same", () -> "refreshed"));
    }

    private static final ServiceGraphPage PRECISE = new ServiceGraphPage(List.of(), "precise");

    private static GreptimeServiceOverview.Request request() {
        return new GreptimeServiceOverview.Request(new GreptimeMapWindow("shop", START, END), null, true, "", null);
    }

    private static Map<String, Object> source() {
        return Map.of("table_name", "hertzbeat_otlp_traces", "service_id", "service_name", "table_schema", "public", "active_schema", "public");
    }

    private static Map<String, Object> eligible() {
        return Map.of("scan_count", 10L, "scoped_count", 10L, "unique_count", 10L, "complex_count", 0L, "foreign_count", 0L);
    }

    private static Map<String, Object> nativeCall() {
        return Map.of("src_id", "cart", "dst_id", "payment", "confidence", 1D, "requests", 3L,
                "errors", 2L, "durations", 3L, "seconds", 0.015D);
    }

    private static Map<String, Object> evidence() {
        return Map.of("source_service_name", "cart", "target_service_name", "payment", "paired_count", 3L,
                "extra_count", 2L, "extra_errors", 1L, "extra_durations", 2L, "extra_nanos", 10_000_000L,
                "sample_span_id", "caller-error");
    }

    private static List<Map<String, Object>> answer(String q) {
        if (q.contains("AS scan_count")) {
            return List.of(eligible());
        }
        if (q.contains("information_schema.table_semantics")) {
            return List.of(source());
        }
        if (q.contains("information_schema.tables")) {
            return List.of(Map.of("table_name", "semantic_relationships"));
        }
        if (q.contains("FROM greptime_private.semantic_relationships")) {
            return List.of(nativeCall());
        }
        if (q.contains("AS paired_count")) {
            return List.of(evidence());
        }
        return List.of();
    }
}
