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

package org.apache.hertzbeat.observability.traces.service.impl;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.observability.dto.trace.TraceAnalytics;
import org.apache.hertzbeat.observability.traces.service.TraceExecutionTime;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository;

/** Adds optional display data only after selection, authorization, and pagination. */
final class TraceSpanDisplay {
    private static final Pattern HTTP_METHOD = Pattern.compile("[!#$%&'*+.^_`|~A-Za-z0-9-]{1,32}");

    private TraceSpanDisplay() { }

    static TraceAnalytics.Evidence<?> enrich(TraceQueryRepository repository, String workspace, TraceAnalytics.Evidence<?> evidence) {
        if (evidence == null || !(evidence.data() instanceof TraceAnalytics.SpanPage page) || page.content().isEmpty()) {
            return evidence;
        }
        var traceIds = new HashSet<String>();
        var spanIds = new HashSet<String>();
        page.content().forEach(row -> {
            traceIds.add(row.traceId());
            spanIds.add(row.spanId());
        });
        var codes = new HashMap<String, Integer>();
        var methods = new HashMap<String, String>();
        var executions = new HashMap<String, TraceAnalytics.Execution>();
        String missing = "incomplete";
        try {
            var trees = new HashMap<String, List<TraceExecutionTime.Span>>();
            for (var row : repository.queryDisplaySpans(workspace, traceIds, spanIds)) {
                String trace = Objects.toString(row.get("trace_id"), null);
                String span = Objects.toString(row.get("span_id"), null);
                if (!traceIds.contains(trace) || span == null) {
                    continue;
                }
                if (row.get("http_method") instanceof String method && !"_OTHER".equals(method)
                        && HTTP_METHOD.matcher(method).matches()) {
                    methods.put(trace + "/" + span, method);
                }
                if (row.get("http_status") != null) {
                    codes.put(trace + "/" + span, Integer.valueOf(row.get("http_status").toString()));
                }
                trees.computeIfAbsent(trace, ignored -> new ArrayList<>()).add(new TraceExecutionTime.Span(span,
                        Objects.toString(row.get("parent_span_id"), null), Objects.toString(row.get("service_name"), null),
                        number(row.get("start_nanos")), number(row.get("duration_nano"))));
            }
            trees.forEach((trace, spans) -> executions.put(trace, spans.size() > TraceQueryRepository.DISPLAY_SPAN_LIMIT
                    ? TraceAnalytics.Execution.missing("limit") : TraceExecutionTime.calculate(spans)));
        } catch (RuntimeException unavailable) {
            missing = "unavailable";
        }
        var fallback = TraceAnalytics.Execution.missing(missing);
        var rows = page.content().stream().map(row -> row.withDisplay(new TraceAnalytics.SpanDisplay(
                codes.get(row.traceId() + "/" + row.spanId()), executions.getOrDefault(row.traceId(), fallback),
                methods.get(row.traceId() + "/" + row.spanId())))).toList();
        return new TraceAnalytics.Evidence<>(evidence.state(), evidence.window(), evidence.population(), evidence.coverage(),
                new TraceAnalytics.SpanPage(rows, page.totalElements(), page.pageIndex(), page.pageSize(), page.sort()));
    }

    private static Long number(Object value) {
        return value == null ? null : Long.valueOf(value.toString());
    }
}
