/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.metrics.inventory.greptime;

/** Qualifies provider-wide original names with the accepted instrument keys of the requested workspace. */
final class GreptimeInventoryOriginalNames {
    static final String RECEIPTS = "hertzbeat_catalog_metric_activity";

    private GreptimeInventoryOriginalNames() {
    }

    static String join(String workspace, String scalarColumn, String histogramColumn) {
        String options = "parse_json(s.semantic_options)";
        String name = "json_get_string(" + options + ", '$[\"metric.original_name\"]')";
        String unit = "json_get_string(" + options + ", '$[\"metric.unit\"]')";
        String type = "json_get_string(" + options + ", '$[\"metric.type\"]')";
        // MetricReceiptKeys uses Java String.length(), in UTF-16 code units.
        String nativeName = "COALESCE(i.name,i.table_name)";
        String length = "char_length(" + nativeName + ") + regexp_count(" + nativeName + ", '[\\x{10000}-\\x{10FFFF}]')";
        String key = "encode(sha256(concat(k.kind,'/',CAST(" + length + " AS STRING),'/'," + nativeName + ",i.unit)), 'hex')";
        // A native histogram and the numeric components of a classic histogram can have the same declared type.
        return " LEFT JOIN (SELECT i.table_id, i.name, k.native_histogram,"
                + " MAX(CASE WHEN k.kind='" + MetricReceiptKeys.DATADOG_DISTRIBUTION + "' THEN 1 ELSE 0 END) AS sketch_received FROM"
                + " (SELECT s.table_id,s.table_name," + name + " AS name,COALESCE(" + unit + ",'') AS unit," + type + " AS instrument"
                + " FROM information_schema.table_semantics s"
                + " WHERE s.table_catalog='greptime' AND s.table_schema=current_schema() AND s.source='opentelemetry') i"
                + " JOIN (VALUES ('gauge','gauge','',false),('counter','counter','',false),('updown_counter','updowncounter','',false),"
                + "('updowncounter','updowncounter','',false),('summary','summary','',false),('histogram','exponential_histogram','',true),"
                + "('histogram','" + MetricReceiptKeys.DATADOG_DISTRIBUTION + "','',true),('histogram','histogram','_bucket',false),"
                + "('counter','histogram','_count',false),('counter','histogram_sum','_sum',false))"
                + " AS k(instrument,kind,suffix,native_histogram) ON i.instrument=k.instrument AND ends_with(i.table_name,k.suffix)"
                + " AND (k.kind <> 'counter' OR NOT (ends_with(i.table_name,'_count') OR ends_with(i.table_name,'_sum')))"
                + " JOIN (SELECT DISTINCT metric_key FROM " + RECEIPTS + " WHERE workspace='" + workspace.replace("'", "''")
                + "' AND kind='received') a ON a.metric_key=" + key
                + " WHERE i.name IS NULL OR i.name <> 'mixed' GROUP BY i.table_id,i.name,k.native_histogram) AS n ON t.table_id=n.table_id"
                + " AND ((n.native_histogram AND " + histogramColumn + " IS NOT NULL)"
                + " OR (NOT n.native_histogram AND " + scalarColumn + " IS NOT NULL))";
    }
}
