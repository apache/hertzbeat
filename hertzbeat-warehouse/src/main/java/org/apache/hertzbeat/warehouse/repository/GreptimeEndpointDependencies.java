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

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;

/** Caller spans and downstream peers attributable to the selected endpoint's request spans. */
public final class GreptimeEndpointDependencies {
    private static final int PAGE_SIZE = 8;
    private static final String SAMPLE_ORDER = " ORDER BY timestamp DESC,trace_id,span_id)";

    private GreptimeEndpointDependencies() {
    }

    /** Which side of the selected endpoint to inspect. */
    public enum Direction { upstream, downstream }

    /** An operation and sample at the related service or inferred destination. */
    public record Relation(String service, String namespace, String environment, String operation, String resource,
                           String evidence, long calls, String traceId, String spanId, long sampleTime) {
    }

    /** Bounded groups for one direction. */
    public record Page(List<Relation> rows, boolean hasNext) {
    }

    static Page read(GreptimeSqlQueryExecutor executor, Scope scope, String endpointPopulation, Direction direction, int page) {
        String scoped = "WITH RECURSIVE " + endpointPopulation.substring("WITH ".length())
                + ", scoped AS " + GreptimeServiceSpans.observationsForTraceQuery(scope.workspace(),
                "SELECT trace_id FROM endpoint_spans");
        String sql = direction == Direction.upstream ? scoped + upstream(scope) : downstream(scope, scoped);
        sql += """
                 SELECT service,namespace,environment,operation,resource,evidence,COUNT(*) AS calls,
                """ + "first_value(trace_id" + SAMPLE_ORDER + " AS trace_id,first_value(span_id" + SAMPLE_ORDER
                + " AS span_id,first_value(CAST(timestamp AS BIGINT)" + SAMPLE_ORDER + " AS sample_ns"
                + " FROM connections GROUP BY service,namespace,environment,operation,resource,evidence"
                + " ORDER BY calls DESC,service,namespace,environment,operation,resource,evidence"
                + " LIMIT " + (PAGE_SIZE + 1) + " OFFSET " + ((long) page * PAGE_SIZE);
        var rows = executor.executeStrict(sql);
        return new Page(rows.stream().limit(PAGE_SIZE).map(GreptimeEndpointDependencies::relation).toList(),
                rows.size() > PAGE_SIZE);
    }

    private static String upstream(Scope scope) {
        return """
                , ancestors(trace_id,request_span,parent_span_id,visited) AS (
                    SELECT trace_id,span_id,parent_span_id,concat('/',span_id,'/') FROM endpoint_spans
                    UNION ALL
                    SELECT a.trace_id,a.request_span,p.parent_span_id,concat(a.visited,p.span_id,'/')
                    FROM ancestors a JOIN scoped p ON p.trace_id=a.trace_id AND p.span_id=a.parent_span_id
                    WHERE strpos(a.visited,concat('/',p.span_id,'/'))=0 AND
                """ + sameIdentity(scope, "p") + ")"
                + ", connections AS (SELECT DISTINCT a.request_span," + reportedColumns("p")
                + " FROM ancestors a JOIN scoped p ON p.trace_id=a.trace_id AND p.span_id=a.parent_span_id"
                + " WHERE p.service_name <> '' AND NOT (" + sameIdentity(scope, "p") + "))";
    }

    private static String downstream(Scope scope, String scoped) {
        String inferred = GreptimePeerCalls.withPeers(scoped, null, null, null, false);
        return inferred + """
                , activity(trace_id,span_id,visited,sender) AS (
                    SELECT trace_id,span_id,concat('/',span_id,'/'),CAST(NULL AS STRING) FROM endpoint_spans
                    UNION ALL
                    SELECT s.trace_id,s.span_id,concat(a.visited,s.span_id,'/'),
                        CASE WHEN s.span_kind IN ('CLIENT','SPAN_KIND_CLIENT','PRODUCER','SPAN_KIND_PRODUCER')
                             THEN s.span_id ELSE a.sender END
                    FROM activity a JOIN scoped s ON s.trace_id=a.trace_id AND s.parent_span_id=a.span_id
                    WHERE strpos(a.visited,concat('/',s.span_id,'/'))=0 AND
                """ + sameIdentity(scope, "s") + ")"
                // Keep the producing client through internal wrappers so its observed receiver replaces its inferred peer.
                + ", instrumented AS (SELECT " + reportedColumns("c") + ",a.sender"
                + " FROM activity a JOIN scoped c ON c.trace_id=a.trace_id AND c.parent_span_id=a.span_id"
                + " WHERE c.span_kind IN ('SERVER','SPAN_KIND_SERVER','CONSUMER','SPAN_KIND_CONSUMER')"
                + " AND c.service_name<>'' AND NOT (" + sameIdentity(scope, "c") + ")"
                + "), connections AS (SELECT DISTINCT service,namespace,environment,operation,resource,evidence,trace_id,span_id,timestamp"
                + " FROM instrumented UNION ALL SELECT DISTINCT p.peer_name,p.peer_ns,CAST(NULL AS STRING),NULLIF(p.span_name,''),"
                + GreptimeServiceSpans.resource("p") + ",p.basis,p.trace_id,p.span_id,p.timestamp"
                + " FROM activity a JOIN peers p ON p.trace_id=a.trace_id AND p.span_id=a.span_id"
                + " LEFT ANTI JOIN instrumented i ON p.trace_id=i.trace_id AND p.span_id=i.sender"
                + " AND p.span_kind IN ('CLIENT','SPAN_KIND_CLIENT'))";
    }

    private static String sameIdentity(Scope scope, String alias) {
        return alias + ".service_name=" + GreptimePeerCalls.literal(scope.exactName())
                + " AND COALESCE(" + alias + ".ns,'')=" + literalDimension(scope.exactNamespace())
                + " AND COALESCE(" + alias + ".env,'')=" + literalDimension(scope.environment());
    }

    private static String literalDimension(String value) {
        return GreptimePeerCalls.literal(value == null ? "" : value);
    }

    private static String reportedColumns(String alias) {
        return alias + ".service_name AS service," + alias + ".ns AS namespace," + alias + ".env AS environment,"
                + "NULLIF(" + alias + ".span_name,'') AS operation," + GreptimeServiceSpans.resource(alias)
                + " AS resource,'parent-span' AS evidence," + alias + ".trace_id," + alias + ".span_id," + alias + ".timestamp";
    }

    private static Relation relation(Map<String, Object> row) {
        return new Relation((String) row.get("service"), (String) row.get("namespace"), (String) row.get("environment"),
                (String) row.get("operation"), (String) row.get("resource"), (String) row.get("evidence"),
                ((Number) row.get("calls")).longValue(), (String) row.get("trace_id"), (String) row.get("span_id"),
                ((Number) row.get("sample_ns")).longValue() / 1_000_000L);
    }
}
