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

package org.apache.hertzbeat.observability.metrics.derived;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.function.Function;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.metrics.rollup.MetricWeightedGauge;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.repository.MetricQueryRepository;

/** Executes a named definition at read time on the ordinary PromQL evaluation grid. */
public final class DerivedMetricReader {
    private DerivedMetricReader() {
    }

    /** Newly authored sums probe gauge cadence automatically. A computed series has no submission cadence. */
    public static boolean raw(String temporal, String aggregation) {
        if ("raw".equals(temporal)) {
            return true;
        }
        var weighting = MetricWeightedGauge.read(temporal);
        return weighting != null && weighting.automatic() && "sum".equals(aggregation) && "raw".equals(weighting.temporal());
    }

    private static boolean finite(Object sample) {
        if (sample == null) {
            return false;
        }
        String text = sample.toString();
        if ("inf".equalsIgnoreCase(text) || "+inf".equalsIgnoreCase(text) || "-inf".equalsIgnoreCase(text)) {
            return false;
        }
        try {
            return Double.isFinite(Double.parseDouble(text));
        } catch (NumberFormatException malformed) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    /** Evaluate the current workspace definition, refusing a partial population. */
    public static OtlpMetricsConsoleDto read(OtlpMetricsConsoleDto.Context scope, String name, DerivedMetric definition,
            MetricQueryRepository metrics, Function<String, String> operand, String step, int limit) {
        if (definition == null) {
            throw new ObservabilityQueryRequestException();
        }
        var expression = definition.expression(operand);
        var read = metrics.queryDerivedRange(expression, scope.getStart(), scope.getEnd(), step, limit + 1);
        if (read == null || read.errorMessage() != null || read.results() == null || read.results().getFrames() == null || read.results().getFrames().size() > limit) {
            throw new TelemetryStorageUnavailableException();
        }
        List<DatasourceQueryData.SchemaData> frames = new ArrayList<>();
        Long latest = null;
        for (var frame : read.results().getFrames()) {
            var labels = new HashMap<>(frame.getSchema().getLabels());
            labels.put("__name__", name);
            frame.getSchema().setLabels(labels);
            var points = new ArrayList<Object[]>();
            boolean measured = false;
            for (var point : frame.getData()) {
                if (finite(point[1])) {
                    measured = true;
                    points.add(point);
                    long time = ((Number) point[0]).longValue();
                    latest = latest == null ? time : Math.max(latest, time);
                } else {
                    points.add(new Object[]{point[0], null});
                }
            }
            if (measured) {
                frame.setData(points);
                frames.add(frame);
            }
        }
        var result = new DatasourceQueryData("otlp-metrics-console", 200, null, frames);
        var stats = new OtlpMetricsConsoleDto.Stats(frames.size(), frames.size(), latest);
        return new OtlpMetricsConsoleDto(scope, expression, read.datasource(), "derived", result, stats,
                frames.isEmpty() ? "no_matching_metrics" : null, null);
    }
}
