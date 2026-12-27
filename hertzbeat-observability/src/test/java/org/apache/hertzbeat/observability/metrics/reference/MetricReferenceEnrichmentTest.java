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

package org.apache.hertzbeat.observability.metrics.reference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricField;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.query.MetricReferenceJoin;
import org.junit.jupiter.api.Test;

class MetricReferenceEnrichmentTest {
    private static final UUID REVISION = UUID.randomUUID();

    @Test
    void leftJoinPreservesSourceObservationsAndOriginalEvidence() {
        var first = frame(Map.of("station", "001"), 100L, 4.25);
        var second = frame(Map.of("station", "002"), 200L, 0.);
        var result = console(List.of(first, second));
        var join = join("left");
        MetricReferenceEnrichment.apply(result, "work", join, (workspace, spec, keys) -> {
            assertEquals("work", workspace);
            assertEquals(join, spec);
            assertEquals(Set.of("001", "002"), keys);
            return new MetricReferenceLookup.Projection(REVISION, Map.of("001", Map.of("city", "Bay")));
        }, 2);
        var frames = result.getResults().getFrames();
        assertEquals(Map.of("station", "001", "city", "Bay"), frames.getFirst().getSchema().getLabels());
        assertEquals(Map.of("station", "001"), first.getSchema().getLabels());
        assertSame(first.getData(), frames.getFirst().getData());
        assertSame(first.getSchema().getFields(), frames.getFirst().getSchema().getFields());
        assertSame(first.getSchema().getMeta(), frames.getFirst().getSchema().getMeta());
        assertSame(second, frames.getLast());
        assertEquals("sum by (station) (height)", result.getQuery());
        assertEquals("promql", result.getQueryMode());
        assertEquals(REVISION, result.getContext().getReferenceRevision());
        assertEquals(join, result.getContext().getReferenceJoin());
    }

    @Test
    void innerAppliesTheLimitAfterMatchingAndCorrectsCountsAndLatestTime() {
        var result = console(List.of(frame(Map.of("station", "001"), 900L, 4.25),
                frame(Map.of("station", "002"), 300L, 8.), frame(Map.of("station", "003"), 400L, 9.)));
        MetricReferenceEnrichment.apply(result, "work", join("inner"), (w, spec, keys) ->
                new MetricReferenceLookup.Projection(REVISION, Map.of("002", Map.of(), "003", Map.of("city", "Bay"))), 1);
        assertEquals(Map.of("station", "002"), result.getResults().getFrames().getFirst().getSchema().getLabels());
        assertEquals(new OtlpMetricsConsoleDto.Stats(1, 1, 300L), result.getStats());
        assertNull(result.getEmptyStateReason());
        MetricReferenceEnrichment.apply(result, "work", join("inner"), (w, spec, keys) ->
                new MetricReferenceLookup.Projection(REVISION, Map.of()), 1);
        assertEquals(List.of(), result.getResults().getFrames());
        assertEquals(new OtlpMetricsConsoleDto.Stats(0, 0, null), result.getStats());
        assertEquals("no_matching_metrics", result.getEmptyStateReason());
    }

    @Test
    void failsOnExistingDimensionsAndKeepsProviderFailuresVisible() {
        var result = console(List.of(frame(Map.of("station", "001", "city", "original"), 100L, 0.)));
        assertThrows(IllegalArgumentException.class, () -> MetricReferenceEnrichment.apply(result, "work", join("left"),
                (w, spec, keys) -> new MetricReferenceLookup.Projection(REVISION, Map.of("001", Map.of("city", "new"))), 1));
        result.setEmptyStateReason("load_failed");
        MetricReferenceEnrichment.apply(result, "work", join("inner"), (w, spec, keys) -> {
            throw new AssertionError("Source error cannot authorize a successful join");
        }, 1);
        assertEquals("load_failed", result.getEmptyStateReason());
        assertNull(result.getContext().getReferenceRevision());
    }

    private static OtlpMetricsConsoleDto console(List<SchemaData> frames) {
        return new OtlpMetricsConsoleDto(new OtlpMetricsConsoleDto.Context(), "sum by (station) (height)", "greptime-promql",
                "promql", new DatasourceQueryData("A", 200, null, frames), null, null, null);
    }

    private static MetricReferenceJoin join(String type) {
        return new MetricReferenceJoin("stations", type, "station", "code", List.of("city"));
    }

    private static SchemaData frame(Map<String, String> labels, long time, double value) {
        return new SchemaData(new MetricSchema(List.of(new MetricField("height", "number", "m")), labels, Map.of("origin", "sensor")),
                List.<Object[]>of(new Object[]{time, value}));
    }
}
