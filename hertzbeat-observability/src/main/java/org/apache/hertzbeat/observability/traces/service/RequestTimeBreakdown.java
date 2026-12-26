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

package org.apache.hertzbeat.observability.traces.service;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.RequestSamples;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository;

/** Observed request wall time attributed using the Trace view's concurrent leaf-time policy. */
public record RequestTimeBreakdown(long requests, int sampled, int measured, int limitSkipped, long bucketWidthMs,
                                   List<Bucket> buckets) {
    /** Elapsed time assigned to a single service and resource across the measured requests. */
    public record Part(String service, String namespace, String environment, String resource, double totalMs) { }

    /** Only requests with a measurable tree contribute to the bucket denominator. */
    public record Bucket(long start, int measured, List<Part> parts) { }

    private record Operation(String service, String namespace, String environment, String resource) { }

    private record TimedSpan(String id, String parent, Operation operation, Long start, Long duration) {
        static TimedSpan from(Map<String, Object> row) {
            var operation = new Operation((String) row.get("service_name"), (String) row.get("service_namespace"),
                    (String) row.get("environment"), (String) row.get("resource"));
            return new TimedSpan((String) row.get("span_id"), (String) row.get("parent_span_id"), operation,
                    nanos(row.get("start_nanos")), nanos(row.get("duration_nano")));
        }

        private static Long nanos(Object value) {
            return value instanceof Number number ? number.longValue() : null;
        }
    }

    public static RequestTimeBreakdown read(RequestSamples requests, TraceQueryRepository repository,
                                            String workspace, long start) {
        long width = requests.bucketWidthMs();
        if (requests.rows().isEmpty()) {
            return new RequestTimeBreakdown(requests.total(), 0, 0, 0, width, List.of());
        }
        var traces = new HashSet<String>();
        var requestedSpans = new HashSet<String>();
        requests.rows().forEach(sample -> {
            traces.add(sample.traceId());
            requestedSpans.add(sample.spanId());
        });
        var trees = new HashMap<String, Tree>();
        for (var row : repository.queryDisplaySpans(workspace, traces, requestedSpans)) {
            trees.computeIfAbsent((String) row.get("trace_id"), ignored -> new Tree()).add(TimedSpan.from(row));
        }
        var buckets = new TreeMap<Long, Totals>();
        int measured = 0;
        int limited = 0;
        for (var sample : requests.rows()) {
            var tree = trees.get(sample.traceId());
            if (tree == null) {
                continue;
            }
            if (tree.rows > TraceQueryRepository.DISPLAY_SPAN_LIMIT) {
                limited++;
                continue;
            }
            var execution = TraceExecutionTime.spanNanos(tree.request(sample.spanId()));
            if (execution.isPresent()) {
                long bucket = start + (sample.timeMillis() - start) / width * width;
                var totals = buckets.computeIfAbsent(bucket, ignored -> new Totals());
                totals.measured++;
                measured++;
                execution.get().forEach((id, nanos) ->
                        totals.time.merge(tree.spans.get(id).operation(), nanos / 1_000_000.0, Double::sum));
            }
        }
        return new RequestTimeBreakdown(requests.total(), requests.rows().size(), measured, limited, width,
                buckets.entrySet().stream().map(entry -> entry.getValue().bucket(entry.getKey())).toList());
    }

    private static final class Tree {
        private final Map<String, TimedSpan> spans = new HashMap<>();
        private final Map<String, List<TimedSpan>> children = new HashMap<>();
        private int rows;

        void add(TimedSpan span) {
            rows++;
            spans.put(span.id(), span);
            children.computeIfAbsent(span.parent(), ignored -> new ArrayList<>()).add(span);
        }

        List<TraceExecutionTime.Span> request(String rootId) {
            var root = spans.get(rootId);
            if (root == null || rows != spans.size()) {
                return List.of();
            }
            var queue = new ArrayDeque<TimedSpan>();
            var seen = new HashSet<String>();
            var branch = new ArrayList<TraceExecutionTime.Span>();
            queue.add(root);
            while (!queue.isEmpty()) {
                var span = queue.removeFirst();
                if (!seen.add(span.id())) {
                    return List.of();
                }
                branch.add(new TraceExecutionTime.Span(span.id(), span == root ? null : span.parent(), span.operation().service(),
                        span.start(), span.duration()));
                queue.addAll(children.getOrDefault(span.id(), List.of()));
            }
            return branch;
        }
    }

    private static final class Totals {
        private final Map<Operation, Double> time = new LinkedHashMap<>();
        private int measured;

        Bucket bucket(long start) {
            var parts = time.entrySet().stream().map(entry -> {
                var op = entry.getKey();
                return new Part(op.service(), op.namespace(), op.environment(), op.resource(), entry.getValue());
            }).sorted(Comparator.comparingDouble(Part::totalMs).reversed().thenComparing(Part::service)).toList();
            return new Bucket(start, measured, parts);
        }
    }
}
