/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.ingestion.semantic;

import io.opentelemetry.proto.metrics.v1.DataPointFlags;
import io.opentelemetry.proto.metrics.v1.ExponentialHistogram;
import io.opentelemetry.proto.metrics.v1.ExponentialHistogramDataPoint;
import java.util.regex.Pattern;

/** Sample provenance from the pinned Datadog receiver's sketch route. */
public final class DatadogSketchOrigin {
    /** Instrumentation scope emitted by the upstream sketch translator. */
    public static final String TRANSLATOR = "github.com/open-telemetry/opentelemetry-collector-contrib/receiver/datadogreceiver/internal/translator";
    /** Admitted native marker. Older generic distribution tags do not identify the receiver. */
    public static final String ADMITTED = "datadog/sketch";
    private static final String SUBMISSION = "hertzbeat_metric_submission";
    private static final Pattern NATIVE_ALIAS = Pattern.compile("^hertzbeat[^A-Za-z0-9]metric[^A-Za-z0-9]submission$");

    private DatadogSketchOrigin() {
    }

    /** Qualify the receiver's per-point declaration before storage drops the instrumentation scope. */
    public static ExponentialHistogram prepare(String scope, ExponentialHistogram histogram) {
        ExponentialHistogram.Builder changed = null;
        for (int i = 0; i < histogram.getDataPointsCount(); i++) {
            var point = histogram.getDataPoints(i);
            boolean recordedSketch = TRANSLATOR.equals(scope) && hasRecordedValue(point);
            for (int j = 0; j < point.getAttributesCount(); j++) {
                var tag = point.getAttributes(j);
                String value = tag.getValue().getStringValue();
                boolean confirmed = recordedSketch && "distribution".equals(value) && SUBMISSION.equals(tag.getKey());
                if (!confirmed && !(ADMITTED.equals(value) && NATIVE_ALIAS.matcher(tag.getKey()).matches())) {
                    continue;
                }
                if (changed == null) {
                    changed = histogram.toBuilder();
                }
                // Only the wire declaration can be promoted. A supplied internal value remains unconfirmed.
                changed.getDataPointsBuilder(i).getAttributesBuilder(j).getValueBuilder().setStringValue(confirmed ? ADMITTED : "distribution");
            }
        }
        return changed == null ? histogram : changed.build();
    }

    /** Whether an admitted, recorded sample carries the sketch receipt marker. */
    public static boolean recorded(ExponentialHistogramDataPoint point) {
        return hasRecordedValue(point) && point.getAttributesList().stream()
                .anyMatch(tag -> SUBMISSION.equals(tag.getKey()) && ADMITTED.equals(tag.getValue().getStringValue()));
    }

    private static boolean hasRecordedValue(ExponentialHistogramDataPoint point) {
        return (point.getFlags() & DataPointFlags.DATA_POINT_FLAGS_NO_RECORDED_VALUE_MASK_VALUE) == 0;
    }
}
