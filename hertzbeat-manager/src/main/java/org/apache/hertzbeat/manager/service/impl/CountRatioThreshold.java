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

package org.apache.hertzbeat.manager.service.impl;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.alert.service.MetricWindowReader;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.manager.service.impl.ScopedMetricWindowReader.Measurement;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.MetricEquivalences;

/** The second selector shares the numerator's trusted source, scope, grouping, offset and resolution. */
record CountRatioThreshold(String query, String filter) {
    void validate(MetricWindowThreshold plan, String provider) {
        String physical = MetricEquivalences.physicalName(query, false);
        var input = plan.input();
        if (physical == null || !physical.matches("[a-zA-Z_:][a-zA-Z0-9_:]*") || !MetricWindowReader.ROLLUP_PROVIDER.equals(provider)
                || !"rollup_type_v1:as_count:raw".equals(input.get("temporalAggregation")) || !"sum".equals(input.getOrDefault("aggregation", "sum"))
                || !"sum".equals(plan.reducer()) || plan.scale() != 1 || plan.factor() != null || plan.change() != null || plan.alternateProvider() != null
                || Arrays.stream(input.getOrDefault("groupBy", "").split(",")).map(String::trim).anyMatch("__name__"::equals)
                || plan.windowSeconds() < Long.parseLong(input.get("step"))) {
            throw new AlertExpressionException("Invalid count ratio window.");
        }
    }

    static List<Measurement> divide(List<Measurement> numerators, List<Measurement> denominators) {
        Map<Map<String, String>, Double> totals = new HashMap<>();
        denominators.forEach(group -> totals.put(group.labels(), group.value()));
        var results = new ArrayList<Measurement>();
        for (var group : numerators) {
            Double total = totals.get(group.labels());
            if (total == null || total == 0) {
                continue;
            }
            double ratio = group.value() / total;
            if (!Double.isFinite(ratio) || ratio == 0 && group.value() != 0) {
                throw new AlertExpressionException("Count ratio is outside the supported numeric range.");
            }
            results.add(new Measurement(group.labels(), ratio, true));
        }
        return results;
    }
}
