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

package org.apache.hertzbeat.common.observability.query;

/** A scalar formula whose result depends on every group in the source window. */
public sealed interface MetricWindowSelection permits MetricSeriesRank, MetricOutliers {
    int MAX_GROUPS = 512;

    /** Maximum number of original series in the selected output. */
    int limit();

    /** Identify the population operation in the query receipt. */
    default String mode() {
        return this instanceof MetricSeriesRank ? "rank" : "outliers";
    }

    /** Public range requests carry the selected operation around the original time control. */
    String control(String temporal);

    /** A parsed operation and the ordinary temporal aggregation to which it applies. */
    record Request(MetricWindowSelection selection, String temporal) {
    }

    /** Recognize either population operation without changing the existing rank wire format. */
    static Request read(String control) {
        var rank = MetricSeriesRank.read(control);
        return rank == null ? MetricOutliers.read(control) : new Request(rank.rank(), rank.temporal());
    }
}
