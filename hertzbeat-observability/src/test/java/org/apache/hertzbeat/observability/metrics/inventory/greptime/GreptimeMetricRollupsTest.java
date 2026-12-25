/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.metrics.inventory.greptime;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.metrics.rollup.MetricRollupPlan;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.Test;

class GreptimeMetricRollupsTest {
    private final GreptimeSqlQueryExecutor db = mock(GreptimeSqlQueryExecutor.class);
    private final MetricRollupPlan plan = MetricRollupPlan.parse(MetricRollupPlan.PREFIX + """
            {"mode":"fixed","aggregation":"sum","intervalSeconds":1,"layers":[
                {"kind":"time","aggregation":"avg","intervalSeconds":60}]}
            """);
    private final List<List<String>> scope = List.of(List.of("hertzbeat_workspace_id=\"home\""));

    @Test
    void boundsTheReturnedCadenceAndReportsOnlyObservedBuckets() {
        var data = List.<Map<String, Object>>of(Map.of("bucket", 60000, "value", 3.0, "k1", "x"),
                Map.of("bucket", 180000, "value", 1.0, "k1", "x"));
        when(db.executeStrict(anyString())).thenReturn(columns(), data);
        var result = GreptimeMetricRollups.query(db, plan, "gauge", scope, "team", "avg", 60000, 3600000, 0, 10);
        var frame = result.getFrames().getFirst();
        assertEquals(2, frame.getData().size());
        assertEquals("120000", frame.getSchema().getMeta().get("rollupGapStarts"));
    }

    @Test
    void countsNestedBoundariesAfterApplyingTheInnerAlignment() {
        var uneven = MetricRollupPlan.parse(MetricRollupPlan.PREFIX + """
                {"mode":"fixed","aggregation":"sum","intervalSeconds":40,"layers":[
                    {"kind":"time","aggregation":"avg","intervalSeconds":65}]}
                """);
        assertAll(
                // The first 65s sample lands in the 40s inner bucket, then in outer bucket zero.
                () -> assertThrows(ObservabilityQueryRequestException.class, () ->
                        GreptimeMetricRollups.query(db, uneven, "gauge", scope, "team", "avg", 65000, 78000000, 0, 1)),
                // The last 78065s sample still belongs to outer bucket 1200. Buckets 1–1200 fit.
                () -> assertEquals(0, GreptimeMetricRollups.query(db, uneven, "gauge", scope, "team", "avg",
                        80000, 78065000, 0, 1).getFrames().size()));
    }

    @Test
    void rejectsAnUnexpectedLabelTypeInsteadOfMergingTwoSeries() {
        var data = List.<Map<String, Object>>of(Map.of("bucket", 60000, "value", 3.0, "k1", 17));
        when(db.executeStrict(anyString())).thenReturn(columns(), data);
        assertThrows(TelemetryStorageUnavailableException.class,
                () -> GreptimeMetricRollups.query(db, plan, "gauge", scope, "team", "avg", 60000, 180000, 0, 10));
    }

    @Test
    void rejectsAnIncompleteObservationPopulationInsteadOfDifferencingPartialGroups() {
        var observed = MetricRollupPlan.forRead("rollup_samples:raw");
        var rows = List.<Map<String, Object>>of(Map.of("bucket", 1000, "value", 3.0, "series_rank", 1),
                Map.of("bucket", 2600, "value", 1.0, "series_rank", 2));
        when(db.executeStrict(anyString())).thenReturn(columns(), rows);
        assertThrows(TelemetryStorageUnavailableException.class, () ->
                GreptimeMetricRollups.query(db, observed, "gauge", scope, "", "sum", 1, 10000, 0, 1, true));
        assertThrows(ObservabilityQueryRequestException.class, () -> MetricRollupPlan.forRead("rollup_samples:rate"));
    }

    @Test
    void observationIdentitySurvivesRankChangesWithoutExposingUnrequestedLabels() {
        var observed = MetricRollupPlan.forRead("rollup_samples:raw");
        var columns = List.of(column("greptime_timestamp", "TIMESTAMP", "timestamp(3)"),
                column("greptime_value", "FIELD", "double"), column("hertzbeat_workspace_id", "TAG", "string"),
                column("host", "TAG", "string"), column("team", "TAG", "string"));
        var east = Map.<String, Object>of("bucket", 1000, "value", 5.0, "stream_id", "1".repeat(64), "k2", "iris", "series_rank", 1);
        var west = Map.<String, Object>of("bucket", 1000, "value", 8.0, "stream_id", "2".repeat(64), "k2", "iris", "series_rank", 2);
        var later = new java.util.HashMap<>(west);
        later.put("series_rank", 1);
        when(db.executeStrict(anyString())).thenReturn(columns, List.of(east, west), columns, List.of(later));
        var first = GreptimeMetricRollups.query(db, observed, "gauge", scope, "team", "sum", 1, 10000, 0, 2, true).getFrames();
        var second = GreptimeMetricRollups.query(db, observed, "gauge", scope, "team", "sum", 1, 10000, 0, 2, true).getFrames();
        String id = second.getFirst().getSchema().getMeta().get("metricStreamId");
        assertTrue(id != null && id.matches("[a-f0-9]{64}"));
        assertEquals(first.get(1).getSchema().getMeta().get("metricStreamId"), id);
        assertNotEquals(first.getFirst().getSchema().getMeta().get("metricStreamId"), id);
        assertEquals(Map.of("team", "iris"), second.getFirst().getSchema().getLabels());
    }

    private static List<Map<String, Object>> columns() {
        return List.of(column("greptime_timestamp", "TIMESTAMP", "timestamp(3)"),
                column("greptime_value", "FIELD", "double"), column("hertzbeat_workspace_id", "TAG", "string"),
                column("team", "TAG", "string"));
    }

    private static Map<String, Object> column(String name, String semantics, String type) {
        return Map.of("column_name", name, "semantic_type", semantics, "data_type", type);
    }
}
