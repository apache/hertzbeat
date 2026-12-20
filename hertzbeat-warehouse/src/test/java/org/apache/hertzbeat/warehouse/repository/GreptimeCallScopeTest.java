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
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class GreptimeCallScopeTest {
    @Test
    void lateCrossWindowSpanDiscardsIncompleteAggregation() {
        var reads = new AtomicInteger();
        var attempts = new ArrayList<Set<String>>();
        var result = GreptimeCallScope.read("shop", 1, 2, sql -> reads.getAndIncrement() == 0
                ? List.of() : List.of(match("later", 0, 0)), scope -> {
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
                sql -> List.of(match("same", reads.getAndIncrement() == 0 ? 920 : 840, 2130)), scope -> {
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
                sql -> List.of(match("same", 900, 800)), GreptimeCallScope::outsideTraces));
        assertThrows(IllegalStateException.class, () -> GreptimeCallScope.read("shop", 1000, 2000,
                sql -> List.of(Map.of("outside_trace_id", "missing-time")), GreptimeCallScope::outsideTraces));
    }

    private static Map<String, Object> match(String trace, long first, long last) {
        return Map.of("outside_trace_id", trace, "outside_first_ms", first, "outside_last_ms", last);
    }

    @Test
    void excessCandidatesUseTheCompleteQuery() {
        var ids = IntStream.range(0, 257).mapToObj(i -> match("trace-" + i, 3, 5)).toList();
        var reads = new AtomicInteger();
        assertNull(GreptimeCallScope.read("shop", 1, 2, sql -> {
            reads.incrementAndGet();
            return ids;
        }, GreptimeCallScope::outsideTraces));
        assertEquals(1, reads.get());
    }

    @Test
    void continuingBackfillUsesTheCompleteQuery() {
        var ids = new AtomicInteger();
        assertNull(GreptimeCallScope.read("shop", 1, 2, sql ->
                List.of(match("new-" + ids.incrementAndGet(), 0, 0)), GreptimeCallScope::outsideTraces));
        assertEquals(3, ids.get());
    }

    @Test
    void malformedDiscoveryCannotBecomeAnEmptyMap() {
        assertThrows(IllegalStateException.class, () -> GreptimeCallScope.read("shop", 1, 2,
                sql -> List.of(Map.of("unexpected", "value")), GreptimeCallScope::outsideTraces));
    }
}
