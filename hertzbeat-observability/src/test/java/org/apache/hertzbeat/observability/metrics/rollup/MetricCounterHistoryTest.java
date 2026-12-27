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

package org.apache.hertzbeat.observability.metrics.rollup;

import java.math.BigInteger;
import java.util.Map;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.metrics.rollup.MetricCounterHistory.Origin;
import org.apache.hertzbeat.observability.metrics.rollup.MetricCounterHistory.Sample;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertThrows;

class MetricCounterHistoryTest {
    private static final Sample BEFORE = new Sample("host", 1_000, 20);
    private static final Sample NEXT = new Sample("host", 2_000, 40);

    @Test
    void distinguishesNanosecondOriginsAndFirstPoints() {
        var original = new Origin(1_000_001, false);
        var restarted = new Origin(1_000_002, false);
        assertNull(history(original, restarted).delta(BEFORE, NEXT));
        assertNull(history(original, new Origin(original.startNanos(), true)).delta(BEFORE, NEXT));
        assertEquals(MetricBinary64.units(20), history(original, original).delta(BEFORE, NEXT));
    }

    @Test
    void explicitlyUnreportedStartUsesMeasuredVariation() {
        var omitted = new Origin(0, false);
        var history = new MetricCounterHistory(Map.of(), Map.of(NEXT, omitted), false);
        assertEquals(MetricBinary64.units(20), history.delta(BEFORE, NEXT));
        assertNull(history.delta(null, NEXT));
        assertNull(history.delta(new Sample("host", 1_000, 50), NEXT));
    }

    @Test
    void missingEvidenceIsDistinctFromAnExplicitlyUnknownStart() {
        var missing = new MetricCounterHistory(Map.of(), Map.of(), false);
        assertThrows(TelemetryStorageUnavailableException.class, () -> missing.delta(BEFORE, NEXT));
        var sameMillisecond = new MetricCounterHistory(Map.of(), Map.of(NEXT, new Origin(1_000_000_010L, false)), false);
        assertThrows(TelemetryStorageUnavailableException.class, () -> sameMillisecond.delta(BEFORE, NEXT));
        var later = new MetricCounterHistory(Map.of(), Map.of(NEXT, new Origin(1_500_000_000L, false)), false);
        assertNull(later.delta(BEFORE, NEXT));
    }

    @Test
    void subtractsSourceIntegersBeforeRoundingEvenWhenTheNativeMeasurementsAreEqual() {
        var a = new Sample("host", 10, 0x1p63);
        var b = new Sample("host", 20, 0x1p63);
        var highest = BigInteger.valueOf(Long.MAX_VALUE);
        var integral = new Origin(1, false, highest);
        var asDouble = new Origin(1, false, highest.add(BigInteger.ONE));
        assertEquals(MetricBinary64.units(1.0), new MetricCounterHistory(Map.of(), Map.of(a, integral, b, asDouble), false).delta(a, b));
        assertNull(new MetricCounterHistory(Map.of(), Map.of(a, asDouble, b, integral), false).delta(a, b));
        assertNull(new MetricCounterHistory(Map.of(), Map.of(a, integral, b, new Origin(2, false, highest)), false).delta(a, b));
    }

    @Test
    void requiresAnAmbiguousLegacyValueOnlyWhenSubtractingIt() {
        var legacy = new Sample("host", 10, 0x1p53);
        var first = new Sample("host", 20, 0x1p53 + 4);
        var next = new Sample("host", 30, first.value());
        var old = new Origin(1, false);
        var exact = BigInteger.ONE.shiftLeft(53).add(BigInteger.valueOf(4));
        var restart = new Origin(15_000_000, false, exact);
        var history = new MetricCounterHistory(Map.of(), Map.of(legacy, old, first, restart,
                next, new Origin(restart.startNanos(), false, exact.add(BigInteger.ONE))), false);
        assertNull(history.delta(legacy, first));
        assertEquals(MetricBinary64.units(1), history.delta(first, next));
        var continuous = new MetricCounterHistory(Map.of(), Map.of(legacy, old, first, new Origin(1, false, exact)), false);
        assertThrows(TelemetryStorageUnavailableException.class, () -> continuous.delta(legacy, first));
    }

    @Test
    void recordsPrecisionOnlyWhereAnIntegerCouldHaveRoundedToTheNativeValue() {
        assertFalse(MetricCounterHistory.needsIntegerPrecision(Math.nextDown(0x1p53), false));
        assertTrue(MetricCounterHistory.needsIntegerPrecision(0x1p53, false));
        assertFalse(MetricCounterHistory.needsIntegerPrecision(Math.nextUp(0x1p53), false));
        assertTrue(MetricCounterHistory.needsIntegerPrecision(-0x1p63, false));
        assertFalse(MetricCounterHistory.needsIntegerPrecision(Math.nextUp(0x1p63), false));
        assertTrue(MetricCounterHistory.needsIntegerPrecision(0x1p64, true));
        assertFalse(MetricCounterHistory.needsIntegerPrecision(Math.nextUp(0x1p64), true));
    }

    private static MetricCounterHistory history(Origin before, Origin current) {
        return new MetricCounterHistory(Map.of(), Map.of(BEFORE, before, NEXT, current), false);
    }
}
