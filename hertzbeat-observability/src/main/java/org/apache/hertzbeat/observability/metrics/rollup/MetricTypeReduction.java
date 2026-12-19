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
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;

/** A spatial bucket with differing per-stream normalization intervals. Round only the published value. */
final class MetricTypeReduction {
    private final String method;
    private int count;
    private BigInteger numerator = BigInteger.ZERO;
    private BigInteger denominator = BigInteger.ONE;

    MetricTypeReduction(String method) {
        this.method = method;
    }

    void accept(BigInteger units, long divisor) {
        count++;
        if ("count".equals(method)) { return; }
        BigInteger scale = BigInteger.valueOf(divisor);
        if (count == 1) {
            numerator = units;
            denominator = scale;
            return;
        }
        if ("min".equals(method) || "max".equals(method)) {
            int order = units.multiply(denominator).compareTo(numerator.multiply(scale));
            if ("min".equals(method) ? order < 0 : order > 0) {
                numerator = units;
                denominator = scale;
            }
            return;
        }
        BigInteger shared = denominator.gcd(scale);
        BigInteger multiplier = scale.divide(shared);
        numerator = numerator.multiply(multiplier).add(units.multiply(denominator.divide(shared)));
        denominator = denominator.multiply(multiplier);
    }

    double value() {
        if ("count".equals(method)) { return count; }
        BigInteger divisor = "avg".equals(method) ? denominator.multiply(BigInteger.valueOf(count)) : denominator;
        double value = MetricBinary64.rounded(numerator, divisor);
        if (!Double.isFinite(value)) { throw new TelemetryStorageUnavailableException(); }
        return value;
    }
}
