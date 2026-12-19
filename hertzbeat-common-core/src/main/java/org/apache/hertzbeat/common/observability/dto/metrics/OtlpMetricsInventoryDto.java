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

package org.apache.hertzbeat.common.observability.dto.metrics;

import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * Source-backed OTLP metrics inventory for a workspace and optional resource context.
 */
@Data
@AllArgsConstructor
@NoArgsConstructor
public class OtlpMetricsInventoryDto {

    private OtlpMetricsConsoleDto.Context context;

    private String source;

    private int limit;

    private boolean truncated;

    private List<Item> items;

    /** Server time of the earliest retained activity for this workspace in the selected source. */
    private Long activitySince;

    private String activityState;

    public OtlpMetricsInventoryDto(OtlpMetricsConsoleDto.Context context, String source, int limit, boolean truncated, List<Item> items) {
        this(context, source, limit, truncated, items, null, null);
    }

    /** Recorded server clocks for a metric in this workspace and telemetry source. */
    public record Activity(Long lastReceivedAt, Long lastQueriedAt) { }

    /** Submission as received, its evidence, temporality and raw query field type in the requested scope. */
    public record TypeInfo(String submissionType, String basis, String temporality, String queryValueType) { }

    /**
     * Metric name discovered from persisted samples in the requested scope.
     */
    @Data
    @AllArgsConstructor
    @NoArgsConstructor
    public static class Item {

        private String metricName;

        private String family;

        private Metadata metadata;

        /** Last persisted sample in the requested workspace, resource scope and window (epoch milliseconds). */
        private Long lastSampleAt;

        private Activity activity;

        private TypeInfo typeInfo;

        /** The provider recorded multiple original names for one native query name. */
        private boolean originalNameAmbiguous;

        public Item(String metricName, String family, Metadata metadata, Long lastSampleAt, Activity activity, TypeInfo typeInfo) {
            this(metricName, family, metadata, lastSampleAt, activity, typeInfo, false);
        }

        public Item(String metricName, String family, Metadata metadata, Long lastSampleAt, Activity activity) {
            this(metricName, family, metadata, lastSampleAt, activity, null);
        }

        public Item(String metricName, String family, Metadata metadata, Long lastSampleAt) {
            this(metricName, family, metadata, lastSampleAt, null);
        }

        public Item(String metricName, String family, Metadata metadata) {
            this(metricName, family, metadata, null);
        }

        public Item(String metricName, String family) {
            this(metricName, family, Metadata.unavailable());
        }
    }

    /** Declared table metadata; its unit is not an inferred unit of derived sample values. */
    public record Metadata(String state, String source, String quality, String originalName,
                           String declaredType, String declaredUnit, String temporality,
                           String description, String sampleRole, String sampleUnit) {
        public static Metadata unavailable() {
            return new Metadata("unavailable", null, null, null, null, null, null, null, "unknown", null);
        }
    }
}
