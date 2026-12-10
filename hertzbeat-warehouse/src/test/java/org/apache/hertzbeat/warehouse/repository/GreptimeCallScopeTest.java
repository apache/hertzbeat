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

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class GreptimeCallScopeTest {
    private final GreptimeServiceSpans complete = new GreptimeServiceSpans("shop", 1, 2, "");

    @Test
    void lateCrossWindowSpanDiscardsIncompleteAggregation() {
        var reads = new AtomicInteger();
        var attempts = new ArrayList<Set<String>>();
        var result = GreptimeCallScope.read(complete, sql -> reads.getAndIncrement() == 0
                ? List.of() : List.of(Map.of("outside_trace_id", "later")), scope -> {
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
    void excessCandidatesUseTheCompleteQuery() {
        var ids = IntStream.range(0, 257).mapToObj(i -> Map.<String, Object>of("outside_trace_id", "trace-" + i)).toList();
        var reads = new AtomicInteger();
        assertNull(GreptimeCallScope.read(complete, sql -> {
            reads.incrementAndGet();
            return ids;
        }, GreptimeServiceSpans::outsideTraces));
        assertEquals(1, reads.get());
    }

    @Test
    void continuingBackfillUsesTheCompleteQuery() {
        var ids = new AtomicInteger();
        assertNull(GreptimeCallScope.read(complete, sql ->
                List.of(Map.of("outside_trace_id", "new-" + ids.incrementAndGet())), GreptimeServiceSpans::outsideTraces));
        assertEquals(3, ids.get());
    }

    @Test
    void malformedDiscoveryCannotBecomeAnEmptyMap() {
        assertThrows(IllegalStateException.class, () -> GreptimeCallScope.read(complete,
                sql -> List.of(Map.of("unexpected", "value")), GreptimeServiceSpans::outsideTraces));
    }
}
