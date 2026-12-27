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
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.InvestigationQueryRepository.LogQuery;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class GreptimeLogResourceContextTest {
    private static final String A = "1111111111111111";
    private static final String B = "2222222222222222";
    private static final String C = "3333333333333333";

    @Test
    void selectedRowReadsNativeNestedResourceKeysAndWithholdsConflictingValues() {
        var executor = mock(GreptimeSqlQueryExecutor.class);
        var reader = new GreptimeLogResourceContext(executor, mock(), mock());
        var query = new LogQuery("default", "record", 1000, 2000);
        var resource = Map.of("host", Map.of("id", "host-1", "name", "node"), "container", Map.of("id", "box"),
                "host.name", "other", "session", Map.of("id", "session-1"));
        when(executor.executeStrict(anyString())).thenReturn(List.of(Map.of("hertzbeat_workspace_id", "default",
                "log_record_uid", "record", "resource_attributes", resource, "log_attributes", Map.of("host.id", "ignored"))));
        var keys = reader.selected(query).orElseThrow();
        assertEquals("host-1", keys.hostId());
        assertNull(keys.hostName());
        assertEquals("box", keys.containerId());
        assertEquals("session-1", keys.sessionId());
    }

    @Test
    void resolvesOnlyTheSelectedSpansAncestors() {
        var rows = List.of(node(B, A, ""), node(C, A, "unrelated"), node(A, "", "observed"));
        assertEquals("observed", GreptimeLogResourceContext.ancestorSession(rows, B));
        assertNull(GreptimeLogResourceContext.ancestorSession(rows, C));
        assertNull(GreptimeLogResourceContext.ancestorSession(rows, "4444444444444444"));
    }

    @Test
    void ambiguousParentsCyclesAndNonscalarIdsCannotResolveSessions() {
        assertNull(GreptimeLogResourceContext.ancestorSession(List.of(node(B, A, ""), node(A, "", "x"), node(A, "", "x")), B));
        assertNull(GreptimeLogResourceContext.ancestorSession(List.of(node(B, A, ""), node(A, B, "x")), B));
        assertNull(GreptimeLogResourceContext.ancestorSession(List.of(node(A, "", 123)), A));
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void reportsUnavailableAtScanLimit(boolean firstPageValid) {
        var executor = mock(GreptimeSqlQueryExecutor.class);
        var destinations = mock(GreptimeInvestigationQueryRepository.class);
        var reader = new GreptimeLogResourceContext(executor, destinations, mock());
        var query = new LogQuery("default", "record", 1000, 2000);
        var keys = new GreptimeLogResourceContext.Keys(null, null, null, "session-a", true, null, null);
        var calls = new AtomicInteger();
        when(executor.executeStrict(anyString())).thenAnswer(ignored -> {
            int page = calls.getAndIncrement();
            if (page >= 4) throw new AssertionError("Unexpected fifth candidate scan");
            return IntStream.rangeClosed(1, 51)
                    .mapToObj(i -> Map.<String, Object>of("trace_id", "%032x".formatted(1 + page),
                            "span_id", "%016x".formatted(i), "nanos", 1_500_000_000L)).toList();
        });
        when(destinations.traceDestinations(any(), any(), any())).thenAnswer(call -> {
            Map<String, Set<String>> requested = call.getArgument(1);
            return firstPageValid && calls.get() == 1 ? requested : Map.of();
        });
        var error = assertThrows(IllegalStateException.class, () -> reader.browserSession(query, keys));
        assertEquals("Browser activity destination scan limit exceeded", error.getMessage());
        assertEquals(4, calls.get());
    }

    private static Map<String, Object> node(String id, String parent, Object session) {
        return Map.of("span_id", id, "parent_span_id", parent, "session_ids", "".equals(session) ? List.of() : List.of(session));
    }
}
