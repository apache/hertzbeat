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

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.function.Function;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.query.MetricInterpolation;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricRollups;
import org.apache.hertzbeat.observability.metrics.rollup.MetricRollupPlan;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;

/** Reads a scoped physical population and at most ten minutes of neighboring evidence on each side. */
public final class MetricInterpolationReader {
    private static final long DAY = 86_400_000L;

    private MetricInterpolationReader() { }

    /** Declared instrument type and unit of the selected scalar projection. */
    public record Measurement(String instrumentType, String unit) { }

    /** Summarizes returned groups using their last in-window measurement time. */
    public static OtlpMetricsConsoleDto.Stats statistics(DatasourceQueryData data) {
        var frames = data.getFrames();
        var latest = frames.stream().map(frame -> frame.getSchema().getMeta().get(InterpolatedMetricSeries.LAST_OBSERVED))
                .filter(Objects::nonNull).map(Long::valueOf).max(Long::compare).orElse(null);
        return new OtlpMetricsConsoleDto.Stats(frames.size(), frames.size(), latest);
    }

    /** Executes a raw alignment or an explicit fixed rollup before the requested space aggregation. */
    public static DatasourceQueryData query(GreptimeSqlQueryExecutor executor, String metric, List<List<String>> matchers, String groupBy,
                                            String space, long start, long end, String step, MetricInterpolation.Request request,
                                            Function<String, Measurement> metadata) {
        var plan = MetricRollupPlan.forRead(request.temporal());
        boolean fixed = plan != null && "fixed".equals(plan.mode()) && plan.layers().isEmpty();
        if (!(fixed || "raw".equals(request.temporal())) || !List.of("sum", "avg", "min", "max", "count").contains(space)) {
            throw new ObservabilityQueryRequestException();
        }
        long width = fixed ? 1000L * plan.intervalSeconds() : request.spec().defaultZero() ? 1000L * Integer.parseInt(step) : 0;
        var window = new InterpolatedMetricSeries.Window(start, end, width, fixed ? 0 : start, fixed ? plan.aggregation() : "avg");
        long padding = "null".equals(request.spec().method()) ? 0 : 1000L * request.spec().seconds();
        var frames = new ArrayList<SchemaData>();
        long lo = Math.max(1, start - padding);
        long hi = Math.min(9_007_199_254_740_991L, end + padding);
        // Each public-sized read is complete or fails at the native physical stream or point sentinel.
        while (lo <= hi) {
            long right = Math.min(hi, lo + DAY);
            if (right < hi && hi - right == 1) { right--; }
            frames.addAll(GreptimeMetricRollups.interpolationInputs(executor, metric, matchers, groupBy, lo, right).getFrames());
            lo = right + 1;
        }
        if (frames.stream().mapToInt(frame -> frame.getData().size()).sum() > 38_400) {
            throw new TelemetryStorageUnavailableException();
        }
        var type = frames.isEmpty() ? new Measurement(null, null) : metadata.apply(metric);
        String unit = "count".equals(space) || fixed && "count".equals(plan.aggregation()) ? "1" : type.unit();
        return InterpolatedMetricSeries.evaluate(frames, request.spec(), window, space, metric, unit, type.instrumentType());
    }
}
