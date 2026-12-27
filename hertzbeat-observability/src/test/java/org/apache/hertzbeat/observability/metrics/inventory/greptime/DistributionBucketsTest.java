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
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.junit.jupiter.api.Test;

class DistributionBucketsTest {

    @Test
    void classicRequiresInclusiveMonotoneCountsAndSeparatesZeroFromNoObservations() {
        var bounds = new TreeMap<>(Map.of(0D, 0L, 4D, 200L, 128D, 202L, Double.POSITIVE_INFINITY, 202L));
        assertEquals(3.838, DistributionBuckets.classic(bounds, .95), 1E-12);
        bounds.put(0D, 202L);
        assertThrows(TelemetryStorageUnavailableException.class, () -> DistributionBuckets.classic(bounds, .95));
        bounds.replaceAll((bound, ignored) -> 100L);
        assertEquals(0D, DistributionBuckets.classic(bounds, .95));
        bounds.replaceAll((bound, ignored) -> 0L);
        assertNull(DistributionBuckets.classic(bounds, .95));
    }

    @Test
    void classicExactEndpointRespectsStrictThreshold() {
        assertEquals(.1, DistributionBuckets.classic(new TreeMap<>(Map.of(-1D, 0L, .1, 95L, Double.POSITIVE_INFINITY, 100L)), .95));
    }

    @Test
    void exponentialMergesDifferentScalesAndInterpolatesBothSignsInLogSpace() {
        var bins = new DistributionBuckets.Exponential();
        bins.add(1, 0, 0, Map.of(3, 40L), Map.of(3, 40L));
        bins.add(0, 0, 0, Map.of(2, 60L), Map.of(2, 60L));
        assertEquals(-Math.sqrt(8), bins.percentile(.25), 1E-12);
        assertEquals(Math.sqrt(8), bins.percentile(.75), 1E-12);
    }

    @Test
    void preservesThePerSeriesZeroBucketBeforeMergingAnUnrelatedCoarserHost() {
        var host = new DistributionBuckets.Exponential();
        host.add(1, 0, 0, Map.of(1, 20L), Map.of());
        host.add(1, 1.25, 20, Map.of(), Map.of());
        var second = new DistributionBuckets.Exponential();
        second.add(0, 0, 0, Map.of(2, 1L), Map.of());
        var team = DistributionBuckets.Exponential.pool(List.of(host, second));
        assertEquals(Math.sqrt(2) * (.95 * 41 / 40), team.percentile(.95), 1E-12);
    }

    @Test
    void hostRenamesPreserveGroupMassAndPercentile() {
        var a = new DistributionBuckets.Exponential();
        var b = new DistributionBuckets.Exponential();
        var c = new DistributionBuckets.Exponential();
        a.add(1, 0, 0, Map.of(1, 20L), Map.of());
        b.add(1, 1.25, 20, Map.of(), Map.of());
        c.add(0, 0, 0, Map.of(2, 1L), Map.of());
        // At the common scale the zero interval expands to 2. It contains 40 of 41 observations.
        double expected = 2 * (.95 * 41 / 40);
        for (var order : List.of(List.of(a, b, c), List.of(a, c, b), List.of(b, a, c), List.of(b, c, a), List.of(c, a, b), List.of(c, b, a))) {
            assertEquals(expected, DistributionBuckets.Exponential.pool(order).percentile(.95), 1E-12);
        }
    }

    @Test
    void percentileEndingOnAnExponentialBoundRetainsItsExactThresholdValue() {
        var bins = new DistributionBuckets.Exponential();
        bins.add(0, 0, 0, Map.of(7, 95L, 8, 5L), Map.of());
        assertEquals(128D, bins.percentile(.95));
    }

    @Test
    void exponentialReconcilesZeroWidthsBeforeTakingTheRank() {
        var bins = new DistributionBuckets.Exponential();
        bins.add(0, 0, 0, Map.of(0, 3L), Map.of());
        bins.add(0, .75, 1, Map.of(2, 4L), Map.of());
        assertEquals(.5, bins.percentile(.25), 1E-12);
        assertNull(new DistributionBuckets.Exponential().percentile(.95));
    }
}
