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

package org.apache.hertzbeat.warehouse.repository;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.RequestSamples;

/** Sampled service paths rooted at individual invocations of one endpoint. */
public record GreptimeEndpointFlow(long requests, int sampled, List<Invocation> flows) {
    private static final int MAX_VISITS = 4096;

    /** A service entry or an attributed outbound peer with its original trace evidence. */
    public record Resource(String service, String namespace, String environment, String resource, String evidence,
                           String technology, String spanId, long sampleTime) {
        boolean sameService(Resource other) {
            return Objects.equals(service, other.service) && Objects.equals(namespace, other.namespace)
                    && Objects.equals(environment, other.environment);
        }
    }

    /** Parent index in this invocation, with -1 for the first observed ancestor. */
    public record Visit(int parent, Resource at) { }

    /** The center index identifies the selected server invocation between its ancestors and descendants. */
    public record Invocation(String traceId, int center, List<Visit> visits) { }

    static GreptimeEndpointFlow read(GreptimeSqlQueryExecutor executor, String workspace, RequestSamples samples) {
        if (samples.rows().isEmpty()) {
            return new GreptimeEndpointFlow(samples.total(), 0, List.of());
        }
        String traceIds = samples.rows().stream().map(row -> row.traceId()).distinct()
                .map(GreptimePeerCalls::literal).collect(Collectors.joining(","));
        String scoped = "WITH counted AS (SELECT s.*,COUNT(*) OVER (PARTITION BY trace_id) AS trace_size FROM "
                + GreptimeServiceSpans.observationsForTraces(workspace, traceIds) + " s),"
                + " scoped AS (SELECT * FROM counted WHERE trace_size <= " + TraceQueryRepository.DISPLAY_SPAN_LIMIT + ")";
        String sql = GreptimePeerCalls.withPeers(scoped, null, null, null, false)
                + " SELECT s.trace_id,s.span_id,s.parent_span_id,s.service_name,s.ns,s.env,s.span_kind,"
                + GreptimeServiceSpans.resource("s") + " AS resource,"
                + GreptimePeerCalls.attribute("s.resource_attributes", "service.type") + " AS reported_type,"
                + "CAST(s.timestamp AS BIGINT) AS sample_ns,p.peer_name,p.peer_ns,p.technology,p.basis"
                + " FROM scoped s LEFT JOIN peers p ON p.trace_id=s.trace_id AND p.span_id=s.span_id"
                + " ORDER BY s.trace_id,s.timestamp,s.span_id";
        return project(samples, executor.executeStrict(sql));
    }

    static GreptimeEndpointFlow project(RequestSamples samples, List<Map<String, Object>> rows) {
        var traces = new HashMap<String, Tree>();
        for (var row : rows) {
            traces.computeIfAbsent((String) row.get("trace_id"), ignored -> new Tree()).add(Span.from(row));
        }
        var flows = new ArrayList<Invocation>();
        int visits = 0;
        for (var request : samples.rows()) {
            var tree = traces.get(request.traceId());
            if (tree != null) {
                var flow = tree.invocation(request.traceId(), request.spanId());
                if (flow != null && visits + flow.visits.size() <= MAX_VISITS) {
                    flows.add(flow);
                    visits += flow.visits.size();
                }
            }
        }
        return new GreptimeEndpointFlow(samples.total(), samples.rows().size(), flows);
    }

    private record Span(String parent, String kind, Resource reported, Resource peer) {
        static Span from(Map<String, Object> row) {
            String id = (String) row.get("span_id");
            long time = ((Number) row.get("sample_ns")).longValue() / 1_000_000L;
            String resource = (String) row.get("resource");
            var service = new Resource((String) row.get("service_name"), (String) row.get("ns"), (String) row.get("env"),
                    resource, "parent-span", (String) row.get("reported_type"), id, time);
            var peer = row.get("peer_name") == null ? null : new Resource((String) row.get("peer_name"), (String) row.get("peer_ns"),
                    null, resource, (String) row.get("basis"), (String) row.get("technology"), id, time);
            return new Span((String) row.get("parent_span_id"), Objects.toString(row.get("span_kind"), "").replace("SPAN_KIND_", ""), service, peer);
        }

        boolean receiver() {
            return "SERVER".equals(kind) || "CONSUMER".equals(kind);
        }

        boolean sender() {
            return "CLIENT".equals(kind) || "PRODUCER".equals(kind);
        }
    }

    private static final class Tree {
        private final Map<String, Span> spans = new HashMap<>();
        private final Map<String, List<Span>> children = new HashMap<>();

        void add(Span span) {
            spans.put(span.reported.spanId, span);
            children.computeIfAbsent(span.parent, ignored -> new ArrayList<>()).add(span);
        }

        Invocation invocation(String traceId, String id) {
            var start = spans.get(id);
            if (start == null) {
                return null;
            }
            var ancestors = new ArrayList<Resource>();
            ancestors.add(start.reported);
            var seen = new HashSet<String>();
            seen.add(id);
            for (var p = spans.get(start.parent); p != null; p = spans.get(p.parent)) {
                if (!seen.add(p.reported.spanId)) {
                    return null;
                }
                if (p.reported.service == null || p.reported.service.isEmpty()) {
                    break;
                }
                if (!p.reported.sameService(ancestors.getLast())) {
                    ancestors.add(p.reported);
                } else if (ancestors.size() > 1 && p.receiver()) {
                    ancestors.set(ancestors.size() - 1, p.reported);
                }
            }
            Collections.reverse(ancestors);
            var visits = new ArrayList<Visit>();
            ancestors.forEach(at -> visits.add(new Visit(visits.size() - 1, at)));
            int center = visits.size() - 1;
            collect(start, center, visits);
            return new Invocation(traceId, center, visits);
        }

        // A reported receiver can sit below several local INTERNAL wrappers. It supersedes the client's inferred destination.
        private boolean collect(Span span, int owner, List<Visit> visits) {
            boolean hasReceiver = false;
            for (var child : children.getOrDefault(span.reported.spanId, List.of())) {
                if (child.reported.sameService(span.reported)) {
                    boolean nestedReceiver = collect(child, owner, visits);
                    hasReceiver |= nestedReceiver && !child.sender();
                } else if (child.receiver() && child.reported.service != null && !child.reported.service.isEmpty()) {
                    int index = visits.size();
                    visits.add(new Visit(owner, child.reported));
                    collect(child, index, visits);
                    hasReceiver = true;
                }
            }
            if (span.peer != null && (!hasReceiver || "PRODUCER".equals(span.kind))) {
                visits.add(new Visit(owner, span.peer));
            }
            return hasReceiver;
        }
    }
}
