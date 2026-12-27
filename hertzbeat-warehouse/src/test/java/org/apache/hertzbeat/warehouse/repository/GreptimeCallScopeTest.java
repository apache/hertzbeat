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
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class GreptimeCallScopeTest {
    @Test
    void historyIsProbedOnceWithOnlyReferencesOnTheBuildSide() {
        var queries = new ArrayList<String>();
        var result = GreptimeCallScope.read("shop", 1000, 2000, sql -> {
            queries.add(sql);
            return List.of();
        }, GreptimeCallScope::outsideTraces);

        assertEquals(Set.of(), result);
        assertEquals(2, queries.size());
        assertEquals(queries.getFirst(), queries.getLast());
        String probe = queries.getFirst();
        assertTrue(probe.contains("SELECT producer_trace FROM message_refs"));
        assertTrue(probe.contains("SELECT DISTINCT trace_id FROM referenced"));
        assertTrue(probe.contains("RIGHT SEMI JOIN (SELECT trace_id,timestamp FROM hertzbeat_otlp_traces"));
        assertTrue(probe.contains("NOT (timestamp BETWEEN to_timestamp_millis(1000) AND to_timestamp_millis(2000))"));
        assertFalse(probe.contains("trace_id IN (SELECT"));
        assertFalse(probe.contains("FROM candidates"));
        assertFalse(probe.contains("AS outside_trace_id"));
    }

    @Test
    void matchingHistoryMustBeVerifiedInTheWorkspace() {
        var queries = new ArrayList<String>();
        var result = GreptimeCallScope.read("shop", 1000, 2000, sql -> {
            queries.add(sql);
            return sql.contains("AS history_first_ms") ? bounds() : List.of();
        }, GreptimeCallScope::outsideTraces);
        assertEquals(Set.of(), result);
        assertEquals(4, queries.size());
        assertEquals(queries.get(0), queries.get(2));
        assertEquals(queries.get(1), queries.get(3));
        String check = queries.get(1);
        assertTrue(check.contains("AS outside_trace_id"));
        assertTrue(check.contains("WHERE " + GreptimeServiceSpans.tenant("shop") + " AND timestamp BETWEEN to_timestamp_millis(899) AND to_timestamp_millis(2101)"));
        assertTrue(check.contains("RIGHT SEMI JOIN"));
        assertTrue(check.contains("GROUP BY h.trace_id LIMIT 257"));
    }

    @Test
    void invalidProbeCannotDisableHistoricalReads() {
        assertThrows(IllegalStateException.class, () -> GreptimeCallScope.read("shop", 1000, 2000,
                sql -> List.of(Map.of("history_first_ms", 999, "history_last_ms", 998)), GreptimeCallScope::outsideTraces));
        assertThrows(IllegalStateException.class, () -> GreptimeCallScope.read("shop", 1000, 2000,
                sql -> List.of(bounds().getFirst(), bounds().getFirst()), GreptimeCallScope::outsideTraces));
    }

    private static Function<String, List<Map<String, Object>>> history(Supplier<List<Map<String, Object>>> verified) {
        return sql -> sql.contains("AS history_first_ms") ? bounds() : verified.get();
    }

    private static List<Map<String, Object>> bounds() {
        return List.of(Map.of("history_first_ms", 900L, "history_last_ms", 2100L));
    }

    @Test
    void mapInputsResolveStampedRowsAndRetainOneRankedObservationPerSpan() {
        String sql = GreptimeCallScope.read("shop", 1000, 2000, ignored -> List.of(), scope -> scope.spans());
        assertTrue(sql.contains("ROW_NUMBER() OVER (PARTITION BY trace_id,span_id ORDER BY timestamp_end DESC NULLS LAST, timestamp, service_name, span_name)"));
        assertTrue(sql.contains("WHERE span_rank = 1"));
        assertFalse(sql.contains("DISTINCT ON ("));
        String predicate = GreptimeServiceSpans.tenant("shop") + " AND (timestamp BETWEEN to_timestamp_millis(1000) AND to_timestamp_millis(2000))";
        assertTrue(sql.contains(predicate + " AND NOT (json_get_string(span_attributes,"));
        assertTrue(sql.contains(predicate + " AND (json_get_string(span_attributes,"));
        assertTrue(sql.contains("hertzbeat.normalization.integration.input_hash"));
        assertTrue(sql.contains("_dd.base_service"));
        assertTrue(sql.contains("_dd.svc_src"));
        assertTrue(sql.contains("COUNT(sdk_hash) OVER compatible"));
    }

    @Test
    void lateCrossWindowSpanDiscardsIncompleteAggregation() {
        var reads = new AtomicInteger();
        var attempts = new ArrayList<Set<String>>();
        var result = GreptimeCallScope.read("shop", 1, 2, history(() -> reads.getAndIncrement() == 0
                ? List.of() : List.of(match("later", 0, 0))), scope -> {
                    attempts.add(scope.outsideTraces());
                    return scope.outsideTraces();
                });
        assertEquals(2, attempts.size());
        assertEquals(Set.of(), attempts.getFirst());
        assertEquals(Set.of("later"), result);
        assertEquals(result, attempts.getLast());
        assertEquals(3, reads.get());
    }

    @Test
    void backfillForAnAlreadyKnownTraceWidensAndRetriesTheRead() {
        var reads = new AtomicInteger();
        var attempts = new ArrayList<String>();
        GreptimeCallScope.read("shop", 1000, 2000,
                history(() -> List.of(match("same", reads.getAndIncrement() == 0 ? 920 : 840, 2130))), scope -> {
                    attempts.add(scope.spans());
                    return scope;
                });
        assertEquals(3, reads.get());
        assertEquals(2, attempts.size());
        assertTrue(attempts.getFirst().contains("timestamp BETWEEN to_timestamp_millis(919) AND to_timestamp_millis(2131)"));
        assertTrue(attempts.getLast().contains("timestamp BETWEEN to_timestamp_millis(839) AND to_timestamp_millis(2131)"));
    }

    @Test
    void invalidDiscoveryBoundsCannotSilentlyDropParents() {
        assertThrows(IllegalStateException.class, () -> GreptimeCallScope.read("shop", 1000, 2000,
                history(() -> List.of(match("same", 900, 800))), GreptimeCallScope::outsideTraces));
        assertThrows(IllegalStateException.class, () -> GreptimeCallScope.read("shop", 1000, 2000,
                history(() -> List.of(Map.of("outside_trace_id", "missing-time"))), GreptimeCallScope::outsideTraces));
    }

    private static Map<String, Object> match(String trace, long first, long last) {
        return Map.of("outside_trace_id", trace, "outside_first_ms", first, "outside_last_ms", last);
    }

    @Test
    void excessCandidatesUseTheCompleteQuery() {
        var ids = IntStream.range(0, 257).mapToObj(i -> match("trace-" + i, 3, 5)).toList();
        var reads = new AtomicInteger();
        assertNull(GreptimeCallScope.read("shop", 1, 2, history(() -> {
            reads.incrementAndGet();
            return ids;
        }), GreptimeCallScope::outsideTraces));
        assertEquals(1, reads.get());
    }

    @Test
    void completeReadStillBuildsOnReferencesWhenIndividualIdsCannotBeInlined() {
        var scope = GreptimeCallScope.general("shop", 1000L, 2000L);
        String sql = scope.spans() + scope.reported();
        assertFalse(sql.contains("trace_id IN (SELECT"));
        assertTrue(sql.contains("SELECT producer_trace AS trace_id FROM message_refs"));
        assertEquals(2, sql.split("RIGHT SEMI JOIN hertzbeat_otlp_traces", -1).length - 1);
        assertTrue(sql.contains(GreptimeServiceSpans.tenant("shop")));
        assertFalse(sql.contains("LIMIT 257"));
    }

    @Test
    void continuingBackfillUsesTheCompleteQuery() {
        var ids = new AtomicInteger();
        assertNull(GreptimeCallScope.read("shop", 1, 2,
                history(() -> List.of(match("new-" + ids.incrementAndGet(), 0, 0))), GreptimeCallScope::outsideTraces));
        assertEquals(3, ids.get());
    }

    @Test
    void failedRecheckCannotReturnAnUnverifiedPage() {
        var probes = new AtomicInteger();
        var failure = assertThrows(IllegalStateException.class, () -> GreptimeCallScope.read("shop", 1, 2, sql -> {
            if (probes.incrementAndGet() == 2) {
                throw new IllegalStateException("query budget exhausted");
            }
            return List.of();
        }, GreptimeCallScope::outsideTraces));
        assertEquals("query budget exhausted", failure.getMessage());
    }

    @Test
    void malformedDiscoveryCannotBecomeAnEmptyMap() {
        assertThrows(IllegalStateException.class, () -> GreptimeCallScope.read("shop", 1, 2,
                sql -> List.of(Map.of("unexpected", "value")), GreptimeCallScope::outsideTraces));
    }
}
