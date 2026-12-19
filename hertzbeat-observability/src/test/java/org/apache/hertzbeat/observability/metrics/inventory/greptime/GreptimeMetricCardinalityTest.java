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

package org.apache.hertzbeat.observability.metrics.inventory.greptime;

import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class GreptimeMetricCardinalityTest {
    private final GreptimeSqlQueryExecutor executor = mock(GreptimeSqlQueryExecutor.class);
    private final List<List<String>> scope = List.of(List.of("hertzbeat_workspace_id=\"east\"", "service_name=\"checkout\""));

    @Test
    void emptyPeriodsAndRepeatedObservationsRemainDistinct() {
        var tags = List.<Map<String, Object>>of(Map.of("column_name", "hertzbeat_workspace_id"), Map.of("column_name", "pod"));
        var measurements = List.<Map<String, Object>>of(Map.of("period", 1, "series", 120, "samples", 240L, "v1", 120));
        when(executor.executeStrict(anyString())).thenReturn(tags, measurements);
        var result = GreptimeMetricCardinality.read(executor, "queue", scope, 1000, 1004);
        assertEquals(List.of(1000L, 1002L, 1003L, 1004L), result.buckets().stream().map(b -> b.start()).toList());
        assertEquals(List.of(0L, 120L, 0L, 0L), result.buckets().stream().map(b -> b.series()).toList());
        assertEquals(240, result.buckets().get(1).samples());
        assertEquals(Map.of("pod", 120L), result.buckets().get(1).tagValues());
        var queries = ArgumentCaptor.forClass(String.class);
        verify(executor, times(2)).executeStrict(queries.capture());
        String sql = queries.getAllValues().getLast();
        assertTrue(sql.contains("<= to_timestamp_millis(1004)"));
        assertTrue(sql.contains("GROUP BY period,k0,k1"));
        assertTrue(sql.contains("COALESCE(\"hertzbeat_workspace_id\", '') = 'east'"));
    }

    @Test
    void refusesUnscopedOrOversizedReads() {
        assertThrows(IllegalArgumentException.class, () -> GreptimeMetricCardinality.read(executor, "queue", List.of(List.of()), 1, 5));
        assertThrows(IllegalArgumentException.class, () -> GreptimeMetricCardinality.read(executor, "queue", scope, 1, 86_400_002));
        verifyNoInteractions(executor);
        var tags = IntStream.range(0, 129).mapToObj(i -> Map.<String, Object>of("column_name", i == 0 ? "hertzbeat_workspace_id" : "tag" + i)).toList();
        when(executor.executeStrict(anyString())).thenReturn(tags, List.of());
        var empty = GreptimeMetricCardinality.read(executor, "queue", scope, 1, 5);
        assertEquals("ready", empty.state());
        assertTrue(empty.buckets().stream().allMatch(b -> b.series() == 0));
        when(executor.executeStrict(anyString())).thenReturn(tags, List.of(Map.of("present", 1)));
        var result = GreptimeMetricCardinality.read(executor, "queue", scope, 1, 5);
        assertEquals("scope_too_large", result.state());
        assertTrue(result.buckets().isEmpty());
        verify(executor, times(4)).executeStrict(anyString());
    }
}
