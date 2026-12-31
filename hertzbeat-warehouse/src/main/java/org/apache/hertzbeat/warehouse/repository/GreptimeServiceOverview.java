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

import static org.apache.hertzbeat.warehouse.repository.GreptimeMapWindow.number;
import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.literal;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.function.Supplier;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;

/** Service-map discovery from Greptime's computed calls, qualified by the requesting workspace. */
final class GreptimeServiceOverview {
    private final Function<String, List<Map<String, Object>>> query;
    private final GreptimeMapReads<Request, ServiceGraphPage> reads = new GreptimeMapReads<>();

    GreptimeServiceOverview(Function<String, List<Map<String, Object>>> query) {
        this.query = query;
    }

    ServiceGraphPage read(Request request, Function<GreptimeCallScope, ServiceGraphPage> load) {
        return reads.read(request, () -> {
            var input = request.input();
            input.checkBudget(query);
            Supplier<ServiceGraphPage> precise = () -> GreptimeCallScope.read(input.workspace(), input.start(), input.end(), query, scope -> {
                // Discovery can widen the scan on any attempt, even for an already known trace.
                scope.checkExpandedBudget(query);
                return load.apply(scope);
            });
            if (!request.after().isEmpty() || input.firstBucket() >= input.afterBuckets()
                    || query.apply(GreptimeSemanticGraphQueryRepository.CAPABILITY_SQL).isEmpty() || !input.singleTraceSource(query)) {
                return precise.get();
            }
            long before = input.eligibleCalls(query, request.hideInternal(), false);
            if (before < 0) {
                return precise.get();
            }
            var graph = query.apply(request.graphSql());
            if (graph.size() > ServiceGraphPage.BATCH) {
                return precise.get();
            }
            var calls = qualify(graph, query.apply(request.callsSql(true)))
                    .orElseGet(() -> query.apply(request.callsSql(false)));
            var peers = query.apply(request.peersSql());
            if (calls.size() + peers.size() > ServiceGraphPage.BATCH
                    || input.eligibleCalls(query, request.hideInternal(), true) != before || !input.singleTraceSource(query)) {
                return precise.get();
            }
            // A parent or wrapper outside this window also affects attribution and peer suppression.
            var scope = GreptimeCallScope.general(input.workspace(), input.start(), input.end()).discoverOutsideTraces(query);
            if (!scope.outsideTraces().isEmpty()) {
                return precise.get();
            }
            var rows = new ArrayList<>(calls);
            rows.addAll(peers);
            return new ServiceGraphPage(List.copyOf(rows), null);
        });
    }

    private record Edge(Object source, Object target) {
    }

    // All eligible scoped pairs must be a subset of the corresponding native bucket.
    // Matching cardinality proves coverage. Any disagreement (backfill, duplicate,
    // namespace collision or cross-window child) requires a scoped aggregate instead.
    static Optional<List<Map<String, Object>>> qualify(List<Map<String, Object>> graph, List<Map<String, Object>> scoped) {
        var candidates = new HashMap<Edge, Map<String, Object>>();
        for (var row : graph) {
            if (!(row.get("confidence") instanceof Number confidence)) {
                throw new TelemetryStorageUnavailableException();
            }
            if (confidence.doubleValue() == 1.0) {
                var key = new Edge(row.get("src_id"), row.get("dst_id"));
                if (candidates.put(key, row) != null) {
                    return Optional.empty();
                }
            }
        }
        var result = new ArrayList<Map<String, Object>>();
        for (var evidence : scoped) {
            var key = new Edge(evidence.get("source_service_name"), evidence.get("target_service_name"));
            long paired = number(evidence, "paired_count");
            long requests = number(evidence, "extra_count");
            long errors = number(evidence, "extra_errors");
            long durations = number(evidence, "extra_durations");
            long nanos = number(evidence, "extra_nanos");
            if (paired > 0) {
                var call = candidates.remove(key);
                if (call == null || number(call, "requests") != paired || number(call, "durations") != paired
                        || !(call.get("seconds") instanceof Number seconds) || !Double.isFinite(seconds.doubleValue())
                        || seconds.doubleValue() < 0 || number(call, "errors") > paired) {
                    return Optional.empty();
                }
                requests = Math.addExact(requests, number(call, "requests"));
                errors = Math.addExact(errors, number(call, "errors"));
                durations = Math.addExact(durations, number(call, "durations"));
                nanos = Math.addExact(nanos, Math.round(seconds.doubleValue() * 1_000_000_000D));
            }
            if (errors > requests || requests <= 0 || durations > requests || nanos < 0) {
                throw new TelemetryStorageUnavailableException();
            }
            var edge = new HashMap<>(evidence);
            edge.put("request_count", requests);
            edge.put("error_count", errors);
            edge.put("duration_count", durations);
            edge.put("duration_sum_nano", nanos);
            edge.put("latency_avg_ms", durations == 0 ? null : (double) nanos / durations / 1_000_000D);
            result.add(edge);
        }
        return Optional.of(result);
    }

    record Request(GreptimeMapWindow input, String environment, boolean hideInternal, String after, Integer rankedLimit) {
        String graphSql() {
            return "SELECT src_id,dst_id,confidence,SUM(request_count) AS requests,SUM(error_count) AS errors,"
                    + "SUM(duration_count) AS durations,SUM(duration_sum) AS seconds FROM "
                    + GreptimeSemanticGraphQueryRepository.RELATIONSHIP_TABLE
                    + " WHERE rel_type='calls' AND src_type='service' AND dst_type='service' AND provenance='trace' AND confidence=1.0"
                    + " AND unmatched_count IS NOT NULL AND observed_at >= to_timestamp_millis(" + input.firstBucket() + ")"
                    + " AND observed_at < to_timestamp_millis(" + input.afterBuckets() + ")"
                    + (hideInternal ? " AND lower(src_id) NOT IN ('hertzbeat','apache-hertzbeat')"
                            + " AND lower(dst_id) NOT IN ('hertzbeat','apache-hertzbeat')" : "")
                    + " GROUP BY src_id,dst_id,confidence LIMIT " + (ServiceGraphPage.BATCH + 1);
        }

        String callsSql(boolean corrections) {
            var filters = new ArrayList<String>();
            String env = GreptimeServiceNeighborhood.environment(environment);
            if (env != null) {
                filters.add("(source_environment = " + literal(env) + " OR target_environment = " + literal(env) + ")");
            }
            if (hideInternal) {
                filters.add(GreptimeServiceNeighborhood.USER_CALLS);
            }
            var aggregate = GreptimeServiceSpans.aggregateReported(
                    GreptimeServiceSpans.overviewSpans(input.workspace(), input.window(), false, hideInternal)
                            + GreptimeServiceSpans.directEvidence(input.firstBucket(), input.afterBuckets()), "", filters, corrections);
            return ServiceGraphPage.query(aggregate.toString(), false, "", ServiceGraphPage.BATCH + 1);
        }

        String peersSql() {
            String scoped = GreptimeServiceSpans.overviewSpans(input.workspace(), input.window(), true, hideInternal);
            var peers = GreptimePeerCalls.withPeers(scoped, input.start(), input.end(), environment, hideInternal);
            return ServiceGraphPage.query(GreptimePeerCalls.grouped(peers, null, List.of()), true, "", ServiceGraphPage.BATCH + 1);
        }
    }
}
