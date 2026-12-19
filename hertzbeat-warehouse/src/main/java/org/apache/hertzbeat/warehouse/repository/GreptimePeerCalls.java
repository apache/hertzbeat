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

import java.util.Collection;
import java.util.stream.Collectors;

/** Native outbound observations. A queue and its instrumented consumer are distinct destinations. */
final class GreptimePeerCalls {
    private GreptimePeerCalls() {
    }

    static String attribute(String column, String key) {
        return "NULLIF(json_get_string(" + column + ", '$[\"" + key + "\"]'), '')";
    }

    static String literal(String value) {
        return "'" + value.replace("'", "''") + "'";
    }

    static String withPeers(String scoped, Long start, Long end, String environment, boolean hideInternal) {
        // Suppress duplicate caller evidence from a direct child or an INTERNAL wrapper.
        // Keep children from other environments and times; only the measured caller is filtered.
        String caller = environment == null || environment.isBlank() || environment.equalsIgnoreCase("all")
                ? "" : " AND p.env=" + literal(environment);
        String source = scoped + ", span_fields AS (SELECT *, " + fields() + " FROM scoped), ";
        String userServices = hideInternal ? " AND lower(p.service_name) NOT IN ('hertzbeat','apache-hertzbeat')" : "";
        return source + """
                named_peers AS (SELECT *, COALESCE(server_peer,legacy_peer,peer_alias) AS peer,
                    CASE WHEN server_peer IS NOT NULL THEN server_ns WHEN legacy_peer IS NOT NULL THEN legacy_ns END AS peer_ns
                    FROM span_fields),
                typed AS (SELECT *,
                    CASE WHEN dbs IS NOT NULL THEN lower(dbs) WHEN mq IS NOT NULL THEN lower(mq) ELSE 'remote-service' END AS technology,
                    CASE WHEN peer IS NOT NULL THEN 'peer.service'
                         WHEN dbs IS NOT NULL AND dbn IS NOT NULL THEN 'db.namespace'
                         WHEN mq IS NOT NULL AND dest IS NOT NULL THEN 'messaging.destination'
                         WHEN dbs IS NOT NULL AND host IS NULL THEN 'db.system'
                         WHEN mq IS NOT NULL THEN 'messaging.system' ELSE 'server.address' END AS basis,
                    COALESCE(peer, CASE WHEN dbs IS NOT NULL THEN COALESCE(dbn,host,dbs)
                        WHEN mq IS NOT NULL THEN COALESCE(dest,mq) ELSE host END) AS peer_name
                    FROM named_peers),
                children AS (SELECT c.*,w.parent_span_id AS outer_parent FROM typed c LEFT JOIN scoped w
                    ON c.trace_id=w.trace_id AND c.parent_span_id=w.span_id AND (c.workspace IS NOT DISTINCT FROM w.workspace)
                    AND w.span_kind IN ('SPAN_KIND_INTERNAL','INTERNAL')
                    WHERE c.span_kind IN ('CLIENT','SPAN_KIND_CLIENT','PRODUCER','SPAN_KIND_PRODUCER',
                        'SERVER','SPAN_KIND_SERVER','CONSUMER','SPAN_KIND_CONSUMER')),
                peers AS (SELECT p.* FROM typed p LEFT ANTI JOIN children c
                    ON p.trace_id=c.trace_id AND (p.workspace IS NOT DISTINCT FROM c.workspace)
                    AND (p.span_id=c.parent_span_id OR p.span_id=c.outer_parent)
                    AND (((p.service_name <> c.service_name OR COALESCE(p.ns,'') <> COALESCE(c.ns,'')
                        OR COALESCE(p.env,'') <> COALESCE(c.env,'')) AND (c.span_kind IN ('SERVER','SPAN_KIND_SERVER')
                        OR (p.mq IS NULL AND c.span_kind IN ('CONSUMER','SPAN_KIND_CONSUMER'))))
                        OR (c.span_kind IN ('CLIENT','SPAN_KIND_CLIENT','PRODUCER','SPAN_KIND_PRODUCER')
                        AND (c.dbs IS NULL OR c.mq IS NULL) AND p.service_name=c.service_name
                        AND COALESCE(p.ns,'')=COALESCE(c.ns,'') AND COALESCE(p.env,'')=COALESCE(c.env,'')
                        AND p.technology=c.technology AND p.peer_name=c.peer_name AND p.basis=c.basis
                        AND COALESCE(p.peer_ns,'')=COALESCE(c.peer_ns,'')))
                    WHERE p.span_kind IN ('CLIENT','SPAN_KIND_CLIENT','PRODUCER','SPAN_KIND_PRODUCER') AND (p.dbs IS NULL OR p.mq IS NULL)
                    AND p.peer_name IS NOT NULL AND length(p.peer_name) <= 128 AND length(p.technology) <= 64
                    AND COALESCE(length(p.peer_ns),0) <= 128
                    AND p.peer_name NOT LIKE '%/%' AND p.peer_name NOT LIKE '%?%' AND p.peer_name NOT LIKE '%@%'
                    AND p.peer_name NOT LIKE '%#%'
                """ + " AND " + GreptimeServiceSpans.inWindow("p.timestamp", start, end) + caller + userServices + ")";
    }

    private static String fields() {
        return String.join(", ", field("dbs", "db.system.name", "db.system"), field("dbn", "db.namespace", "db.name"),
                field("mq", "messaging.system"), field("dest", "messaging.destination.name", "messaging.destination"),
                field("server_peer", "server.service.name"), field("server_ns", "server.service.namespace"),
                field("legacy_peer", "service.peer.name"), field("legacy_ns", "service.peer.namespace"),
                field("peer_alias", "peer.service.name", "peer.service"), field("host", "server.address", "net.peer.name"));
    }

    private static String field(String alias, String... keys) {
        String values = java.util.Arrays.stream(keys).map(key -> attribute("span_attributes", key)).collect(Collectors.joining(","));
        return (keys.length == 1 ? values : "COALESCE(" + values + ")") + " AS " + alias;
    }

    static String aggregate(String rows, TraceQueryRepository.ServiceGraphFocus focus, Collection<String> services, int limit) {
        return grouped(rows, focus, services) + " ORDER BY request_count DESC, source_service_name,source_namespace,source_environment,"
                + "target_service_name,target_namespace,peer_technology,peer_basis LIMIT " + limit;
    }

    static String grouped(String rows, TraceQueryRepository.ServiceGraphFocus focus, Collection<String> services) {
        String filter = "";
        String from = " FROM peers";
        if (focus != null) {
            String source = "service_name=" + literal(focus.service());
            String target = "peer_name=" + literal(focus.service());
            if (focus.namespace() != null) {
                source += " AND COALESCE(ns,'')=" + literal(focus.namespace());
                target += " AND COALESCE(peer_ns,'')=" + literal(focus.namespace());
            }
            if (focus.expandsDownstream()) {
                source = GreptimeServiceNeighborhood.inOutboundScope(source);
                from += GreptimeServiceNeighborhood.outboundJoin("service_name", "ns", "env");
            }
            filter = " WHERE " + switch (focus.direction()) {
                case "upstream" -> target;
                case "downstream" -> source;
                default -> "(" + source + ") OR (" + target + ")";
            };
        } else if (services != null && !services.isEmpty()) {
            filter = " WHERE service_name IN (" + services.stream().map(GreptimePeerCalls::literal).collect(Collectors.joining(",")) + ")";
        }
        String order = " ORDER BY CASE WHEN span_status_code IN ('STATUS_CODE_ERROR','ERROR') THEN 0 ELSE 1 END, timestamp DESC,trace_id,span_id)";
        return rows + "SELECT service_name AS source_service_name, ns AS source_namespace, env AS source_environment,"
                + " peer_name AS target_service_name, peer_ns AS target_namespace, env AS target_environment, technology AS peer_technology, basis AS peer_basis,"
                + " COUNT(*) AS request_count,SUM(CASE WHEN span_status_code IN ('STATUS_CODE_ERROR','ERROR') THEN 1 ELSE 0 END) AS error_count,"
                + " AVG(duration_nano)/1000000.0 AS latency_avg_ms,uddsketch_calc(0.95,uddsketch_state(128,0.01,duration_nano))/1000000.0 AS latency_p95_ms,"
                + measurements() + " first_value(trace_id" + order + " AS sample_trace_id, first_value(span_id" + order + " AS sample_span_id,"
                + " first_value(CAST(timestamp AS BIGINT)" + order + " AS sample_time_ns,"
                + " first_value(span_name" + order + " AS sample_span_name,first_value(span_status_code" + order + " AS sample_status_code,"
                + " MIN(timestamp) AS first_seen,MAX(timestamp) AS last_seen" + from + filter
                + " GROUP BY service_name,ns,env,peer_name,peer_ns,technology,basis";
    }

    static String measurements() {
        return GreptimeServiceSpans.percentile("duration_nano") + " AS sender_p95_ms,COUNT(duration_nano) AS sender_samples,"
                + "CAST(NULL AS DOUBLE) AS receiver_p95_ms,0 AS receiver_samples,0 AS deliveries,"
                + "SUM(CASE WHEN span_kind" + GreptimeServiceSpans.PRODUCER + " THEN 1 ELSE 0 END) AS publishes,";
    }

    static String peerFilter(String name, String technology, String basis) {
        return "peer_name=" + literal(name) + " AND technology=" + literal(technology) + " AND basis=" + literal(basis);
    }
}
