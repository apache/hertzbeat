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

package org.apache.hertzbeat.observability.metrics.interpolation;

import java.math.BigInteger;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.metrics.rollup.MetricBinary64;

/** Reduces one physical bucket or one group of aligned hosts, rounding only its final value. */
final class InterpolationReducer {
    private final String method;
    private int count;
    private double value;
    private BigInteger total;

    InterpolationReducer(String method) {
        this.method = method;
    }

    void accept(double sample) {
        if (!Double.isFinite(sample)) {
            throw new TelemetryStorageUnavailableException();
        }
        switch (method) {
            case "min" -> value = count == 0 ? sample : Math.min(value, sample);
            case "max" -> value = count == 0 ? sample : Math.max(value, sample);
            case "count" -> value = count + 1;
            case "avg", "sum" -> {
                if (count == 0) {
                    value = sample;
                } else {
                    BigInteger previous = count == 1 ? MetricBinary64.units(value) : total;
                    total = previous.add(MetricBinary64.units(sample));
                }
            }
            default -> throw new TelemetryStorageUnavailableException();
        }
        count++;
    }

    double result() {
        double result = roundedValue();
        if (Double.isInfinite(result)) {
            throw new TelemetryStorageUnavailableException();
        }
        return result;
    }

    double graphValue() {
        double result = roundedValue();
        // The graph represents a nonzero exact result below its binary64 range as a gap.
        return result == 0 && total != null && total.signum() != 0 ? Double.NaN : result;
    }

    private double roundedValue() {
        if (count == 0) {
            return Double.NaN;
        }
        return total == null ? value : MetricBinary64.rounded(total, BigInteger.valueOf("avg".equals(method) ? count : 1));
    }

    static double linear(double left, double right, long elapsed, long duration) {
        if (Double.compare(left, right) == 0) {
            return left;
        }
        BigInteger fromLeft = MetricBinary64.units(left).multiply(BigInteger.valueOf(duration - elapsed));
        BigInteger fromRight = MetricBinary64.units(right).multiply(BigInteger.valueOf(elapsed));
        return MetricBinary64.rounded(fromLeft.add(fromRight), BigInteger.valueOf(duration));
    }
}
