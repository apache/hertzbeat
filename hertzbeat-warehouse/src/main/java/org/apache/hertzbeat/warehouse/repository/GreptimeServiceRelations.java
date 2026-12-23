/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

package org.apache.hertzbeat.warehouse.repository;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository.ServiceGraphFocus;

/** Keyset pagination of service calls followed by client-observed dependencies. */
final class GreptimeServiceRelations {
    private GreptimeServiceRelations() {
    }

    static ServiceGraphPage page(GreptimeServiceSpans spans, String environment, ServiceGraphFocus focus,
                                 boolean hideInternal, String after, Function<String, List<Map<String, Object>>> query) {
        int capacity = ServiceGraphPage.BATCH + 1;
        List<Map<String, Object>> rows = new ArrayList<>();
        if (!after.startsWith("p")) {
            String reported = reportedCalls(spans, environment, hideInternal, focus);
            rows.addAll(query.apply(ServiceGraphPage.query(reported, false, after.isEmpty() ? "" : after.substring(1), capacity)));
        }
        int direct = rows.size();
        if (direct < capacity) {
            String peers = GreptimeServiceNeighborhood.peerScope(spans, environment, hideInternal, focus);
            rows.addAll(query.apply(ServiceGraphPage.query(GreptimePeerCalls.grouped(peers, focus), true,
                    after.startsWith("p") ? after.substring(1) : "", capacity - direct)));
        }
        return ServiceGraphPage.finish(rows, direct);
    }

    private static String reportedCalls(GreptimeServiceSpans spans, String environment,
                                        boolean hideInternal, ServiceGraphFocus focus) {
        String env = GreptimeServiceNeighborhood.environment(environment);
        var joins = new StringBuilder();
        List<String> filters = new ArrayList<>();
        if (env != null) {
            String value = GreptimePeerCalls.literal(env);
            filters.add("(source_environment = " + value + " OR target_environment = " + value + ")");
        }
        if (focus != null) {
            String source = GreptimeServiceNeighborhood.reportedEndpoint("source", focus, env);
            String target = GreptimeServiceNeighborhood.reportedEndpoint("target", focus, env);
            if (focus.expandsDownstream()) {
                source = GreptimeServiceNeighborhood.inOutboundScope(source);
                joins.append(GreptimeServiceNeighborhood.outboundJoin("source_service_name", "source_namespace", "source_environment"));
            }
            if (focus.expandsUpstream()) {
                target = GreptimeServiceNeighborhood.inInboundScope(target);
                joins.append(GreptimeServiceNeighborhood.inboundJoin());
            }
            filters.add(switch (focus.direction()) {
                case "downstream" -> source;
                case "upstream" -> target;
                default -> "(" + source + " OR " + target + ")";
            });
        }
        if (hideInternal) {
            filters.add(GreptimeServiceNeighborhood.USER_CALLS);
        }
        String identity = "source_service_name,target_service_name,source_namespace,target_namespace,source_environment,target_environment";
        String order = " ORDER BY CASE WHEN span_status_code IN ('ERROR','STATUS_CODE_ERROR') THEN 0 ELSE 1 END, timestamp DESC,trace_id,span_id)";
        String scoped = focus != null && focus.depth() == 2
                ? GreptimeServiceNeighborhood.reportedScope(spans, env, hideInternal, focus)
                : spans.spans() + spans.reported();
        return new StringBuilder(scoped).append(" SELECT ").append(identity)
                .append(", COUNT(*) AS request_count, SUM(CASE WHEN span_status_code IN ('ERROR','STATUS_CODE_ERROR') THEN 1 ELSE 0 END) AS error_count,")
                .append("uddsketch_calc(0.95,uddsketch_state(128,0.01,duration_nano))/1000000.0 AS latency_p95_ms,")
                .append("AVG(duration_nano)/1000000.0 AS latency_avg_ms,")
                .append("first_value(trace_id").append(order).append(" AS sample_trace_id,")
                .append("first_value(span_id").append(order).append(" AS sample_span_id,")
                .append("first_value(CAST(sample_time AS BIGINT)").append(order).append(" AS sample_time_ns,")
                .append("first_value(span_name").append(order).append(" AS sample_span_name,")
                .append("first_value(span_status_code").append(order).append(" AS sample_status_code,")
                .append("CAST(MIN(timestamp) AS BIGINT) AS first_seen_ns,CAST(MAX(timestamp) AS BIGINT) AS last_seen_ns FROM reported").append(joins)
                .append(filters.isEmpty() ? "" : " WHERE " + String.join(" AND ", filters)).append(" GROUP BY ").append(identity).toString();
    }
}
