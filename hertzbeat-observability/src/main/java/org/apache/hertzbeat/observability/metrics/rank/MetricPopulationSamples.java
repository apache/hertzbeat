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

package org.apache.hertzbeat.observability.metrics.rank;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;

/** A validated scalar group, with explicit gaps and a reference to its original wire frame. */
record MetricPopulationSamples(SchemaData frame, NavigableMap<Long, BigDecimal> samples) {
    static List<MetricPopulationSamples> read(DatasourceQueryData read, int sentinel) {
        if (read == null || !Integer.valueOf(200).equals(read.getStatus()) || read.getFrames() == null
                || read.getFrames().size() > MetricRankPopulation.MAX_GROUPS) { throw unavailable(); }
        var groups = new ArrayList<MetricPopulationSamples>();
        var instants = new HashMap<Long, Integer>();
        var identities = new HashSet<Map<String, String>>();
        int points = 0;
        for (var frame : read.getFrames()) {
            if (frame == null || frame.getData() == null || frame.getSchema() == null || frame.getSchema().getLabels() == null
                    || frame.getSchema().getFields() == null || frame.getSchema().getFields().size() != 2
                    || frame.getSchema().getFields().getFirst() == null || frame.getSchema().getFields().getLast() == null
                    || !"time".equals(frame.getSchema().getFields().getFirst().getType())
                    || !"number".equals(frame.getSchema().getFields().getLast().getType())
                    || frame.getSchema().getLabels().entrySet().stream().anyMatch(label -> label.getKey() == null || label.getValue() == null)
                    || !identities.add(frame.getSchema().getLabels()) || frame.getData().size() > 1200) { throw unavailable(); }
            points += frame.getData().size();
            if (points > MetricRankPopulation.MAX_POINTS) { throw unavailable(); }
            var samples = new TreeMap<Long, BigDecimal>();
            long previous = -1;
            boolean observed = false;
            for (var sample : frame.getData()) {
                if (sample == null || sample.length != 2 || !(sample[0] instanceof Number time)
                        || time.doubleValue() != time.longValue() || time.longValue() > 9_007_199_254_740_991L
                        || time.longValue() <= previous) { throw unavailable(); }
                previous = time.longValue();
                if (sentinel > 0 && instants.merge(previous, 1, Integer::sum) >= sentinel) { throw unavailable(); }
                var value = "NaN".equals(sample[1]) ? null : decimal(sample[1]);
                samples.put(previous, value);
                observed |= value != null;
            }
            if (observed) { groups.add(new MetricPopulationSamples(frame, samples)); }
        }
        return groups;
    }

    private static BigDecimal decimal(Object value) {
        if (!(value instanceof Number || value instanceof String)) { throw unavailable(); }
        try {
            double number = Double.parseDouble(value.toString());
            if (Double.isFinite(number)) { return BigDecimal.valueOf(number); }
        } catch (NumberFormatException ignored) {
            // A malformed sample cannot establish completeness.
        }
        throw unavailable();
    }

    private static TelemetryStorageUnavailableException unavailable() {
        return new TelemetryStorageUnavailableException();
    }
}
