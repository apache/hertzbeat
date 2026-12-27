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

import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.literal;

import org.apache.hertzbeat.warehouse.repository.GreptimeFrontendImpact.Filters;

/** Reduces one row per correlated browser request to bounded service, page, action and facet results. */
final class FrontendImpactGroups {
    private static final String SAMPLE_ORDER = " ORDER BY sample_browser IS NULL,affected DESC,seen_ns DESC,trace_id,server_id";

    private FrontendImpactGroups() { }

    static String select(Filters filters) {
        return "choices AS (SELECT *," + match("journey", filters.journey()) + " AS journey_ok," + match("action", filters.operation())
                + " AS operation_ok," + match("page", filters.view()) + " AS view_ok,"
                + "CASE WHEN journey IS NOT NULL AND trim(journey_id)<>'' THEN named_struct('service',browser_app,'ns',ns,'env',env,'id',journey_id)"
                + " END AS journey_key FROM labels),"
                + """
                selected AS (
                    SELECT *,browser_id IS NOT NULL AND journey_ok AND operation_ok AND view_ok AS chosen FROM choices
                ), population AS (
                    SELECT *,CASE WHEN chosen THEN browser_id END AS client,CASE WHEN chosen AND sampleable THEN browser_id END AS sample_browser,
                        CASE WHEN chosen THEN failed ELSE 0 END AS affected,
                        COUNT(CASE WHEN chosen THEN latency_ns END) OVER (PARTITION BY period) AS latency_count,
                        ROW_NUMBER() OVER (PARTITION BY period ORDER BY CASE WHEN chosen THEN latency_ns END ASC NULLS LAST) AS latency_rank,
                        MIN(outcome_min) OVER attempt AS least_outcome,MAX(outcome_max) OVER attempt AS greatest_outcome
                    FROM selected WINDOW attempt AS (PARTITION BY period,journey_key,chosen)
                ), expanded AS (
                    SELECT *,CASE category WHEN 'page' THEN page WHEN 'action' THEN action WHEN 'journey_rate' THEN journey
                        WHEN 'journey_option' THEN journey WHEN 'operation_option' THEN action WHEN 'view_option' THEN page END AS label
                    FROM population CROSS JOIN (VALUES ('all'),('page'),('action'),('journey_rate'),('journey_option'),('operation_option'),('view_option')) t(category)
                    WHERE category='all' OR category='journey_rate' AND chosen OR period='current' AND
                        (category IN ('page','action') AND chosen OR category='journey_option' OR category='operation_option' AND journey_ok
                        OR category='view_option' AND journey_ok AND operation_ok)
                ), grouped AS (
                    SELECT period,category,label,SUM(backend) AS backend,COUNT(browser_id) AS all_browsers,
                        SUM(CASE WHEN browser_id IS NOT NULL THEN backend ELSE 0 END) AS linked,COUNT(client) AS requests,SUM(affected) AS affected,
                        COUNT(CASE WHEN chosen THEN page END) AS paged,COUNT(CASE WHEN chosen THEN action END) AS acted,
                        COUNT(DISTINCT CASE WHEN chosen THEN page END) AS pages,COUNT(DISTINCT CASE WHEN chosen THEN action END) AS actions,
                        COUNT(DISTINCT CASE WHEN chosen AND action IS NOT NULL THEN activity_key END) AS attempts,
                        COUNT(DISTINCT CASE WHEN affected=1 AND action IS NOT NULL THEN activity_key END) AS affected_attempts,
                        COUNT(DISTINCT CASE WHEN chosen AND action IS NOT NULL AND outcome='success' THEN activity_key END) AS successes,
                        COUNT(DISTINCT CASE WHEN chosen AND action IS NOT NULL AND outcome='failure' THEN activity_key END) AS failures,
                        COUNT(DISTINCT CASE WHEN chosen THEN journey_key END) AS journey_attempts,
                        COUNT(DISTINCT CASE WHEN chosen AND least_outcome=1 AND greatest_outcome=1 THEN journey_key END) AS journey_successes,
                        COUNT(DISTINCT CASE WHEN chosen AND least_outcome=0 AND greatest_outcome=0 THEN journey_key END) AS journey_failures,
                        COUNT(CASE WHEN chosen THEN latency_ns END) AS latencies,
                        MAX(CASE WHEN chosen AND latency_rank=1+(latency_count-1)*19/20 THEN latency_ns END) AS p95_lower_ns,
                        MAX(CASE WHEN chosen AND latency_rank=1+((latency_count-1)*19+19)/20 THEN latency_ns END) AS p95_upper_ns,
                        SUM(CASE WHEN chosen THEN classified ELSE 0 END) AS classified,
                """ + coverage("uid", "users") + "," + coverage("sid", "sessions") + "," + coverage("account", "accounts") + ","
                + first("trace_id") + "," + first("server_id") + "," + first("sample_browser") + "," + first("seen_ns") + """
                     FROM expanded WHERE category='all' OR label IS NOT NULL GROUP BY period,category,label
                 ), ranked AS (
                     SELECT *,ROW_NUMBER() OVER (PARTITION BY period,category ORDER BY
                         CASE category WHEN 'action' THEN affected_attempts WHEN 'page' THEN affected ELSE 0 END DESC,
                         CASE WHEN category='action' THEN attempts ELSE all_browsers END DESC,label) AS rank,
                         AVG(CASE WHEN category='journey_rate' THEN CAST(journey_successes AS DOUBLE)/NULLIF(journey_successes+journey_failures,0) END)
                             OVER (PARTITION BY period) AS average_journey_rate,
                         COUNT(CASE WHEN category='journey_rate' AND journey_successes+journey_failures>0 THEN 1 END)
                             OVER (PARTITION BY period) AS measured_journeys
                     FROM grouped
                 ) SELECT * FROM ranked WHERE category<>'journey_rate' AND rank<=20 ORDER BY period,category,rank
                """;
    }

    private static String first(String key) {
        return "first_value(" + key + SAMPLE_ORDER + ") AS " + key;
    }

    private static String match(String column, String filter) {
        return filter == null ? "true" : "COALESCE(" + column + "=" + literal(filter) + ",false)";
    }

    private static String coverage(String field, String label) {
        String known = "CASE WHEN chosen THEN " + field + " END";
        String failed = "CASE WHEN affected=1 THEN " + field + " END";
        return "COUNT(" + known + ") AS known_" + label + ",COUNT(" + failed + ") AS affected_known_" + label
                + ",COUNT(DISTINCT " + known + ") AS " + label + ",COUNT(DISTINCT " + failed + ") AS affected_" + label;
    }
}
