/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.metrics.inventory;

import java.util.Objects;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Metadata;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.TypeInfo;

/** Type evidence aggregated from samples in one authorized inventory scope. */
public record MetricInventoryTypes(String firstSubmission, String lastSubmission, boolean unmarked,
                                   String firstTemporality, String lastTemporality, boolean numbers, boolean histograms,
                                   String confirmedName) {

    /** A logical table can retain the first spelling from a different workspace across later OTLP deliveries. */
    public static Metadata inventoryMetadata(Metadata declared, String confirmedName) {
        String original = declared.originalName();
        if (original == null || original.equals(confirmedName)) {
            return declared;
        }
        return new Metadata(declared.state(), declared.source(), declared.quality(), null, declared.declaredType(), declared.declaredUnit(),
                declared.temporality(), declared.description(), declared.sampleRole(), declared.sampleUnit());
    }

    /** Separate a reported submission from an instrument declaration retained by the storage provider. */
    public TypeInfo describe(String table, Metadata metadata) {
        boolean declared = metadata != null && "opentelemetry".equals(metadata.source()) && "declared".equals(metadata.quality());
        String instrument = declared ? metadata.declaredType() : null;
        String time = temporality(instrument, declared ? metadata.temporality() : null);
        String shape = numbers && histograms ? "mixed" : numbers ? "number" : histograms ? "histogram" : "unknown";
        if (firstSubmission == null) {
            String type = switch (instrument) {
                case "gauge", "histogram", "summary" -> instrument;
                case "updown_counter", "updowncounter" -> "sum";
                // A classic histogram also emits counter-typed count and sum tables.
                case "counter" -> table.endsWith("_count") || table.endsWith("_sum") ? "unknown" : "sum";
                case null, default -> "unknown";
            };
            return new TypeInfo(type, "unknown".equals(type) ? "unknown" : "instrument", time, shape);
        }
        if ("unknown".equals(lastSubmission)) {
            return new TypeInfo("unknown", "unknown".equals(firstSubmission) ? "unknown" : "partial", time, shape);
        }
        String type = firstSubmission.equals(lastSubmission) ? firstSubmission : "mixed";
        return new TypeInfo(type, unmarked ? "partial" : "reported", time, shape);
    }

    private String temporality(String instrument, String declaredTime) {
        if (!Objects.equals(firstTemporality, lastTemporality)) {
            return "".equals(firstTemporality) ? "partial" : "mixed";
        }
        return switch (Objects.requireNonNullElse(firstTemporality, "")) {
            case "delta", "cumulative" -> firstTemporality;
            // Native rows carry a delta tag. Cumulative OTLP instruments and gauges are normally untagged.
            case "" -> "gauge".equals(instrument) ? "instant" : "cumulative".equals(declaredTime) ? "cumulative" : "unknown";
            default -> "unknown";
        };
    }
}
