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

package org.apache.hertzbeat.manager.service.impl;

import static org.apache.hertzbeat.manager.service.impl.WorkspaceIncidentService.require;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

/** Projects native read dependencies from an already validated graph. No formula values are evaluated here. */
final class IncidentMetricOperands {
    /** A native console read, including any measured observation input to a formula. */
    record Input(String ref, long seconds, boolean observations) { }

    private enum Timeline {
        NONE, BUCKETS, GROUPED, PHYSICAL
    }

    private static final Pattern IDENTIFIER = Pattern.compile("[a-z][a-z0-9_]*");
    private static final Map<String, Long> ELAPSED = Map.of("hour_before", 3600L, "day_before", 86400L,
            "week_before", 604800L, "month_before", 2419200L);
    private static final Set<String> RATES = Set.of("dt", "diff", "monotonic_diff", "derivative", "per_second", "per_minute", "per_hour");
    private static final Set<String> COUNTS = Set.of("count_nonzero", "count_nonzero_finite", "count_not_null");

    private final Map<String, JsonNode> rows = new HashMap<>();
    private final Map<String, Source> sources = new HashMap<>();
    private final Set<Input> inputs = new HashSet<>();
    private final String firstRef;
    private long remaining = 8192;

    private IncidentMetricOperands(JsonNode plan) {
        for (var row : plan.get("queries")) {
            rows.put(row.get("refId").asString(), row);
        }
        firstRef = plan.at("/queries/0/refId").asString();
    }

    static Set<Input> required(JsonNode plan, long start, long end) {
        var projection = new IncidentMetricOperands(plan);
        var window = List.of(new IncidentCalendarWindow(start, end, 0));
        projection.rows.keySet().forEach(ref -> projection.source(ref, window, 0));
        for (var formula : plan.get("formulas")) {
            var authored = scan(formula.get("expression").asString());
            var bound = projection.bind(authored, window, 0);
            projection.observe(bound, bound.timeline());
        }
        return projection.inputs;
    }

    // Operator precedence does not affect native reads. Keep function nesting and source references only.
    private static Operand scan(String source) {
        var nodes = new ArrayList<Operand>();
        var matcher = IDENTIFIER.matcher(source);
        int cursor = 0;
        while (matcher.find(cursor)) {
            String name = matcher.group();
            cursor = matcher.end();
            if (name.length() == 1) {
                nodes.add(new Operand(name, List.of(), List.of()));
                continue;
            }
            int open = source.indexOf('(', cursor);
            require(open >= 0);
            int depth = 1;
            int argument = open + 1;
            var args = new ArrayList<String>();
            for (cursor = argument; cursor < source.length() && depth > 0; cursor++) {
                char ch = source.charAt(cursor);
                if (ch == '(') {
                    depth++;
                } else if (ch == ')') {
                    depth--;
                }
                if (depth == 0 || depth == 1 && ch == ',') {
                    args.add(source.substring(argument, cursor).strip());
                    argument = cursor + 1;
                }
            }
            require(depth == 0 && !args.isEmpty());
            boolean shift = "calendar_shift".equals(name) || "timeshift".equals(name);
            nodes.add(new Operand(name, (shift ? args.subList(0, 1) : args).stream().map(IncidentMetricOperands::scan).toList(), args));
        }
        return nodes.size() == 1 ? nodes.getFirst() : new Operand("", nodes, List.of());
    }

    private record Operand(String name, List<Operand> children, List<String> arguments) {
        Timeline timeline() {
            if (RATES.contains(name) || COUNTS.contains(name) || name.startsWith("ewma") || name.startsWith("median")) {
                return Timeline.GROUPED;
            }
            if ("throughput".equals(name)) {
                return Timeline.BUCKETS;
            }
            Timeline inherited = "exclude_null".equals(name) ? Timeline.BUCKETS : Timeline.NONE;
            for (Operand child : children) {
                Timeline timeline = child.timeline();
                if (timeline == Timeline.GROUPED) {
                    return timeline;
                }
                if (timeline != Timeline.NONE) {
                    inherited = timeline;
                }
            }
            return inherited;
        }

        Timeline childTimeline(Timeline inherited) {
            if (RATES.contains(name)) {
                return Timeline.PHYSICAL;
            }
            if (COUNTS.contains(name)) {
                return Timeline.GROUPED;
            }
            return "throughput".equals(name) ? children.getFirst().timeline() : inherited;
        }
    }

    // An irregular calendar expression exposes a reference to its own evaluation timeline.
    private record Source(JsonNode row, Set<Input> reads, Operand calendar) {
        boolean raw() {
            return row == null || !row.has("rollup") && !row.has("rollupPlan")
                    && "raw".equals(row.path("temporalAggregation").asString("raw"));
        }
    }

    private void use(long units) {
        remaining -= units;
        if (remaining < 0) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE, "Graph requires too many source intervals");
        }
    }

    private Operand reference(Source source) {
        String id = "#" + sources.size();
        sources.put(id, source);
        return new Operand(id, List.of(), List.of());
    }

    private Operand source(String ref, List<IncidentCalendarWindow> windows, long seconds) {
        use(1 + windows.size());
        var row = rows.get(ref);
        var reads = new HashSet<Input>();
        long rowOffset = seconds + row.path("timeShiftSeconds").asLong(0);
        for (var window : windows) {
            reads.add(new Input(ref, window.seconds() + rowOffset, false));
        }
        inputs.addAll(reads);
        return reference(new Source(row, reads, null));
    }

    private Operand bind(Operand node, List<IncidentCalendarWindow> windows, long seconds) {
        use(1);
        if (rows.containsKey(node.name())) {
            return source(node.name(), windows, seconds);
        }
        if ("calendar_shift".equals(node.name())) {
            return calendar(node, windows, seconds);
        }
        if (ELAPSED.containsKey(node.name()) || "timeshift".equals(node.name())) {
            long offset = "timeshift".equals(node.name())
                    ? new BigDecimal(node.arguments().get(1).replaceAll("[^0-9.-]", "")).negate().longValueExact() : ELAPSED.get(node.name());
            return bind(node.children().getFirst(), windows, seconds + offset);
        }
        return new Operand(node.name(), node.children().stream().map(child -> bind(child, windows, seconds)).toList(), List.of());
    }

    private Operand calendar(Operand node, List<IncidentCalendarWindow> parents, long seconds) {
        var history = new ArrayList<IncidentCalendarWindow>();
        var offsets = new HashSet<Long>();
        long uncovered = 0;
        for (var parent : parents) {
            uncovered += parent.to() - parent.from() + 1;
            var display = parent.shift(seconds);
            if (display.to() < 0) {
                continue;
            }
            use(1 + (parent.to() - parent.from()) / 86400000L);
            var valid = new IncidentCalendarWindow(Math.max(0, display.from()), display.to(), display.seconds());
            for (var part : valid.calendar(node.arguments().get(1), node.arguments().get(2))) {
                uncovered -= part.to() - part.from() + 1;
                offsets.add(part.seconds() - parent.seconds());
                history.add(part);
            }
        }
        var expression = node.children().getFirst();
        if (uncovered == 0 && offsets.size() == 1) {
            return bind(expression, parents, offsets.iterator().next());
        }
        var bound = bind(expression, history, 0);
        Source base = firstSource(bound);
        if (base == null) {
            // A calendar constant takes its measurement timestamps from the first authored source.
            source(firstRef, history, 0);
        }
        observe(bound, bound.timeline());
        return reference(new Source(base == null ? null : base.row(), Set.of(), bound));
    }

    private Source firstSource(Operand node) {
        Source source = sources.get(node.name());
        for (var child : node.children()) {
            if (source == null) {
                source = firstSource(child);
            }
        }
        return source;
    }

    private void observe(Operand node, Timeline timeline) {
        use(1);
        var source = sources.get(node.name());
        if (source == null) {
            for (var child : node.children()) {
                observe(child, node.childTimeline(timeline));
            }
            return;
        }
        if (timeline != Timeline.PHYSICAL && !(timeline == Timeline.GROUPED && source.raw())) {
            return;
        }
        if (source.calendar() != null) {
            Timeline inner = source.calendar().timeline();
            observe(source.calendar(), inner == Timeline.NONE ? timeline : inner);
        } else if (source.raw() || source.row().has("rollupPlan")) {
            source.reads().forEach(read -> inputs.add(new Input(read.ref(), read.seconds(), true)));
        }
    }
}
