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

package org.apache.hertzbeat.observability.metrics.service;

import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.springframework.util.CollectionUtils;
import org.springframework.util.StringUtils;

/** Console series counts and observation clock for the exact frames returned to the operator. */
public final class MetricConsoleStatistics {
    private MetricConsoleStatistics() {
    }

    public static OtlpMetricsConsoleDto.Stats buildMetricsConsoleStats(DatasourceQueryData results) {
        if (results == null || CollectionUtils.isEmpty(results.getFrames())) {
            return new OtlpMetricsConsoleDto.Stats(0, 0, null);
        }
        int totalSeries = results.getFrames().size();
        int nonEmptySeries = 0;
        Long latestObservedAt = null;
        for (DatasourceQueryData.SchemaData frame : results.getFrames()) {
            if (frame == null || CollectionUtils.isEmpty(frame.getData())) {
                continue;
            }
            nonEmptySeries++;
            for (Object[] row : frame.getData()) {
                if (row == null || row.length == 0) {
                    continue;
                }
                Long rowTimestamp = numberToLong(row[0]);
                if (rowTimestamp != null && (latestObservedAt == null || rowTimestamp > latestObservedAt)) {
                    latestObservedAt = rowTimestamp;
                }
            }
        }
        return new OtlpMetricsConsoleDto.Stats(totalSeries, nonEmptySeries, latestObservedAt);
    }

    public static String deriveMetricsEmptyStateReason(DatasourceQueryData results, OtlpMetricsConsoleDto.Stats stats) {
        if (results == null) {
            return "load_failed";
        }
        if (results.getStatus() != null && results.getStatus() != 200) {
            return "load_failed";
        }
        if (stats == null || stats.getTotalSeries() == 0) {
            return "no_matching_metrics";
        }
        if (stats.getNonEmptySeries() == 0) {
            return "current_time_range_no_data";
        }
        return null;
    }

    private static Long numberToLong(Object value) {
        if (value instanceof Number number) {
            return number.longValue();
        }
        if (value instanceof String text && StringUtils.hasText(text)) {
            try {
                return (long) Double.parseDouble(text);
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return null;
    }
}
