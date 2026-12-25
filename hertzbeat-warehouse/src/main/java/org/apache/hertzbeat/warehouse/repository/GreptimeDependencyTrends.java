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
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

/** Bins the displayed dependency rows together. Row indexes refer to the ordered caller-provided list. */
public final class GreptimeDependencyTrends {
    public static final int MAX_CALLS = 32;
    private static final Set<String> PEER_BASES = Set.of("peer.service", "db.namespace", "db.system",
            "messaging.destination", "messaging.system", "server.address");

    private GreptimeDependencyTrends() {
    }

    /** Exact OTLP identity within the authenticated workspace. */
    public record Endpoint(String name, String namespace, String environment) {
        public Endpoint {
            namespace = empty(namespace);
            environment = empty(environment);
        }

        public boolean valid() {
            return text(name, 128) && !name.isBlank() && optional(namespace, 128) && optional(environment, 128);
        }
    }

    /** A directed call with optional outbound peer evidence. */
    public record Call(Endpoint source, Endpoint target, String peerTechnology, String peerBasis) {
        private boolean inferred() {
            return peerTechnology != null;
        }

        private boolean valid() {
            if (source == null || target == null || !source.valid() || !target.valid()) {
                return false;
            }
            if (!inferred()) {
                return peerBasis == null && !source.equals(target);
            }
            return text(peerTechnology, 64) && !peerTechnology.isBlank() && peerBasis != null && PEER_BASES.contains(peerBasis)
                    && (target.namespace().isEmpty() || peerBasis.equals("peer.service"))
                    && source.environment().equals(target.environment());
        }
    }

    /** Observed counts in a time bucket for one requested row. */
    public record Bucket(int row, long start, long requests, long errors) {
    }

    public static boolean valid(List<Call> calls) {
        return calls != null && !calls.isEmpty() && calls.size() <= MAX_CALLS
                && calls.stream().allMatch(call -> call != null && call.valid());
    }

    static String sql(GreptimeCallScope spans, boolean hideInternal, List<Call> calls) {
        if (!valid(calls)) {
            throw new IllegalArgumentException("Invalid dependency selection");
        }
        long step = Math.max(1, Math.ceilDiv(spans.end() - spans.start(), 24L));
        return matched(spans, hideInternal, calls)
                + " SELECT idx, CAST(date_bin(INTERVAL '" + step + " milliseconds', timestamp, to_timestamp_millis("
                + spans.start() + ")) AS BIGINT) AS bucket_ns, COUNT(*) AS requests,"
                + " SUM(CASE WHEN span_status_code IN ('STATUS_CODE_ERROR','ERROR') THEN 1 ELSE 0 END) AS errors"
                + " FROM matched GROUP BY 1,2 ORDER BY 1,2";
    }

    static String matched(GreptimeCallScope spans, boolean hideInternal, List<Call> calls) {
        boolean inferred = calls.stream().anyMatch(Call::inferred);
        String environment = calls.getFirst().source().environment();
        boolean sameEnvironment = calls.stream().allMatch(call -> Objects.equals(call.source().environment(), environment)
                && Objects.equals(call.target().environment(), environment));
        var measuredServices = calls.stream().map(call -> (call.inferred() ? call.source() : call.target()).name()).toList();
        String scope = spans.spans(measuredServices);
        if (inferred) {
            scope = GreptimePeerCalls.withPeers(scope, spans.start(), spans.end(), sameEnvironment ? environment : null, hideInternal);
        }
        String requested = IntStream.range(0, calls.size()).mapToObj(index -> values(index, calls.get(index))).collect(Collectors.joining(","));
        var parts = new ArrayList<String>(2);
        if (calls.stream().anyMatch(call -> !call.inferred())) {
            scope += spans.reported();
            parts.add(reported(hideInternal));
        }
        if (inferred) {
            parts.add("SELECT r.idx,p.timestamp,p.span_status_code,p.duration_nano,NULLIF(p.span_name,'') AS operation,"
                    + GreptimeServiceSpans.resource("p") + " AS resource,p.trace_id,p.span_id,p.timestamp AS sample_time"
                    + " FROM peers p JOIN requested r ON p.service_name=r.src AND COALESCE(p.ns,'')=r.sns AND COALESCE(p.env,'')=r.senv"
                    + " AND p.peer_name=r.dst AND COALESCE(p.peer_ns,'')=r.dns AND p.technology=r.tech AND p.basis=r.basis");
        }
        return scope + ", requested(idx,src,sns,senv,dst,dns,denv,tech,basis) AS (VALUES " + requested
                + "), matched AS (" + String.join(" UNION ALL ", parts) + ")";
    }

    private static String reported(boolean hideInternal) {
        return """
                SELECT r.idx,c.timestamp,c.span_status_code,c.duration_nano,c.operation,c.resource,c.trace_id,c.span_id,c.sample_time
                FROM reported c JOIN requested r
                ON c.source_service_name = r.src AND COALESCE(c.source_namespace,'') = r.sns AND COALESCE(c.source_environment,'') = r.senv
                AND c.target_service_name = r.dst AND COALESCE(c.target_namespace,'') = r.dns AND COALESCE(c.target_environment,'') = r.denv
                WHERE r.tech = ''
                """ + (hideInternal ? " AND lower(c.source_service_name) NOT IN ('hertzbeat','apache-hertzbeat')"
                        + " AND lower(c.target_service_name) NOT IN ('hertzbeat','apache-hertzbeat')" : "");
    }

    private static String values(int index, Call call) {
        Endpoint s = call.source();
        Endpoint t = call.target();
        return "(" + index + "," + java.util.stream.Stream.of(s.name(), s.namespace(), s.environment(), t.name(),
                t.namespace(), t.environment(), call.peerTechnology(), call.peerBasis())
                .map(value -> "'" + empty(value).replace("'", "''") + "'").collect(Collectors.joining(",")) + ")";
    }

    private static String empty(String value) {
        return Objects.toString(value, "");
    }

    private static boolean text(String value, int max) {
        return value != null && value.length() <= max && value.chars().noneMatch(Character::isISOControl);
    }

    private static boolean optional(String value, int max) {
        return value == null || text(value, max);
    }
}
