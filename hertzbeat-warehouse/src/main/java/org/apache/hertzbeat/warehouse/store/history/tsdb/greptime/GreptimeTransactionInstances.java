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

package org.apache.hertzbeat.warehouse.store.history.tsdb.greptime;

import java.util.List;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.observability.dto.log.LogTransactions;

/** Segments native rows before qualifying instances with the original search. */
final class GreptimeTransactionInstances {
    private static final String ORDER = "timestamp,log_record_uid NULLS LAST,event_key,copy_no";
    private static final String PARTITION = "PARTITION BY transaction_identity ORDER BY " + ORDER;
    private static final String USABLE = GreptimeLogTransactions.usable();
    private static final String QUALIFIED = USABLE + " AND instance_id IS NOT NULL AND seed_count>0";

    private GreptimeTransactionInstances() { }

    static String list(LogTransactions.Query query, String population, String seed, String table) {
        return segments(query, population, seed, table, null)
                + ", totals AS (SELECT COALESCE(SUM(seed_count),0) AS seed_total,"
                + "COALESCE(SUM(CASE WHEN " + USABLE + " THEN seed_count ELSE 0 END),0) AS usable_seed,"
                + "COALESCE(SUM(CASE WHEN identity_units>1024 THEN seed_count ELSE 0 END),0) AS oversized_seed,"
                + "COALESCE(SUM(CASE WHEN transaction_identity IS NULL OR transaction_identity='' THEN seed_count ELSE 0 END),0) AS other_seed,"
                + "COALESCE(SUM(CASE WHEN " + USABLE + " AND instance_id IS NULL THEN seed_count ELSE 0 END),0) AS unbounded_seed,"
                + "COUNT(CASE WHEN " + QUALIFIED + " THEN 1 END) AS transaction_total,"
                + "COALESCE(SUM(CASE WHEN " + QUALIFIED + " THEN related_count ELSE 0 END),0) AS related_total FROM instances),"
                + " ranked AS (SELECT transaction_identity AS identity,*,ROW_NUMBER() OVER (ORDER BY related_count DESC,"
                + "transaction_identity,first_ns,instance_id) AS ordinal FROM instances WHERE " + QUALIFIED + ")"
                + " SELECT totals.*,r.* FROM totals LEFT JOIN ranked r ON r.ordinal<=" + query.request().limit() + " ORDER BY r.ordinal";
    }

    static String detail(LogTransactions.Query query, LogTransactions.Detail detail, String population, String seed, String local, String table) {
        boolean oldest = "oldest".equals(detail.sort());
        String direction = oldest ? " ASC" : " DESC";
        return segments(query, population, seed, table, detail.identity())
                + ", selected AS (SELECT segment,seed_count FROM instances WHERE instance_id='" + detail.instanceId() + "' AND seed_count>0),"
                + " matching AS (SELECT s.* FROM segmented s JOIN selected i ON s.segment=i.segment" + local + "),"
                + " metadata AS (SELECT (SELECT COUNT(*) FROM selected) AS seed_count,COUNT(*) AS total FROM matching),"
                + " paged AS (SELECT " + GreptimeDbDataStorage.NATIVE_LOG_SELECT_COLUMNS + ",transaction_identity,"
                + "ROW_NUMBER() OVER (ORDER BY " + ORDER + ") AS position FROM matching ORDER BY position" + direction
                + " LIMIT " + detail.limit() + " OFFSET " + detail.offset() + ")"
                + " SELECT metadata.*,p.* FROM metadata LEFT JOIN paged p ON true ORDER BY p.position" + direction;
    }

    private static String segments(LogTransactions.Query query, String population, String seed, String table, String identity) {
        var request = query.request();
        // The seed is applied as a flag. Local detail search runs only after the same native segmentation.
        String selected = identity == null ? "" : " WHERE transaction_identity=" + GreptimeStructuredLogPredicate.literal(identity);
        return GreptimeLogTransactions.projected(query, population, table)
                + ", marked AS (SELECT *,CASE WHEN " + seed.stripLeading().substring("WHERE ".length()) + " THEN 1 ELSE 0 END AS seed_match,"
                + condition(request.startQuery()) + " AS starts," + condition(request.endQuery()) + " AS ends,"
                + eventKey() + " AS event_key FROM projected" + selected + "),"
                + " copies AS (SELECT *,ROW_NUMBER() OVER (PARTITION BY event_key ORDER BY event_key) AS copy_no FROM marked),"
                + " ordered AS (SELECT *,LAG(ends) OVER (" + PARTITION + ") AS previous_end,"
                + "encode(sha256(concat(event_key,':',CAST(copy_no AS STRING))),'hex') AS marker FROM copies),"
                + " segmented AS (SELECT *,SUM(CASE WHEN starts=1 OR previous_end=1 THEN 1 ELSE 0 END) OVER ("
                + PARTITION + " ROWS UNBOUNDED PRECEDING) AS segment FROM ordered),"
                + " instances AS (SELECT transaction_identity,identity_units,segment,"
                + "COALESCE(MAX(CASE WHEN starts=1 THEN marker END),MAX(CASE WHEN ends=1 THEN marker END)) AS instance_id,"
                + "MAX(starts) AS start_observed,MAX(ends) AS end_observed,SUM(seed_match) AS seed_count,COUNT(*) AS related_count,"
                + "CAST(MIN(timestamp) AS BIGINT) AS first_ns,CAST(MAX(timestamp) AS BIGINT) AS last_ns,"
                + "CAST(MAX(timestamp) AS BIGINT)-CAST(MIN(timestamp) AS BIGINT) AS duration_ns,"
                + "MAX(CASE WHEN severity_number BETWEEN 1 AND 24 THEN severity_number END) AS max_severity"
                + " FROM segmented GROUP BY transaction_identity,identity_units,segment)";
    }

    private static String condition(LogTransactions.Condition query) {
        return query == null ? "0" : "CASE WHEN " + GreptimeStructuredLogPredicate.compile(query.expression(), "scoped") + " THEN 1 ELSE 0 END";
    }

    // All physical fields break ties, including on legacy rows without a UID. An occurrence number then
    // distinguishes identical physical copies, whose content and membership flags are interchangeable.
    private static String eventKey() {
        var values = List.of("CAST(timestamp AS BIGINT)", "CAST(observed_timestamp AS BIGINT)", "event_name", "trace_id", "span_id",
                "trace_flags", "severity_number", "severity_text", "body", "service_name", "scope_name", "scope_version", "scope_schema_url",
                "resource_schema_url", "json_to_string(scope_attributes)", "json_to_string(resource_attributes)", "json_to_string(log_attributes)");
        String fields = values.stream().map(v -> "COALESCE(encode(CAST(" + v + " AS STRING),'hex'),'-')").collect(Collectors.joining(","));
        return "encode(sha256(concat_ws('|'," + fields + ")),'hex')";
    }
}
