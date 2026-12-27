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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.Test;

class GreptimeDistributionWindowTest {

    private static Map<String, Object> bucket(String group, String bound, int mass) {
        return Map.of("g0", group, "bound", bound, "mass", mass, "temporality", "delta", "tick", 2000L, "stream", (long) group.hashCode());
    }

    @Test
    void lateIncompatibleLayoutCannotValidateAnEarlierSnapshot() {
        var db = mock(GreptimeSqlQueryExecutor.class);
        when(db.executeStrict(startsWith("SELECT column_name"))).thenReturn(List.of(
                column("le", "TAG"), column("greptime_value", "FIELD"), column("team", "TAG"),
                column("hertzbeat_workspace_id", "TAG"), column("otlp_aggregation_temporality", "TAG")));
        var rows = List.of(bucket("parcel", "10", 4), bucket("parcel", "inf", 4));
        var late = new ArrayList<>(rows);
        late.add(bucket("parcel", "20", 1));
        late.add(bucket("parcel", "inf", 1));
        when(db.executeStrict(startsWith("WITH scoped"))).thenReturn(rows).thenReturn(late);
        var selectors = List.of(List.of("hertzbeat_workspace_id=\"parcel\""));
        var result = GreptimeDistributionWindow.read(db, "parcel_bucket", selectors, "team", 2000, 62000, 10, .95, "ms");
        assertEquals(9.5, result.getFrames().getFirst().getData().getFirst()[1]);
        verify(db).executeStrict(startsWith("SELECT column_name"));
        verify(db).executeStrict(startsWith("WITH scoped"));
        verifyNoMoreInteractions(db);
        assertThrows(TelemetryStorageUnavailableException.class,
                () -> GreptimeDistributionWindow.read(db, "parcel_bucket", selectors, "team", 2000, 62000, 10, .95, "ms"));
    }

    private static Map<String, Object> column(String name, String type) {
        return Map.of("column_name", name, "semantic_type", type);
    }

    @Test
    void loneFiniteBoundAtAnotherTickOrHostCannotCompleteTheReport() {
        var orphan = new HashMap<>(bucket("parcel", "20", 100));
        for (String identity : List.of("stream", "tick")) {
            var missing = new HashMap<>(orphan);
            missing.put(identity, 3L);
            assertThrows(TelemetryStorageUnavailableException.class, () -> GreptimeDistributionWindow.reduce(
                    List.of(bucket("parcel", "10", 100), bucket("parcel", "inf", 100), missing), List.of("team"), true, 4, "parcel_bucket", "ms", 62000, .95));
        }
    }

    @Test
    void rejectsTruncationAndMixedTemporalityBeforePublishingAnyGroup() {
        var first = bucket("parcel", "10", 4);
        var last = bucket("parcel", "inf", 4);
        var mixed = new HashMap<>(first);
        mixed.put("temporality", "cumulative");
        for (var bad : List.of(bucket("parcel", "20", 5), mixed, bucket("other", "inf", 0))) {
            assertThrows(TelemetryStorageUnavailableException.class, () -> GreptimeDistributionWindow.reduce(
                    List.of(first, last, bad), List.of("team"), true, 1, "parcel_bucket", "ms", 62000, .95));
        }
        assertThrows(TelemetryStorageUnavailableException.class, () -> GreptimeDistributionWindow.reduce(
                Collections.nCopies(38_401, first), List.of("team"), true, 1, "parcel_bucket", "ms", 62000, .95));
    }

    @Test
    void readsStoredMassesAcrossSparseSpansAndChecksBothSidesAgainstTheReportedCount() {
        Map<String, Object> histogram = new HashMap<>(Map.of("schema", 0, "zero_threshold", 0D, "zero_count_i64", 2, "count_i64", 13));
        for (String side : List.of("positive", "negative")) {
            for (String part : List.of("span_offsets", "span_lengths", "buckets_i64", "buckets_f64")) {
                histogram.put(side + "_" + part, List.of());
            }
        }
        histogram.put("custom_values", List.of());
        histogram.put("negative_span_offsets", List.of(1));
        histogram.put("negative_span_lengths", List.of(2));
        histogram.put("negative_buckets_i64", List.of(4, 1));
        histogram.put("positive_span_offsets", List.of(1, 1));
        histogram.put("positive_span_lengths", List.of(1, 1));
        histogram.put("positive_buckets_i64", List.of(5, 1));
        var output = new DistributionBuckets.Exponential();
        GreptimeHistogramReport.add(histogram, output);
        assertEquals(0D, output.percentile(.5));
        assertEquals(Math.pow(2, 2.35), output.percentile(.95), 1E-12);
        histogram.put("count_i64", 14);
        assertThrows(TelemetryStorageUnavailableException.class, () -> GreptimeHistogramReport.add(histogram, output));
    }
}
