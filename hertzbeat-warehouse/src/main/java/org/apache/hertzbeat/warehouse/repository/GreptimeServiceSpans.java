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

import java.util.Set;
import java.util.stream.Collectors;

/** The native trace v1 table flattens span and resource attributes into separate columns. */
record GreptimeServiceSpans(String workspace, long start, long end, String peerFields, Set<String> outsideTraces) {
    static final String TABLE = "hzb_traces";
    static final String WORKSPACE = "\"resource_attributes.hertzbeat.workspace_id\"";
    private static final String RECEIVER = "c.span_kind IN ('SERVER','SPAN_KIND_SERVER','CONSUMER','SPAN_KIND_CONSUMER')";
    private static final String FAILED = " IN ('ERROR','STATUS_CODE_ERROR')";
    private static final String PRODUCER = " IN ('PRODUCER','SPAN_KIND_PRODUCER')";
    private static final String SENDER = "p.span_kind IN ('CLIENT','SPAN_KIND_CLIENT','PRODUCER','SPAN_KIND_PRODUCER')";
    private static final String SENDER_FAILED = SENDER
            + " AND p.span_status_code" + FAILED + " AND COALESCE(c.span_status_code,'') NOT" + FAILED;

    GreptimeServiceSpans(String workspace, long start, long end, String peerFields) {
        this(workspace, start, end, peerFields, null);
    }

    GreptimeServiceSpans includingHistory(Set<String> traces) {
        return new GreptimeServiceSpans(workspace, start, end, peerFields, traces);
    }

    static String inWindow(String time, long start, long end) {
        return time + " BETWEEN to_timestamp_millis(" + start + ") AND to_timestamp_millis(" + end + ")";
    }

    String tenant() {
        return WORKSPACE + " = " + GreptimePeerCalls.literal(workspace);
    }

    String observations(String range) {
        // Repeated OTLP exports share a trace and span identity within the workspace.
        return "(SELECT * FROM (SELECT row_number() OVER (PARTITION BY trace_id,span_id ORDER BY "
                + "timestamp_end DESC NULLS LAST,timestamp,service_name,span_name) AS observation_rank,"
                + "trace_id,span_id,parent_span_id,service_name,span_kind,span_name,"
                + "duration_nano,span_status_code,timestamp,span_links," + WORKSPACE + " AS workspace,"
                + "NULLIF(\"resource_attributes.service.namespace\",'') AS ns,"
                + "NULLIF(\"resource_attributes.deployment.environment.name\",'') AS env," + peerFields
                + " FROM " + TABLE + " WHERE " + tenant() + " AND " + range + " AND trace_id <> '' AND span_id <> ''"
                + ") ranked WHERE observation_rank = 1)";
    }

    String spans() {
        String window = inWindow("timestamp", start, end);
        String range = window;
        if (outsideTraces == null) {
            range = "trace_id IN (SELECT trace_id FROM " + TABLE + " WHERE " + tenant() + " AND " + window + ")";
        } else if (!outsideTraces.isEmpty()) {
            String ids = outsideTraces.stream().sorted().map(GreptimePeerCalls::literal).collect(Collectors.joining(","));
            range = "(" + window + " OR trace_id IN (" + ids + "))";
        }
        return "WITH RECURSIVE scoped AS " + observations(range);
    }

    /** Synchronous calls use parentage. A messaging link identifies one producer and one consumer across traces. */
    String reported() {
        String window = inWindow("c.timestamp", start, end);
        String direct = " FROM scoped c JOIN scoped p ON c.trace_id=p.trace_id AND c.parent_span_id=p.span_id";
        String producerSource = outsideTraces == null ? "producers" : "scoped";
        String linked = " FROM message_refs r JOIN scoped c ON c.trace_id=r.consumer_trace AND c.span_id=r.consumer_span"
                + " AND c.workspace IS NOT DISTINCT FROM r.workspace JOIN " + producerSource + " p"
                + " ON p.trace_id=r.producer_trace AND p.span_id=r.producer_span AND p.span_kind" + PRODUCER;
        // The native engine cannot distribute a ranked scan with a recursive link subquery as its filter.
        String producers = outsideTraces == null ? ", producers AS " + observations("true") : "";
        return messageRefs(window) + producers + ", reported AS ("
                + call(direct, window) + " UNION ALL " + call(linked, window) + ")";
    }

    private static String messageRefs(String window) {
        // Traverse each OTLP link, including cross-trace broker deliveries.
        return """
                , message_links(workspace,consumer_trace,consumer_span,parent_span,links,idx,entry) AS (
                    SELECT c.workspace AS workspace,c.trace_id AS consumer_trace,c.span_id AS consumer_span,
                        c.parent_span_id AS parent_span,c.span_links AS links,CAST(0 AS BIGINT) AS idx,
                        json_get_object(c.span_links,'$[0]') AS entry
                    FROM scoped c WHERE c.span_kind IN ('CONSUMER','SPAN_KIND_CONSUMER') AND c.span_links IS NOT NULL AND
                """ + window + """
                    UNION ALL SELECT workspace,consumer_trace,consumer_span,parent_span,links,idx+1 AS idx,
                        json_get_object(links,concat('$[',CAST(idx+1 AS STRING),']')) AS entry
                    FROM message_links WHERE entry IS NOT NULL),
                link_ids AS (SELECT workspace,consumer_trace,consumer_span,parent_span,
                    json_get_string(entry,'$.trace_id') AS producer_trace,json_get_string(entry,'$.span_id') AS producer_span
                    FROM message_links WHERE entry IS NOT NULL),
                message_refs AS (SELECT DISTINCT workspace,consumer_trace,consumer_span,producer_trace,producer_span
                    FROM link_ids WHERE length(producer_trace)=32 AND producer_trace <> '00000000000000000000000000000000'
                    AND length(producer_span)=16 AND producer_span <> '0000000000000000'
                    AND (consumer_trace <> producer_trace OR COALESCE(parent_span,'') <> producer_span))
                """;
    }

    private static String call(String join, String window) {
        return "SELECT p.service_name AS source_service_name,p.ns AS source_namespace,p.env AS source_environment,"
                + "c.service_name AS target_service_name,c.ns AS target_namespace,c.env AS target_environment,"
                + "c.timestamp,c.duration_nano,"
                + sample("trace_id") + "," + sample("span_id") + "," + sample("span_name") + ","
                + sample("span_status_code") + ",CASE WHEN " + SENDER_FAILED + " THEN p.timestamp ELSE c.timestamp END AS sample_time"
                + join + " AND c.workspace IS NOT DISTINCT FROM p.workspace WHERE " + RECEIVER
                + " AND c.service_name <> '' AND p.service_name <> '' AND (c.service_name <> p.service_name"
                + " OR COALESCE(c.ns,'') <> COALESCE(p.ns,'') OR COALESCE(c.env,'') <> COALESCE(p.env,'')) AND " + window;
    }

    private static String sample(String column) {
        return "CASE WHEN " + SENDER_FAILED + " THEN p." + column + " ELSE c." + column + " END AS " + column;
    }
}
