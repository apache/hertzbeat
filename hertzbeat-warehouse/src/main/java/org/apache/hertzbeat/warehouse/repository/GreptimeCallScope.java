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

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;

/** Discovers historical parent and producer traces before loading the full span columns. */
final class GreptimeCallScope {
    private static final int MAX_OUTSIDE_TRACES = 256;

    private GreptimeCallScope() {
    }

    static <T> T read(GreptimeServiceSpans complete, Function<String, List<Map<String, Object>>> query,
                      Function<GreptimeServiceSpans, T> load) {
        String discovery = discoveryQuery(complete);
        Set<String> outside = identifiers(query.apply(discovery));
        // A new historical parent or linked producer may arrive between discovery and the aggregate.
        for (int attempt = 0; attempt < 2 && outside.size() <= MAX_OUTSIDE_TRACES; attempt++) {
            if (outside.stream().anyMatch(id -> id.length() > 64)) {
                break;
            }
            T result = load.apply(complete.includingHistory(outside));
            Set<String> current = identifiers(query.apply(discovery));
            if (outside.containsAll(current)) {
                return result;
            }
            outside = current;
        }
        return load.apply(complete);
    }

    private static String discoveryQuery(GreptimeServiceSpans spans) {
        String window = GreptimeServiceSpans.inWindow("timestamp", spans.start(), spans.end());
        String table = GreptimeServiceSpans.TABLE;
        String tenant = spans.tenant();
        // Keep the array and ordinal together in the recursive projection. The call join validates each candidate link.
        return "WITH RECURSIVE scoped AS (SELECT trace_id,span_kind,span_links FROM " + table
                + " WHERE " + tenant + " AND " + window + ")"
                + """
                    , link_indices(links,idx) AS (
                        SELECT span_links AS links,CAST(0 AS BIGINT) AS idx FROM scoped
                        WHERE span_kind IN ('CONSUMER','SPAN_KIND_CONSUMER') AND json_get_object(span_links,'$[0]') IS NOT NULL
                        UNION ALL SELECT links,idx+1 AS idx FROM link_indices
                        WHERE json_get_object(links,concat('$[',CAST(idx+1 AS STRING),']')) IS NOT NULL)
                    """
                + "SELECT DISTINCT trace_id AS outside_trace_id FROM " + table + " WHERE " + tenant
                + " AND NOT (" + window + ") AND trace_id <> '' AND trace_id IN "
                + "(SELECT trace_id FROM scoped UNION ALL SELECT json_get_string(links,concat('$[',CAST(idx AS STRING),'].trace_id'))"
                + " FROM link_indices) LIMIT " + (MAX_OUTSIDE_TRACES + 1);
    }

    private static Set<String> identifiers(List<Map<String, Object>> rows) {
        Set<String> ids = new HashSet<>();
        for (var row : rows) {
            if (!(row.get("outside_trace_id") instanceof String id) || id.isEmpty()) {
                throw new IllegalStateException("Missing trace identity in service map discovery");
            }
            ids.add(id);
        }
        return ids;
    }
}
