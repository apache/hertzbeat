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
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeSet;
import org.apache.hertzbeat.common.observability.dto.trace.TraceAnalytics.Execution;
import org.apache.hertzbeat.common.observability.dto.trace.TraceAnalytics.ServiceTime;

/** Partitions elapsed wall time among active leaf spans in an observed complete tree. */
public final class TraceExecutionTime {
    /** A measured interval in the request tree and the identity that receives its leaf time. */
    public record Span(String id, String parent, String service, Long start, Long duration) {
        long end() {
            return start + duration;
        }

        boolean isRoot() {
            return parent == null || parent.isEmpty() || "0000000000000000".equals(parent);
        }
    }

    private TraceExecutionTime() { }

    public static Execution calculate(List<Span> spans) {
        var attribution = spanNanos(spans);
        if (attribution.isEmpty()) {
            return Execution.missing("incomplete");
        }
        var times = attribution.get();
        var totals = new HashMap<String, Long>();
        spans.forEach(span -> totals.merge(span.service, times.get(span.id), Long::sum));
        return new Execution("complete", totals.entrySet().stream()
                .sorted(Map.Entry.<String, Long>comparingByValue().reversed().thenComparing(Map.Entry.comparingByKey()))
                .map(entry -> new ServiceTime(entry.getKey(), Long.toString(entry.getValue()))).toList());
    }

    static Optional<Map<String, Long>> spanNanos(List<Span> spans) {
        var byId = new HashMap<String, Span>();
        var children = new HashMap<String, List<Span>>();
        var times = new TreeSet<Long>();
        Span root = null;
        for (Span span : spans) {
            if (span.id == null || span.service == null || span.service.isBlank() || span.start == null
                    || span.start < 0 || span.duration == null || span.duration < 0
                    || span.start > Long.MAX_VALUE - span.duration || byId.put(span.id, span) != null) {
                return Optional.empty();
            }
            if (span.isRoot()) {
                if (root != null) {
                    return Optional.empty();
                }
                root = span;
            } else {
                children.computeIfAbsent(span.parent, ignored -> new ArrayList<>()).add(span);
            }
            times.add(span.start);
            times.add(span.end());
        }
        if (root == null || !connected(root, children, spans.size())) {
            return Optional.empty();
        }
        var totals = new HashMap<String, Long>();
        spans.forEach(span -> totals.put(span.id, 0L));
        var ordered = spans.stream().sorted(Comparator.comparing(Span::id)).toList();
        long previous = root.start;
        int remainderOffset = 0;
        for (long time : times) {
            if (time > previous) {
                var parents = new HashSet<String>();
                var active = new ArrayList<Span>();
                for (Span span : ordered) {
                    if (span.start <= previous && span.end() >= time) {
                        active.add(span);
                        parents.add(span.parent);
                    }
                }
                active.removeIf(span -> parents.contains(span.id));
                long interval = time - previous;
                long share = interval / active.size();
                int remainder = (int) (interval % active.size());
                // Rotate indivisible nanoseconds, conserving the exact duration of every interval.
                for (int index = 0; index < active.size(); index++) {
                    Span leaf = active.get((index + remainderOffset) % active.size());
                    totals.merge(leaf.id, share + (index < remainder ? 1 : 0), Long::sum);
                }
                remainderOffset = (remainderOffset + remainder) % active.size();
            }
            previous = time;
        }
        return Optional.of(totals);
    }

    private static boolean connected(Span root, Map<String, List<Span>> children, int expected) {
        var pending = new ArrayDeque<Span>();
        pending.add(root);
        int visited = 0;
        while (!pending.isEmpty()) {
            Span parent = pending.removeFirst();
            visited++;
            for (Span child : children.getOrDefault(parent.id, List.of())) {
                if (child.start < parent.start || child.end() > parent.end()) {
                    return false;
                }
                pending.add(child);
            }
        }
        return visited == expected;
    }
}
