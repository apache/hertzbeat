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

/** Exact arithmetic shared by scalar interpolation and conversion between count and rate. */
public final class MetricBinary64 {
    private static final int FRACTION_BITS = Double.PRECISION - 1;
    private static final int UNIT_EXPONENT = Double.MIN_EXPONENT - FRACTION_BITS;

    private MetricBinary64() { }

    /** Every finite binary64 is an integer multiple of its smallest subnormal. */
    public static BigInteger units(double sample) {
        int exponent = Math.max(Double.MIN_EXPONENT, Math.getExponent(sample));
        long significand = (long) Math.scalb(sample, FRACTION_BITS - exponent);
        return BigInteger.valueOf(significand).shiftLeft(exponent - Double.MIN_EXPONENT);
    }

    /** Rounds an exact signed ratio of subnormal units to the nearest binary64, ties to even. */
    public static double rounded(BigInteger numerator, BigInteger denominator) {
        BigInteger magnitude = numerator.abs();
        int shift = Math.max(0, magnitude.divide(denominator).bitLength() - Double.PRECISION);
        BigInteger spacing = denominator.shiftLeft(shift);
        // Divide in units of the result's ULP, retaining the remainder for ties-to-even.
        BigInteger[] parts = magnitude.divideAndRemainder(spacing);
        BigInteger significand = parts[0];
        int half = parts[1].shiftLeft(1).compareTo(spacing);
        if (half > 0 || (half == 0 && significand.testBit(0))) {
            significand = significand.add(BigInteger.ONE);
        }
        double value = Math.scalb(significand.doubleValue(), shift + UNIT_EXPONENT);
        return numerator.signum() < 0 ? -value : value;
    }
}
