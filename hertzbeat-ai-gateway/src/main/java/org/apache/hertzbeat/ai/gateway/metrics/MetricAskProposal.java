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

package org.apache.hertzbeat.ai.gateway.metrics;

import java.util.List;
import java.util.Map;

/** A zero-execution edit proposal for one external metric source row. */
public record MetricAskProposal(String state, Row row) {
    static MetricAskProposal status(String state) {
        return new MetricAskProposal(state, null);
    }

    /** Null aggregation and empty grouping retain the operator's existing fields. */
    public record Row(String metric, String aggregation, List<String> groupBy, Map<String, String> filters) { }

    /** The authenticated request supplies workspace identity separately. */
    public record Scope(long start, long end, Long entityId, String entityType, String serviceName,
                        String serviceNamespace, String environment, String collectorId, String instance,
                        String endpoint, String operationName) { }

    /** The existing filter limits every label lookup, including its observed values. */
    public record Request(String question, String currentMetric, String existingFilter, Scope scope) { }
}
