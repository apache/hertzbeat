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

package org.apache.hertzbeat.observability.logs.metrics;

import java.math.BigDecimal;
import java.math.MathContext;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;

/** Produces scalar bucket counts and distribution summaries. Percentiles use the nearest rank. */
final class LogMetricOutput {
    private static final int[] PERCENTILES = {50, 75, 90, 95, 99};

    private LogMetricOutput() { }

    static Map<String, Double> values(JdbcTemplate sql, String id, String name, boolean distribution, boolean quantiles) {
        long count = sql.queryForObject("SELECT COUNT(*) FROM hzb_log_metric_sample WHERE window_id=?", Long.class, id);
        if (count == 0) {
            throw new IllegalStateException("Log metric window has no samples");
        }
        if (!distribution) {
            return Map.of(name, (double) count);
        }
        return sql.query("SELECT amount FROM hzb_log_metric_sample WHERE window_id=? ORDER BY amount", rows -> {
            var result = new LinkedHashMap<String, Double>();
            BigDecimal sum = BigDecimal.ZERO;
            long rank = 0;
            double last = 0;
            while (rows.next()) {
                last = rows.getDouble(1);
                rank++;
                if (rank == 1) {
                    result.put(name + "_min", last);
                }
                sum = sum.add(BigDecimal.valueOf(last));
                if (quantiles) {
                    for (int percentile : PERCENTILES) {
                        if (rank == (count * percentile + 99) / 100) {
                            result.put(name + "_p" + percentile, last);
                        }
                    }
                }
            }
            if (rank != count || !Double.isFinite(sum.doubleValue())) {
                throw new IllegalStateException("Unrepresentable log metric distribution");
            }
            result.put(name + "_count", (double) count);
            result.put(name + "_max", last);
            result.put(name + "_sum", sum.doubleValue());
            result.put(name + "_avg", sum.divide(BigDecimal.valueOf(count), MathContext.DECIMAL128).doubleValue());
            return result;
        }, id);
    }
}
