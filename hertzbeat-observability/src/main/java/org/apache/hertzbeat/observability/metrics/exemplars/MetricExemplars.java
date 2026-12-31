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

package org.apache.hertzbeat.observability.metrics.exemplars;

import java.util.List;
import java.util.Map;

/** Bounded observations keyed to original OTLP point end times, independent of PromQL evaluation steps. */
public record MetricExemplars(String status, long start, long end, boolean truncated, List<Sample> exemplars) {
    public static final String TABLE = "hertzbeat_metric_exemplars";
    public static final int LIMIT = 100;

    /** Recorded observation with its parent point time, declared unit and available trace context. */
    public record Sample(String sampleTimeUnixNano, String timeUnixNano, String value, String unit,
                         Map<String, String> labels, boolean labelsTruncated, String traceId, String spanId) {
    }
}
