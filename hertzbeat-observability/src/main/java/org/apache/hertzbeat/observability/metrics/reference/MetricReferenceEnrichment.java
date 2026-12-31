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

package org.apache.hertzbeat.observability.metrics.reference;

import static org.apache.hertzbeat.observability.metrics.service.MetricConsoleStatistics.buildMetricsConsoleStats;
import static org.apache.hertzbeat.observability.metrics.service.MetricConsoleStatistics.deriveMetricsEmptyStateReason;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.query.MetricReferenceJoin;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;

/** Enrich returned dimensions at query time while preserving the physical frames and provider evidence. */
public final class MetricReferenceEnrichment {
    private static final Set<String> EMPTY = Set.of("no_matching_metrics", "current_time_range_no_data");

    private MetricReferenceEnrichment() {
    }

    public static void apply(OtlpMetricsConsoleDto result, String workspace, MetricReferenceJoin join, MetricReferenceLookup lookup, int limit) {
        if (result == null || result.getEmptyStateReason() != null && !EMPTY.contains(result.getEmptyStateReason())) {
            return;
        }
        var data = result.getResults();
        if (data == null || !Integer.valueOf(200).equals(data.getStatus()) || data.getFrames() == null || result.getContext() == null) {
            throw new TelemetryStorageUnavailableException();
        }
        var keys = new HashSet<String>();
        for (var frame : data.getFrames()) {
            String key = labels(frame).get(join.field());
            if (key != null) {
                keys.add(key);
            }
        }
        var mapping = lookup.resolve(workspace, join, keys);
        var output = new ArrayList<SchemaData>();
        for (var frame : data.getFrames()) {
            var original = labels(frame);
            String key = original.get(join.field());
            var extra = key == null ? null : mapping.matches().get(key);
            if (extra == null && "inner".equals(join.type())) {
                continue;
            }
            output.add(extra == null || extra.isEmpty() ? frame : enriched(frame, original, extra, join));
            if (output.size() == limit) {
                break;
            }
        }
        var joined = new DatasourceQueryData(data.getRefId(), data.getStatus(), data.getMsg(), output);
        var stats = buildMetricsConsoleStats(joined);
        result.setResults(joined);
        result.setStats(stats);
        result.setEmptyStateReason(deriveMetricsEmptyStateReason(joined, stats));
        result.getContext().setReferenceJoin(join);
        result.getContext().setReferenceRevision(mapping.revision());
    }

    private static Map<String, String> labels(SchemaData frame) {
        if (frame == null || frame.getSchema() == null) {
            throw new TelemetryStorageUnavailableException();
        }
        return frame.getSchema().getLabels() == null ? Map.of() : frame.getSchema().getLabels();
    }

    private static SchemaData enriched(SchemaData frame, Map<String, String> labels, Map<String, String> extra, MetricReferenceJoin join) {
        var merged = new LinkedHashMap<>(labels);
        for (var cell : extra.entrySet()) {
            String name = cell.getKey();
            if (merged.containsKey(name) && !(name.equals(join.field()) && name.equals(join.column()) && cell.getValue().equals(labels.get(name)))) {
                throw new ObservabilityQueryRequestException();
            }
            merged.put(name, cell.getValue());
        }
        var schema = frame.getSchema();
        return new SchemaData(new MetricSchema(schema.getFields(), merged, schema.getMeta()), frame.getData());
    }
}
