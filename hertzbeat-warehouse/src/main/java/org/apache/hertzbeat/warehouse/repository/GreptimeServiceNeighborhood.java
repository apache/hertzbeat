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

import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository.ServiceGraphFocus;
import org.springframework.util.StringUtils;

/** Finds the exact one-hop endpoints before aggregating a two-hop neighborhood. */
final class GreptimeServiceNeighborhood {
    private static final String OUTBOUND = "outbound_neighbors";
    private static final String INBOUND = "inbound_neighbors";
    static final String USER_CALLS = "lower(source_service_name) NOT IN ('hertzbeat','apache-hertzbeat')"
            + " AND lower(target_service_name) NOT IN ('hertzbeat','apache-hertzbeat')";

    private GreptimeServiceNeighborhood() {
    }

    static String environment(String value) {
        return StringUtils.hasText(value) && !"all".equalsIgnoreCase(value.trim()) ? value.trim() : null;
    }

    static String reportedScope(GreptimeServiceSpans spans, String env,
                                boolean hideInternal, ServiceGraphFocus focus) {
        return scope(spans, env, hideInternal, focus, false);
    }

    static String peerScope(GreptimeServiceSpans spans, String env,
                            boolean hideInternal, ServiceGraphFocus focus) {
        return focus != null && focus.expandsDownstream()
                ? scope(spans, environment(env), hideInternal, focus, true)
                : GreptimePeerCalls.withPeers(spans.spans(), spans.start(), spans.end(), env, hideInternal);
    }

    private static String scope(GreptimeServiceSpans spans, String env,
                                boolean hideInternal, ServiceGraphFocus focus, boolean peerOutput) {
        String scoped = spans.spans() + spans.reported();
        boolean upstream = !peerOutput && focus.expandsUpstream();
        if (peerOutput || upstream) {
            scoped = GreptimePeerCalls.withPeers(scoped, spans.start(), spans.end(), env, hideInternal);
        }
        String userCalls = hideInternal ? " AND " + USER_CALLS : "";
        if (focus.expandsDownstream()) {
            scoped += ", " + OUTBOUND + " AS (SELECT DISTINCT target_service_name AS neighbor_name,"
                    + "target_namespace AS neighbor_ns,target_environment AS neighbor_env FROM reported WHERE "
                    + reportedEndpoint("source", focus, env) + userCalls + ")";
        }
        if (upstream) {
            // Inferred nodes can terminate a path, but only actual callers lead farther upstream.
            scoped += ", " + INBOUND + " AS (SELECT source_service_name AS neighbor_name,"
                    + "source_namespace AS neighbor_ns,source_environment AS neighbor_env FROM reported WHERE "
                    + reportedEndpoint("target", focus, env) + userCalls
                    + " UNION DISTINCT SELECT service_name,ns,env FROM peers WHERE "
                    + endpoint("peer_name", "peer_ns", "env", focus, env) + ")";
        }
        return scoped;
    }

    static String reportedEndpoint(String side, ServiceGraphFocus focus, String env) {
        return endpoint(side + "_service_name", side + "_namespace", side + "_environment", focus, env);
    }

    private static String endpoint(String name, String namespace, String environment, ServiceGraphFocus focus, String env) {
        String match = name + " = " + GreptimePeerCalls.literal(focus.service());
        if (focus.namespace() != null) {
            match += " AND COALESCE(" + namespace + ",'') = " + GreptimePeerCalls.literal(focus.namespace());
        }
        if (env != null) {
            match += " AND " + environment + " = " + GreptimePeerCalls.literal(env);
        }
        return "(" + match + ")";
    }

    static String outboundJoin(String name, String namespace, String env) {
        return join(OUTBOUND, name, namespace, env);
    }

    static String inboundJoin() {
        return join(INBOUND, "target_service_name", "target_namespace", "target_environment");
    }

    static String inOutboundScope(String match) {
        return "(" + match + " OR " + OUTBOUND + ".neighbor_name IS NOT NULL)";
    }

    static String inInboundScope(String match) {
        return "(" + match + " OR " + INBOUND + ".neighbor_name IS NOT NULL)";
    }

    private static String join(String neighbors, String name, String namespace, String env) {
        return " LEFT JOIN " + neighbors + " ON " + name + " = " + neighbors + ".neighbor_name"
                + " AND (" + namespace + " IS NOT DISTINCT FROM " + neighbors + ".neighbor_ns)"
                + " AND (" + env + " IS NOT DISTINCT FROM " + neighbors + ".neighbor_env)";
    }
}
