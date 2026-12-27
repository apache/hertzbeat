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

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.TRACE_TABLE_NAME;
import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.attribute;
import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.literal;

import java.util.List;
import java.util.StringJoiner;
import org.apache.hertzbeat.warehouse.repository.GreptimeFrontendImpact.Filters;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeNativeTraces;

/** Resolves browser ancestry of exact service requests before measuring frontend activity. */
final class FrontendImpactQuery {
    private static final String SERVER = "s.span_kind IN ('SERVER','SPAN_KIND_SERVER')";
    private static final String FETCH_SCOPE = "scope_name IN ('@opentelemetry/instrumentation-fetch','@opentelemetry/instrumentation-xml-http-request')";

    private FrontendImpactQuery() { }

    static String build(Scope scope, Filters filters, long prior) {
        var range = new Scope(scope.workspace(), prior < 0 ? scope.start() : prior, scope.end(), null, scope.environment(), scope.exactName(), scope.exactNamespace());
        String target = SERVER + " AND " + GreptimeServiceObservationRepository.identity("s", range, range.exactName(), range.exactNamespace(), range.environment());
        String candidates = "SELECT s.trace_id FROM " + TRACE_TABLE_NAME + " s WHERE " + target;
        String accepted = GreptimeNativeTraces.acceptedRows(GreptimeNativeTraces.resource(null, "hertzbeat.workspace_id") + "=" + literal(scope.workspace())
                + " AND trace_id IN (" + candidates + ")");
        // The raw service scan finds candidate IDs only. Apply the identity again after retry resolution.
        return "WITH RECURSIVE versions AS (SELECT s.*,COUNT(*) OVER (PARTITION BY trace_id,span_id) AS copies,COUNT(*) OVER (PARTITION BY trace_id) AS trace_size,"
                + "CAST(json_get(span_attributes,'$') AS BYTEA) AS span_doc,CAST(json_get(resource_attributes,'$') AS BYTEA) AS resource_doc FROM (" + accepted + ") s),"
                + " signals AS (SELECT s.*," + target + " AS target,CASE WHEN timestamp<to_timestamp_millis(" + scope.start()
                + ") THEN 'previous' ELSE 'current' END AS period," + attribute("resource_attributes", "telemetry.sdk.language") + " AS language,"
                + attribute("resource_attributes", "service.namespace") + " AS ns," + attribute("resource_attributes", "deployment.environment.name") + " AS env,"
                + "COALESCE(" + httpStatus("http.response.status_code") + "," + httpStatus("http.status_code") + ") AS http,"
                + text("span_doc", "app.journey.name") + " AS journey_name," + text("span_doc", "app.journey.id") + " AS journey_id,"
                + text("span_doc", "app.journey.outcome") + " AS journey_outcome"
                + " FROM versions s WHERE regexp_like(trace_id,'^[0-9a-f]{32}$') AND trace_id<>'00000000000000000000000000000000'),"
                + " nodes AS (SELECT s.*,MIN(CASE WHEN copies=1 AND regexp_like(span_id,'^[0-9a-f]{16}$') AND span_id<>'0000000000000000'"
                + " AND (parent_span_id IS NULL OR parent_span_id='' OR (regexp_like(parent_span_id,'^[0-9a-f]{16}$') AND parent_span_id<>'0000000000000000')) AND CAST(timestamp AS BIGINT)>=0"
                + " AND duration_nano BETWEEN 0 AND 9007199254740991 AND (timestamp_end IS NULL OR CAST(timestamp_end AS BIGINT)-CAST(timestamp AS BIGINT)=duration_nano)"
                + " THEN 1 ELSE 0 END) OVER (PARTITION BY trace_id)=1 AS sampleable,"
                + "span_kind IN ('CLIENT','SPAN_KIND_CLIENT') AND (" + FETCH_SCOPE + " OR language='webjs') AND COALESCE("
                + attribute("span_attributes", "http.request.method") + "," + attribute("span_attributes", "http.method") + ") IS NOT NULL AS browser,"
                + "CASE WHEN span_status_code IN ('ERROR','STATUS_CODE_ERROR') OR http BETWEEN 400 AND 599 THEN 1 ELSE 0 END AS failed,"
                + "CASE WHEN span_status_code IN ('OK','STATUS_CODE_OK','ERROR','STATUS_CODE_ERROR') OR http IS NOT NULL THEN 1 ELSE 0 END AS classified"
                + " FROM signals s)," + ANCESTRY + activities() + FrontendImpactGroups.select(filters);
    }

    private static String httpStatus(String key) {
        String value = attribute("span_attributes", key);
        return "CASE WHEN regexp_like(" + value + ",'^[1-5][0-9]{2}$') THEN CAST(" + value + " AS INT) END";
    }

    // Each unique node has at most one parent. Starting at observed roots or gaps visits each reachable node once.
    // A cycle has no root. Sibling conflicts or cycles only withhold samples from the strict whole-trace reader.
    private static final String ANCESTRY = """
            targets AS (
                SELECT period,trace_id,span_id AS server_id,MAX(failed) AS server_failed,MAX(classified) AS server_classified,
                    MIN(CAST(timestamp AS BIGINT)) AS seen_ns,MAX(trace_size) AS trace_size,BOOL_AND(sampleable) AS valid_payload
                FROM nodes WHERE target AND regexp_like(span_id,'^[0-9a-f]{16}$') AND span_id<>'0000000000000000'
                GROUP BY period,trace_id,span_id
            ), unique_nodes AS (
                SELECT trace_id,span_id,parent_span_id,browser FROM nodes
                WHERE copies=1 AND regexp_like(span_id,'^[0-9a-f]{16}$') AND span_id<>'0000000000000000'
            ), walk(trace_id,span_id,lineage,browser_id) AS (
                SELECT c.trace_id,c.span_id,[c.span_id],CASE WHEN c.browser THEN c.span_id END
                FROM unique_nodes c LEFT JOIN unique_nodes p ON p.trace_id=c.trace_id AND p.span_id=c.parent_span_id WHERE p.span_id IS NULL
                UNION ALL
                SELECT c.trace_id,c.span_id,array_append(w.lineage,c.span_id),CASE WHEN c.browser THEN c.span_id ELSE w.browser_id END
                FROM walk w JOIN unique_nodes c ON c.trace_id=w.trace_id AND c.parent_span_id=w.span_id
            ), reached AS (
                SELECT *,COUNT(*) OVER (PARTITION BY trace_id) AS reachable FROM walk
            ), requests AS (
                SELECT t.period,t.trace_id,r.browser_id,COUNT(*) AS backend,MAX(t.server_failed) AS server_failed,MAX(t.server_classified) AS server_classified,
                    BOOL_AND(t.valid_payload AND r.reachable=t.trace_size) AS sampleable,
                    first_value(t.server_id ORDER BY t.server_failed DESC,t.seen_ns DESC,t.server_id) AS server_id,
                    first_value(t.seen_ns ORDER BY t.server_failed DESC,t.seen_ns DESC,t.server_id) AS seen_ns,
                    first_value(r.lineage ORDER BY t.server_failed DESC,t.seen_ns DESC,t.server_id) AS lineage
                FROM targets t LEFT JOIN reached r ON r.trace_id=t.trace_id AND r.span_id=t.server_id GROUP BY t.period,t.trace_id,r.browser_id
            ),
            """;

    private static String activities() {
        String sameJourney = "PARTITION BY r.period,r.trace_id,r.browser_id,j.journey_name,j.journey_id";
        String outcome = "CASE j.journey_outcome WHEN 'success' THEN 1 WHEN 'failure' THEN 0 END";
        return "activities AS (SELECT r.*,c.service_name AS browser_app,c.ns,c.env,"
                + "greatest(r.server_failed,c.failed) AS failed,greatest(r.server_classified,c.classified) AS classified,"
                + "CASE WHEN c.duration_nano>=0 AND CAST(c.timestamp AS BIGINT)>0 AND CAST(c.timestamp_end AS BIGINT)-CAST(c.timestamp AS BIGINT)=c.duration_nano"
                + " THEN c.duration_nano END AS latency_ns,"
                + identity("user.id", "usr.id", "enduser.id") + " AS uid," + identity("account.id") + " AS account," + identity("session.id") + " AS sid,"
                + "COALESCE(" + text("c.span_doc", "app.page.route") + "," + text("a.span_doc", "app.page.route") + ") AS raw_page,"
                + "COALESCE(" + text("a.span_doc", "app.operation.name") + "," + text("a.span_doc", "app.action.name") + ") AS raw_action,"
                + "CASE WHEN " + text("a.span_doc", "app.operation.name") + " IS NOT NULL THEN " + text("a.span_doc", "app.operation.outcome")
                + " ELSE " + text("a.span_doc", "app.action.outcome") + " END AS outcome,concat(a.trace_id,a.span_id) AS activity_key,"
                + "j.journey_name AS raw_journey,j.journey_id,MIN(" + outcome + ") OVER (" + sameJourney + ") AS outcome_min,"
                + "MAX(" + outcome + ") OVER (" + sameJourney + ") AS outcome_max,"
                + "ROW_NUMBER() OVER (PARTITION BY r.period,r.trace_id,r.browser_id ORDER BY array_position(r.lineage,j.span_id) DESC NULLS LAST) AS proximity"
                + " FROM requests r LEFT JOIN nodes c ON r.trace_id=c.trace_id AND r.browser_id=c.span_id AND c.copies=1"
                + " LEFT JOIN nodes a ON a.span_id=c.parent_span_id AND " + browserActivity("a")
                + " LEFT JOIN nodes j ON j.journey_name IS NOT NULL AND array_position(r.lineage,j.span_id)<array_position(r.lineage,c.span_id) AND " + browserActivity("j") + "),"
                + " labels AS (SELECT *, " + safeLabel("raw_page", FrontendImpactLabel.ROUTE) + " AS page,"
                + safeLabel("raw_action", FrontendImpactLabel.NAME) + " AS action," + safeLabel("raw_journey", FrontendImpactLabel.NAME)
                + " AS journey FROM activities WHERE proximity=1),";
    }

    private static String text(String document, String key) {
        String value = attribute(document, key);
        // Greptime also stringifies numeric and boolean JSON values. JSONPath string comparison retains the native type.
        String path = "$[\"" + key + "\"] ? (@ >= \" \")";
        return "CASE WHEN json_path_exists(" + document + "," + literal(path) + ") AND trim(" + value + ")<>'' THEN " + value + " END";
    }

    private static String identity(String... keys) {
        var sources = new StringJoiner(",", "COALESCE(", ")");
        for (String column : List.of("c.span_doc", "a.span_doc", "c.resource_doc")) {
            for (String key : keys) {
                sources.add(text(column, key));
            }
        }
        return sources.toString();
    }

    private static String browserActivity(String alias) {
        return alias + ".trace_id=c.trace_id AND " + alias + ".copies=1 AND " + alias + ".service_name=c.service_name AND COALESCE(" + alias + ".ns,'')=COALESCE(c.ns,'')"
                + " AND COALESCE(" + alias + ".env,'')=COALESCE(c.env,'') AND " + alias + ".span_kind IN ('INTERNAL','SPAN_KIND_INTERNAL')"
                + " AND COALESCE(" + alias + ".language,'webjs') IN ('webjs','js')";
    }

    private static String safeLabel(String field, FrontendImpactLabel kind) {
        var sql = new StringBuilder("CASE WHEN ").append(kind.predicate(field));
        for (String id : List.of("uid", "sid", "account", "journey_id")) {
            sql.append(" AND (").append(id).append(" IS NULL OR strpos(").append(field).append(",").append(id)
                    .append(")=0 OR (").append(field).append("<>").append(id).append(" AND strpos(")
                    .append(words(field)).append(",").append(words(id)).append(")=0))");
        }
        return sql + " THEN " + field + " END";
    }

    private static String words(String field) {
        return "concat(' ',trim(regexp_replace(" + field + ",'[^\\p{L}\\p{M}\\p{N}]+',' ','g')),' ')";
    }
}
