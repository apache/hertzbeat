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

import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;

/** Reduces native graph samples in their display unit using the single-rounding scalar reducer. */
public final class InterpolationWindowReduction {
    private InterpolationWindowReduction() { }

    /** Uses the graph evaluator's single-rounding reducer over every displayed sample. */
    public static double reduce(SchemaData frame, String method, double scale) {
        var points = frame.getData();
        String origins = frame.getSchema().getMeta().get("interpolationOrigins");
        if (origins == null || points.isEmpty() || origins.length() != points.size()) {
            throw new TelemetryStorageUnavailableException();
        }
        var samples = new InterpolationReducer(method);
        long previous = Long.MIN_VALUE;
        for (int i = 0; i < points.size(); i++) {
            var point = points.get(i);
            if ("OHLZDM".indexOf(origins.charAt(i)) < 0 || point.length != 2 || !(point[0] instanceof Long time)
                    || time <= previous || !(point[1] instanceof Number value)) {
                throw new TelemetryStorageUnavailableException();
            }
            previous = time;
            samples.accept(displayed(value.doubleValue(), scale));
        }
        return finiteResult(samples);
    }

    /** Applies the chart's fixed display conversion, which must preserve a finite nonzero measurement. */
    public static double displayed(double measured, double scale) {
        double value = measured * scale;
        if (!Double.isFinite(value) || value == 0 && measured != 0) {
            throw new TelemetryStorageUnavailableException();
        }
        return value;
    }

    /** Native type modifiers return numeric buckets or the unchanged gauge's PromQL samples. */
    public static Double reduceMeasured(SchemaData frame, String method, double scale, boolean promqlGauge) {
        return reduceMeasured(frame, method, scale, promqlGauge, 1D);
    }

    /** Formula multiplication precedes display conversion; an overflowing formula sample is a gap in Explore. */
    public static Double reduceMeasured(SchemaData frame, String method, double scale, boolean promqlGauge, double factor) {
        var samples = new InterpolationReducer(method);
        boolean hasSample = false;
        long previous = Long.MIN_VALUE;
        for (var point : frame.getData()) {
            if (point.length != 2 || !(point[0] instanceof Long time) || time <= previous) {
                throw new TelemetryStorageUnavailableException();
            }
            previous = time;
            if (promqlGauge && "NaN".equals(point[1])) {
                continue;
            }
            double measured;
            if (point[1] instanceof Number value) {
                measured = value.doubleValue();
            } else if (promqlGauge && point[1] instanceof String text) {
                measured = Double.parseDouble(text);
            } else {
                throw new TelemetryStorageUnavailableException();
            }
            if (!Double.isFinite(measured)) {
                throw new TelemetryStorageUnavailableException();
            }
            double computed = measured * factor;
            if (Double.isFinite(computed)) {
                samples.accept(displayed(computed, scale));
                hasSample = true;
            }
        }
        return hasSample ? finiteResult(samples) : null;
    }

    private static double finiteResult(InterpolationReducer samples) {
        double result = samples.graphValue();
        if (!Double.isFinite(result)) {
            throw new TelemetryStorageUnavailableException();
        }
        return result;
    }
}
