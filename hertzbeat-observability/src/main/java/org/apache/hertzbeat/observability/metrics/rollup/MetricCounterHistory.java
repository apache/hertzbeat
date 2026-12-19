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

/** Producer lifetimes for the native cumulative measurements used by a count or rate query. */
public record MetricCounterHistory(Map<String, Sample> predecessors, Map<Sample, Origin> origins, Instrument instrument) {
    /** Classic histogram sums are always binary64, while counts have an unsigned integer source. */
    public enum Instrument {
        COUNTER, HISTOGRAM_COUNT, HISTOGRAM_SUM;

        /** Whether this native measurement could have lost precision during integer conversion. */
        public boolean needsSourceInteger(double value) {
            return this != HISTOGRAM_SUM && needsIntegerPrecision(value, this == HISTOGRAM_COUNT);
        }
    }

    /** Constructs a scalar counter or a classic histogram count. */
    public MetricCounterHistory(Map<String, Sample> predecessors, Map<Sample, Origin> origins, boolean histogramCount) {
        this(predecessors, origins, histogramCount ? Instrument.HISTOGRAM_COUNT : Instrument.COUNTER);
    }

    /** Whether the resulting unit is an observation count. */
    public boolean histogramCount() {
        return instrument == Instrument.HISTOGRAM_COUNT;
    }

    /** One visible physical measurement at the native scalar table resolution. */
    public record Sample(String stream, long millis, double value) {
        public Sample {
            // The SQL provider may serialize negative zero as zero.
            if (value == 0.0) {
                value = 0.0;
            }
        }
    }

    /** The full producer start and whether the producer reported an instantaneous reset. */
    public record Origin(long startNanos, boolean initial, BigInteger sourceInteger) {
        /** A native binary64 measurement with its producer lifetime. */
        public Origin(long startNanos, boolean initial) {
            this(startNanos, initial, null);
        }
    }

    /** Identifies native doubles that can represent multiple signed or unsigned producer integers. */
    public static boolean needsIntegerPrecision(double measured, boolean unsigned) {
        double magnitude = unsigned ? measured : Math.abs(measured);
        // At spacing two an odd significand loses both halfway integer ties to its even neighbors.
        return magnitude >= 0x1p53 && magnitude <= (unsigned ? 0x1p64 : 0x1p63)
                && (Math.ulp(magnitude) > 2 || (Double.doubleToRawLongBits(magnitude) & 1L) == 0);
    }

    BigInteger delta(Sample previous, Sample current) {
        Origin epoch = origin(current);
        if (previous == null || epoch.initial() || current.value() < previous.value()) {
            return null;
        }
        if (epoch.startNanos() != 0 && (epoch.startNanos() / 1_000_000 > previous.millis()
                || epoch.startNanos() != origin(previous).startNanos())) {
            return null;
        }
        BigInteger difference = units(current, epoch).subtract(units(previous, origins.get(previous)));
        return difference.signum() < 0 ? null : difference;
    }

    private BigInteger units(Sample sample, Origin origin) {
        if (origin != null && origin.sourceInteger() != null) {
            return origin.sourceInteger().shiftLeft(Double.PRECISION - 1 - Double.MIN_EXPONENT);
        }
        if (instrument.needsSourceInteger(sample.value())) {
            throw new TelemetryStorageUnavailableException();
        }
        return MetricBinary64.units(sample.value());
    }

    private Origin origin(Sample sample) {
        Origin origin = origins.get(sample);
        if (origin == null) {
            // Legacy native scalar rows alone cannot distinguish a higher first reading after a restart.
            throw new TelemetryStorageUnavailableException();
        }
        return origin;
    }
}
