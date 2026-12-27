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

package org.apache.hertzbeat.observability.metrics.inventory;

import java.util.List;
import java.util.Map;

/** Counts of observed native series and samples in consecutive intervals of the requested metric scope. */
public record MetricCardinality(String metric, long start, long end, String state, List<Bucket> buckets) {
    /** Distinct non-null values for each tag that was observed in this interval. */
    public record Bucket(long start, long end, long series, long samples, Map<String, Long> tagValues) {
    }
}
