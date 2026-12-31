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

package org.apache.hertzbeat.common.observability.dto.log;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

class LogTransactionsTest {
    private static final LogTransactions.Request REQUEST = new LogTransactions.Request(1,
            LogFacets.Field.parse("attribute:order.id"), 20, "related-count-desc");

    @Test
    void boundsRankedExportsAtFiveHundredAndDetailPagesAtOneHundred() {
        assertEquals(500, new LogTransactions.Request(1, REQUEST.field(), 500, REQUEST.order()).limit());
        assertThrows(IllegalArgumentException.class, () -> new LogTransactions.Request(1, REQUEST.field(), 501, REQUEST.order()));
        assertThrows(IllegalArgumentException.class, () -> new LogTransactions.Detail("id", null,
                new LogSearchExpression.And(List.of()), 0, 101, "oldest"));
    }

    @Test
    void preservesExactStringIdentityAndRejectsInvalidBounds() {
        assertEquals("  id  ", new LogTransactions.Detail("  id  ", null,
                new LogSearchExpression.And(List.of()), 0, 20, "oldest").identity());
        for (String invalid : List.of("", "x".repeat(1025), "\ud800")) {
            assertThrows(IllegalArgumentException.class, () -> new LogTransactions.Detail(invalid, null,
                    new LogSearchExpression.And(List.of()), 0, 20, "oldest"));
        }
        assertThrows(IllegalArgumentException.class, () -> new LogTransactions.Detail("id", null,
                new LogSearchExpression.And(List.of()), Integer.MAX_VALUE, 1, "oldest"));
        for (String field : List.of("builtin:serviceName", "attribute:hertzbeat.entity.id", "resource:workspace_id")) {
            assertThrows(IllegalArgumentException.class, () -> new LogTransactions.Request(1, LogFacets.Field.parse(field), 20, "related-count-desc"));
        }
    }

    @Test
    void separatesTrustedScopeFromLiteralSeedWithoutWeakeningStructuredQuery() {
        var population = scope("w", null, Map.of("hertzbeat.entity.id", "42"));
        var seed = new LogComparison.Source(scope("w", "ERROR OR literal", Map.of("hertzbeat.entity.id", "42", "outcome", "failed")),
                new LogSearchExpression.And(List.of()), null);
        assertEquals("ERROR OR literal", new LogTransactions.Query(population, seed, REQUEST).seed().scope().search());
        assertThrows(IllegalArgumentException.class, () -> new LogTransactions.Query(population,
                new LogComparison.Source(scope("other", null, Map.of("hertzbeat.entity.id", "42")), new LogSearchExpression.And(List.of()), null), REQUEST));
        assertThrows(IllegalArgumentException.class, () -> new LogTransactions.Query(population,
                new LogComparison.Source(scope("w", null, Map.of()), new LogSearchExpression.And(List.of()), null), REQUEST));
    }

    @Test
    void distinguishesUnqualifiedFromSuccessfulEmptyDetailAndChecksPopulationCounters() {
        var window = new LogFacets.Window(1000, 2000);
        assertEquals(null, new LogTransactions.DetailResult(window, REQUEST.field(), "id", false, null, List.of(), 0, 20, "oldest").total());
        assertEquals(0L, new LogTransactions.DetailResult(window, REQUEST.field(), "id", true, 0L, List.of(), 0, 20, "oldest").total());
        assertThrows(IllegalArgumentException.class, () -> new LogTransactions.DetailResult(window, REQUEST.field(), "id", false, 0L, List.of(), 0, 20, "oldest"));
        assertThrows(IllegalArgumentException.class, () -> new LogTransactions.Result(window, REQUEST, 9, 4, 2, 2, 0, 0, false, List.of()));
    }

    @Test
    void accountsForBoundaryFreeSeedsAndDistinctInstancesWithTheSameBusinessKey() {
        var condition = new LogTransactions.Condition("open", new LogSearchExpression.And(List.of()));
        var request = new LogTransactions.Request(2, REQUEST.field(), 20, REQUEST.order(), condition, null);
        var window = new LogFacets.Window(1000, 2000);
        var first = new LogTransactions.Item("order", 1, 1, "1000000001", "1000000001", "0", null, new LogTransactions.Instance("a".repeat(64), true, false));
        var second = new LogTransactions.Item("order", 1, 1, "1000000002", "1000000002", "0", null, new LogTransactions.Instance("b".repeat(64), true, false));
        assertEquals(2, new LogTransactions.Result(window, request, 3, 3, 0, 0, 2, 2, false, List.of(first, second), 1L).transactionCount());
        assertThrows(IllegalArgumentException.class, () -> new LogTransactions.Result(window, request, 3, 3, 0, 0, 2, 2, false, List.of(first, first), 1L));
        assertThrows(IllegalArgumentException.class, () -> new LogTransactions.Result(window, request, 3, 3, 0, 0, 2, 2, false, List.of(first, second), 0L));
    }

    private static LogFacets.Scope scope(String workspace, String literal, Map<String, String> resources) {
        return new LogFacets.Scope(workspace, 1000, 2000, null, null, null, null, literal,
                "checkout", "ns", "env", resources, Map.of(), Set.of(), false, null);
    }
}
