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

package org.apache.hertzbeat.observability.metrics.governance;

import java.util.Map;
import java.util.Set;

/** External workspace settings. Inheritance preserves the pre-configuration query and intake contracts. */
public interface MetricGovernance {
    String DISTRIBUTION_WINDOW = "distribution_window";
    long MIN_DISTRIBUTION_WINDOW_SECONDS = 60;
    long MAX_DISTRIBUTION_WINDOW_SECONDS = 730L * 3600;
    String PERCENTILES = "percentiles";
    String HISTORICAL = "historical";
    String INHERIT = "inherit";
    String ENABLE = "enable";
    String DISABLE = "disable";
    Map<String, String> QUANTILES = Map.of("histogram_p50", "0.50", "histogram_p75", "0.75", "histogram_p90", "0.90",
            "histogram_p95", "0.95", "histogram_p99", "0.99");
    Set<String> AGGREGATIONS = Set.of("sum", "avg", "min", "max", "count", "histogram_p50", "histogram_p75",
            "histogram_p90", "histogram_p95", "histogram_p99");

    /** Pooled reads accept whole seconds from one minute through 730 hours. */
    static boolean validDistributionWindowMillis(long millis) {
        return millis >= MIN_DISTRIBUTION_WINDOW_SECONDS * 1000 && millis <= MAX_DISTRIBUTION_WINDOW_SECONDS * 1000 && millis % 1000 == 0;
    }

    /** Missing keys inherit. A read failure must propagate. */
    Map<String, String> settings(String workspace, String kind, Set<String> keys);

    /** Choices exposed by a measured delta distribution in a graph. */
    default String windowPercentiles(String workspace, String metric) {
        return switch (settings(workspace, PERCENTILES, Set.of(metric)).getOrDefault(metric, INHERIT)) {
            case ENABLE -> "p50,p75,p90,p95,p99";
            case INHERIT -> "p95";
            default -> "";
        };
    }

    default boolean permitsPercentile(String workspace, String metric, String aggregation) {
        String setting = settings(workspace, PERCENTILES, Set.of(metric)).getOrDefault(metric, INHERIT);
        return ENABLE.equals(setting) || (INHERIT.equals(setting) && "histogram_p95".equals(aggregation));
    }
}
