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

package org.apache.hertzbeat.manager.service.entity;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.apache.hertzbeat.manager.pojo.dto.EntityTopologyGraphInfo;
import org.apache.hertzbeat.manager.pojo.dto.EntityTopologyGraphInfo.Edge;
import org.apache.hertzbeat.manager.pojo.dto.EntityTopologyGraphInfo.Node;
import org.apache.hertzbeat.manager.pojo.dto.EntityTopologyGraphInfo.RedMetrics;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository.ServiceGraphFocus;
import org.springframework.stereotype.Service;

/** Service deployments and inferred dependencies can be investigated before catalog registration. */
@Service
public class ServiceRelationQueryService {
    private static final String SOURCE = "otlp-trace-call";
    private final TraceQueryRepository traceRepository;

    public ServiceRelationQueryService(TraceQueryRepository traceRepository) {
        this.traceRepository = traceRepository;
    }

    /** A batch of edges, the continuation for its request scope, and the times of its selected samples. */
    public record Page(EntityTopologyGraphInfo graph, String nextCursor, Map<String, Long> sampleTimes) {
    }

    public Page relations(String workspace, long start, long end, String environment, ServiceGraphFocus focus,
                          boolean hideInternal, String relationType, String after) {
        int depth = focus == null ? 1 : focus.depth();
        var cursor = ServiceRelationCursor.of(workspace, environment, start, end, focus == null ? null : focus.service(),
                focus == null ? null : focus.namespace(), focus == null ? null : focus.direction(), depth, hideInternal, relationType);
        String position = cursor.position(after);
        var graph = new EntityTopologyGraphInfo();
        graph.setApiBacked(true);
        graph.setDepth(depth);
        graph.setSourceKinds(List.of(SOURCE));
        if (relationType != null && !relationType.isBlank() && !"trace-call".equalsIgnoreCase(relationType)) {
            return new Page(graph, null, Map.of());
        }
        var page = traceRepository.serviceGraphPage(start, end, environment, workspace, focus, hideInternal, position);
        Map<String, Node> nodes = new LinkedHashMap<>();
        Map<String, Long> times = new LinkedHashMap<>();
        for (var row : page.rows()) {
            var source = endpoint(workspace, row, "source", false);
            var target = endpoint(workspace, row, "target", row.get("peer_basis") != null);
            nodes.computeIfAbsent(source.nodeId(), id -> node(source));
            nodes.computeIfAbsent(target.nodeId(), id -> node(target));
            Edge edge = edge(source, target, row, end - start);
            graph.getEdges().add(edge);
            times.put(edge.getId(), ((Number) row.get("sample_time_ns")).longValue() / 1_000_000L);
        }
        graph.setNodes(List.copyOf(nodes.values()));
        graph.getEdgePage().setTotalElements(graph.getEdges().size());
        return new Page(graph, cursor.next(page.nextKey()), times);
    }

    private ObservedService endpoint(String workspace, Map<String, Object> row, String side, boolean peer) {
        return new ObservedService(workspace, (String) row.get(side + "_environment"), (String) row.get(side + "_namespace"),
                (String) row.get(side + "_service_name"), peer ? (String) row.get("peer_technology") : null,
                peer ? (String) row.get("peer_basis") : null);
    }

    private Node node(ObservedService endpoint) {
        boolean peer = endpoint.peerBasis() != null;
        return new Node(endpoint.nodeId(), null, endpoint.name(), peer ? endpoint.peerTechnology() : "service",
                Objects.toString(endpoint.namespace(), ""), Objects.toString(endpoint.environment(), ""), "unknown", false,
                peer ? List.of(SOURCE, "inferred-peer", endpoint.peerBasis()) : List.of(SOURCE), new RedMetrics());
    }

    private Edge edge(ObservedService source, ObservedService target, Map<String, Object> row, long windowMillis) {
        long calls = ((Number) row.get("request_count")).longValue();
        long errors = ((Number) row.get("error_count")).longValue();
        String trace = (String) row.get("sample_trace_id");
        var metrics = new RedMetrics(calls * 1000.0 / windowMillis, calls, (double) errors / calls, errors,
                decimal(row.get("latency_p95_ms")), decimal(row.get("latency_avg_ms")), null);
        return new Edge(source.edgeIdTo(target), null, source.nodeId(), target.nodeId(), null, null,
                "trace:" + trace, trace, (String) row.get("sample_span_id"), instant(row, "first_seen_ns"),
                instant(row, "last_seen_ns"), "trace-call", SOURCE, errors > 0 ? "error" : "observed", null,
                target.peerBasis() == null ? List.of(SOURCE) : List.of(SOURCE, "inferred-peer", target.peerBasis()), metrics);
    }

    private String instant(Map<String, Object> row, String field) {
        return Instant.ofEpochSecond(0, ((Number) row.get(field)).longValue()).toString();
    }

    private Double decimal(Object value) {
        return value instanceof Number number ? number.doubleValue() : null;
    }
}
