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

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.APM_NORMALIZED_RESOURCE;
import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.TRACE_TABLE_NAME;

import java.util.Collection;
import java.util.List;
import java.util.stream.Collectors;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeNativeTraces;

/** Trace identity, observation windows and call-side attribution shared by all service map reads. */
final class GreptimeServiceSpans {
    private static final String OBSERVATION_COLUMNS = "trace_id,span_id,parent_span_id,service_name,span_kind,span_name,"
            + "duration_nano,span_status_code,timestamp,resource_attributes,span_attributes,span_links,scope_name";
    private static final String WORKSPACE = "json_get_string(resource_attributes, '$[\"hertzbeat.workspace_id\"]')";
    private static final String DIMENSIONS = "NULLIF(json_get_string(resource_attributes,'$[\"service.namespace\"]'),'') AS ns,"
            + "NULLIF(json_get_string(resource_attributes,'$[\"deployment.environment.name\"]'),'') AS env";
    private static final String RECEIVER = "c.span_kind IN ('SERVER','SPAN_KIND_SERVER','CONSUMER','SPAN_KIND_CONSUMER')";
    private static final String DIRECT_JOIN = " FROM scoped c JOIN scoped p ON c.trace_id=p.trace_id AND c.parent_span_id=p.span_id";
    private static final String FAILED = " IN ('ERROR','STATUS_CODE_ERROR')";
    static final String PRODUCER = " IN ('PRODUCER','SPAN_KIND_PRODUCER')";
    private static final String CONSUMER = " IN ('CONSUMER','SPAN_KIND_CONSUMER')";
    private static final String SENDER = "p.span_kind IN ('CLIENT','SPAN_KIND_CLIENT','PRODUCER','SPAN_KIND_PRODUCER')";
    private static final String SENDER_FAILED = SENDER
            + " AND p.span_status_code" + FAILED + " AND COALESCE(c.span_status_code,'') NOT" + FAILED;

    // Greptime owns the complete minute buckets. Only count the shoulders of the requested
    // interval and caller failures missing from the server-side error statistic here.
    private static final String CORRECTIONS = """
            COUNT(CASE WHEN covered THEN 1 END) AS paired_count,
            COUNT(CASE WHEN NOT covered THEN 1 END) AS extra_count,
            SUM(CASE WHEN covered THEN caller_only_error
                     WHEN span_status_code IN ('ERROR','STATUS_CODE_ERROR') THEN 1 ELSE 0 END) AS extra_errors,
            COALESCE(SUM(CASE WHEN NOT covered THEN duration_nano END),0) AS extra_nanos,
            COUNT(CASE WHEN NOT covered THEN duration_nano END) AS extra_durations,
            """;

    private GreptimeServiceSpans() {
    }

    static String inWindow(String time, Long start, Long end) {
        if (start == null) {
            return end == null ? "true" : time + " <= to_timestamp_millis(" + end + ")";
        }
        if (end == null) {
            return time + " >= to_timestamp_millis(" + start + ")";
        }
        return time + " BETWEEN to_timestamp_millis(" + start + ") AND to_timestamp_millis(" + end + ")";
    }

    /** The native trace table is append-only. An identical OTLP export can be delivered more than once. */
    static String observations(String workspace, Long start, Long end) {
        return observations(workspace, inWindow("timestamp", start, end));
    }

    /** Endpoint samples already contain a bounded list of IDs. Keep them as literal scan predicates. */
    static String observationsForTraceIds(String workspace, Collection<String> traceIds) {
        String ids = traceIds.stream().distinct().map(GreptimePeerCalls::literal).collect(Collectors.joining(","));
        return observations(workspace, "trace_id IN (" + ids + ")");
    }

    static String observationsForTraceQuery(String workspace, String traceSelection) {
        return uniqueObservations(workspace, GreptimeNativeTraces.acceptedTraceRows(traceSelection, tenant(workspace)));
    }

    static String tenant(String workspace) {
        return workspace == null || workspace.isBlank() ? "true" : WORKSPACE + " = '" + workspace.replace("'", "''") + "'";
    }

    static String accepted(String workspace, Long start, Long end, String traceId) {
        return accepted(workspace, start, end, traceId, null);
    }

    static String accepted(String workspace, Long start, Long end, String traceId, String spanId) {
        String predicate = inWindow("timestamp", start, end);
        if (traceId != null && !traceId.isBlank()) {
            predicate += " AND trace_id = " + GreptimePeerCalls.literal(traceId);
        }
        if (spanId != null && !spanId.isBlank()) {
            predicate += " AND span_id = " + GreptimePeerCalls.literal(spanId);
        }
        return "(" + acceptedInScope(workspace, predicate) + ")";
    }

    private static String acceptedInScope(String workspace, String range) {
        return (workspace == null || workspace.isBlank()) && "true".equals(range) ? GreptimeNativeTraces.allRows()
                : GreptimeNativeTraces.acceptedRows(tenant(workspace) + " AND " + range);
    }

    private static String observations(String workspace, String range) {
        return uniqueObservations(workspace, acceptedInScope(workspace, range));
    }

    private static String uniqueObservations(String workspace, String source) {
        String ids = (workspace == null ? WORKSPACE + "," : "") + "trace_id,span_id";
        String unique = "SELECT DISTINCT ON (" + ids + ") " + OBSERVATION_COLUMNS + " FROM ("
                + source + ") accepted WHERE trace_id <> '' AND span_id <> ''"
                + " ORDER BY " + ids + ", timestamp_end DESC NULLS LAST, timestamp, service_name, span_name";
        return "(SELECT u.*," + WORKSPACE + " AS workspace," + DIMENSIONS + " FROM (" + unique + ") u)";
    }

    /** The caller has fixed the workspace and bounded the time range, including any historical matches. */
    static String mapObservations(String workspace, String range) {
        if (workspace == null || workspace.isBlank()) {
            throw new IllegalArgumentException("Missing service map workspace");
        }
        String predicate = tenant(workspace) + " AND (" + range + ")";
        String integration = GreptimeNativeTraces.integrationCandidate();
        // Ordinary re-deliveries share the same trace/span identity. They need only the final
        // rank. Preserve the full arrival and legacy matching rules for all integration inputs.
        // Extract identity before ranking. The direct and peer joins can then prune the
        // resource document entirely. Preserve both JSON2 roots for consumers that need them.
        String columns = "trace_id,span_id,parent_span_id,service_name,span_kind,span_name,duration_nano,span_status_code,"
                + "timestamp,timestamp_end," + GreptimePeerCalls.literal(workspace) + " AS workspace," + DIMENSIONS + ","
                + "CAST(json_get(resource_attributes,'$') AS BYTEA) AS resource_attributes,"
                + "CAST(json_get(span_attributes,'$') AS BYTEA) AS span_attributes,span_links,scope_name";
        String candidates = "SELECT " + columns + " FROM " + TRACE_TABLE_NAME + " WHERE " + predicate + " AND NOT " + integration
                + " UNION ALL SELECT " + columns + " FROM (" + GreptimeNativeTraces.acceptedRows(predicate + " AND " + integration) + ") resolved";
        // DISTINCT ON stores a first_value accumulator per field and span. A sorted rank
        // preserves the same winner and lets the engine spill the sort under memory pressure.
        String ranked = OBSERVATION_COLUMNS + ",workspace,ns,env";
        return "(SELECT " + ranked + " FROM (SELECT " + ranked
                + ",ROW_NUMBER() OVER (PARTITION BY trace_id,span_id ORDER BY timestamp_end DESC NULLS LAST, timestamp, service_name, span_name) AS span_rank"
                + " FROM (" + candidates + ") accepted WHERE trace_id <> '' AND span_id <> '') ranked_spans WHERE span_rank = 1)";
    }

    static String scope(String workspace, Long start, Long end, Collection<String> measuredServices) {
        String range = inWindow("timestamp", start, end);
        if (start != null || end != null) {
            // Select traces by the endpoint measured in the window. A related span can have another time or environment.
            if (!measuredServices.isEmpty()) {
                String names = measuredServices.stream().distinct().map(GreptimePeerCalls::literal).collect(Collectors.joining(","));
                range += " AND service_name IN (" + names + ")";
            }
            String selection = "SELECT trace_id FROM " + TRACE_TABLE_NAME + " WHERE " + tenant(workspace) + " AND " + range;
            return "WITH RECURSIVE scoped AS " + observationsForTraceQuery(workspace, selection);
        }
        return "WITH RECURSIVE scoped AS " + observations(workspace, range);
    }

    /** Synchronous calls use parentage. A messaging link identifies one producer and one consumer across traces. */
    static String reported(String workspace, Long start, Long end, boolean scopedProducers) {
        String producerSource = scopedProducers ? "scoped" : "producers";
        String producerCte = scopedProducers ? "" : ", producers AS "
                + observationsForTraceQuery(workspace, "SELECT producer_trace AS trace_id FROM message_refs");
        String window = inWindow("c.timestamp", start, end);
        String linked = " FROM message_refs r JOIN scoped c ON c.trace_id=r.consumer_trace AND c.span_id=r.consumer_span"
                + " AND c.workspace IS NOT DISTINCT FROM r.workspace JOIN " + producerSource + " p"
                + " ON p.trace_id=r.producer_trace AND p.span_id=r.producer_span AND p.span_kind" + PRODUCER;
        return messageRefs(window) + producerCte + ", reported AS ("
                + call(DIRECT_JOIN, window, "") + " UNION ALL " + call(linked, window, "") + ")";
    }

    static String messageRefs(String window) {
        // Greptime 1.3.1 accepts a dynamic path in json_get_object. Walk native OTLP link objects without a link-count cap.
        return """
                , message_links(workspace,consumer_trace,consumer_span,parent_span,links,idx,entry) AS (
                    SELECT c.workspace,c.trace_id,c.span_id,c.parent_span_id,c.span_links,CAST(0 AS BIGINT),json_get_object(c.span_links,'$[0]')
                    FROM scoped c WHERE c.span_kind IN ('CONSUMER','SPAN_KIND_CONSUMER') AND c.span_links IS NOT NULL AND
                """ + window + """
                    UNION ALL SELECT workspace,consumer_trace,consumer_span,parent_span,links,idx+1,
                        json_get_object(links,concat('$[',CAST(idx+1 AS STRING),']')) FROM message_links WHERE entry IS NOT NULL),
                link_ids AS (SELECT workspace,consumer_trace,consumer_span,parent_span,
                    json_get_string(entry,'$.trace_id') AS producer_trace,json_get_string(entry,'$.span_id') AS producer_span
                    FROM message_links WHERE entry IS NOT NULL),
                message_refs AS (SELECT DISTINCT workspace,consumer_trace,consumer_span,producer_trace,producer_span
                    FROM link_ids WHERE length(producer_trace)=32 AND producer_trace <> '00000000000000000000000000000000'
                    AND length(producer_span)=16 AND producer_span <> '0000000000000000'
                    AND (consumer_trace <> producer_trace OR COALESCE(parent_span,'') <> producer_span))
                """;
    }

    /** Only for inputs proven unique by the overview admission check. */
    static String overviewSpans(String workspace, String window, boolean peers, boolean hideInternal) {
        // Hidden CLIENT spans cannot suppress a visible peer. Keep every server and
        // INTERNAL wrapper, including those from hidden services or environments.
        String visible = peers && hideInternal ? " AND (span_kind NOT IN ('CLIENT','SPAN_KIND_CLIENT')"
                + " OR lower(service_name) NOT IN ('hertzbeat','apache-hertzbeat'))" : "";
        return "WITH scoped AS (SELECT trace_id,span_id,parent_span_id,service_name,span_kind,span_name,"
                + "duration_nano,span_status_code,timestamp," + (peers ? "span_attributes," : "")
                + GreptimePeerCalls.literal(workspace) + " AS workspace," + DIMENSIONS + " FROM " + TRACE_TABLE_NAME
                + " WHERE " + tenant(workspace) + " AND " + window + visible + " AND trace_id <> '' AND span_id <> '')";
    }

    static String directEvidence(long firstBucket, long afterBuckets) {
        String covered = "p.span_kind='SPAN_KIND_CLIENT' AND c.span_kind='SPAN_KIND_SERVER'"
                + " AND p.timestamp >= to_timestamp_millis(" + firstBucket + ") AND p.timestamp < to_timestamp_millis(" + afterBuckets + ")"
                + " AND c.timestamp >= p.timestamp - INTERVAL '5' MINUTE AND c.timestamp <= p.timestamp + INTERVAL '1' HOUR"
                + " AND c.duration_nano IS NOT NULL AND p.service_name <> c.service_name AND COALESCE(c.span_status_code,'') <> 'ERROR'";
        String attribution = "CASE WHEN " + covered + " THEN true ELSE false END AS covered,"
                + "CASE WHEN " + SENDER_FAILED + " THEN 1 ELSE 0 END AS caller_only_error,";
        return ", reported AS (" + call(DIRECT_JOIN, "true", attribution) + ")";
    }

    private static String call(String join, String window, String attribution) {
        return "SELECT p.service_name AS source_service_name,p.ns AS source_namespace,p.env AS source_environment,"
                + "c.service_name AS target_service_name,c.ns AS target_namespace,c.env AS target_environment,"
                + "c.timestamp,c.duration_nano,c.duration_nano AS receiver_nano,"
                + "CASE WHEN " + SENDER + " THEN p.duration_nano END AS sender_nano,"
                + "CASE WHEN p.span_kind" + PRODUCER + " AND c.span_kind" + CONSUMER + " THEN 1 ELSE 0 END AS deliveries,"
                + (attribution.isEmpty() ? "CASE WHEN " + SENDER + " THEN NULLIF(p.span_name,'') END AS operation,"
                    + resource("c") + " AS resource," : attribution)
                + sample("trace_id") + "," + sample("span_id") + "," + sample("span_name") + ","
                + sample("span_status_code") + ",CASE WHEN " + SENDER_FAILED + " THEN p.timestamp ELSE c.timestamp END AS sample_time"
                + join + " AND c.workspace IS NOT DISTINCT FROM p.workspace WHERE " + RECEIVER
                + " AND c.service_name <> '' AND p.service_name <> '' AND (c.service_name <> p.service_name"
                + " OR COALESCE(c.ns,'') <> COALESCE(p.ns,'') OR COALESCE(c.env,'') <> COALESCE(p.env,'')) AND " + window;
    }

    static StringBuilder aggregateReported(String scoped, String joins, List<String> filters, boolean evidence) {
        String identity = "source_service_name,target_service_name,source_namespace,target_namespace,source_environment,target_environment";
        String order = " ORDER BY CASE WHEN span_status_code IN ('ERROR','STATUS_CODE_ERROR') THEN 0 ELSE 1 END, timestamp DESC,trace_id,span_id)";
        String totals = evidence ? CORRECTIONS
                : "COUNT(*) AS request_count, SUM(CASE WHEN span_status_code IN ('ERROR','STATUS_CODE_ERROR') THEN 1 ELSE 0 END) AS error_count,"
                + "COALESCE(SUM(duration_nano),0) AS duration_sum_nano, COUNT(duration_nano) AS duration_count,"
                + "AVG(duration_nano)/1000000.0 AS latency_avg_ms,";
        return new StringBuilder(scoped).append(" SELECT ").append(identity).append(", ").append(totals)
                .append("uddsketch_calc(0.95,uddsketch_state(128,0.01,duration_nano))/1000000.0 AS latency_p95_ms,")
                .append(callMeasurements())
                .append("first_value(trace_id").append(order).append(" AS sample_trace_id,")
                .append("first_value(span_id").append(order).append(" AS sample_span_id,")
                .append("first_value(CAST(sample_time AS BIGINT)").append(order).append(" AS sample_time_ns,")
                .append("first_value(span_name").append(order).append(" AS sample_span_name,")
                .append("first_value(span_status_code").append(order).append(" AS sample_status_code,")
                .append("MIN(timestamp) AS first_seen,MAX(timestamp) AS last_seen FROM reported").append(joins)
                .append(filters.isEmpty() ? "" : " WHERE " + String.join(" AND ", filters)).append(" GROUP BY ").append(identity);
    }

    /** Prefer low-cardinality operation metadata supplied by instrumentation. Never read query text or raw URLs. */
    static String resource(String alias) {
        String attrs = alias + ".span_attributes";
        String route = GreptimePeerCalls.attribute(attrs, "http.route");
        String method = "COALESCE(" + GreptimePeerCalls.attribute(attrs, "http.request.method") + ","
                + GreptimePeerCalls.attribute(attrs, "http.method") + ")";
        return "COALESCE(" + GreptimePeerCalls.attribute(attrs, APM_NORMALIZED_RESOURCE)
                + "," + GreptimePeerCalls.attribute(attrs, "db.query.summary") + ", CASE WHEN " + route
                + " IS NOT NULL THEN concat_ws(' '," + method + "," + route + ") END,NULLIF(" + alias + ".span_name,''))";
    }

    static String percentile(String column) {
        return "uddsketch_calc(0.95,uddsketch_state(128,0.01," + column + "))/1000000.0";
    }

    static String callMeasurements() {
        return percentile("sender_nano") + " AS sender_p95_ms,COUNT(sender_nano) AS sender_samples,"
                + percentile("receiver_nano") + " AS receiver_p95_ms,COUNT(receiver_nano) AS receiver_samples,"
                + "SUM(deliveries) AS deliveries,0 AS publishes,";
    }

    private static String sample(String column) {
        return "CASE WHEN " + SENDER_FAILED + " THEN p." + column + " ELSE c." + column + " END AS " + column;
    }
}
