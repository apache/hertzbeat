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

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.apache.hertzbeat.common.observability.dto.log.LogAnalysis;
import org.apache.hertzbeat.common.observability.dto.log.LogFacets;

/** Returns the ranked prefixes and the unfiltered denominator from one scoped query. */
final class GreptimeLogHierarchy {
    private GreptimeLogHierarchy() { }

    static String sql(LogAnalysis.Request request, List<String> ctes) {
        int size = request.grouping().dimensions().size();
        var branches = new ArrayList<String>();
        var order = new ArrayList<String>();
        for (int i = 1; i <= size; i++) { order.add("ordinal" + i); }
        for (int depth = 1; depth <= size; depth++) {
            var fields = new ArrayList<>(List.of(depth + " AS depth", "s.count"));
            for (int i = 1; i <= size; i++) {
                fields.add(i <= depth ? "s.k" + i : "CAST(NULL AS STRING) AS k" + i);
                fields.add(i <= depth ? "s.v" + i : "CAST(NULL AS STRING) AS v" + i);
                fields.add(i <= depth ? "s.ordinal" + i : "CAST(NULL AS BIGINT) AS ordinal" + i);
            }
            if (request.measure() != null) { fields.add("s.samples, s.measurement"); }
            branches.add("SELECT " + String.join(", ", fields)
                    + GreptimeLogAdditionalMeasurements.columns(request.additionalMeasures(), "s", "", false) + " FROM selected" + depth + " s");
        }
        ctes.add("nodes AS (" + String.join(" UNION ALL ", branches) + ")");
        ctes.add("tree AS (SELECT *, COUNT(*) OVER () AS node_count FROM nodes)");
        String overflow = IntStream.rangeClosed(1, size).mapToObj(i -> "o" + i + ".overflow" + i).collect(Collectors.joining(" + "));
        String sources = IntStream.rangeClosed(1, size).mapToObj(i -> " CROSS JOIN overflow" + i + " o" + i).collect(Collectors.joining());
        return "WITH " + String.join(", ", ctes) + " SELECT totals.matched, " + overflow
                + " AS was_truncated, tree.* FROM totals" + sources + " LEFT JOIN tree ON true ORDER BY depth, " + String.join(", ", order);
    }

    static LogAnalysis.Result result(List<Map<String, Object>> rows, long total, LogFacets.Window window, LogAnalysis.Request request) {
        int size = request.grouping().dimensions().size();
        long overflow = GreptimeLogAnalysis.number(rows.getFirst().get("was_truncated"));
        var groups = new ArrayList<LogAnalysis.Group>();
        for (var row : rows) {
            if (overflow > size || overflow != GreptimeLogAnalysis.number(row.get("was_truncated"))
                    || total != GreptimeLogAnalysis.number(row.get("matched"))) {
                throw new IllegalArgumentException("Inconsistent hierarchy totals");
            }
            if (row.get("depth") == null && rows.size() == 1 && row.get("node_count") == null) { continue; }
            long depth = GreptimeLogAnalysis.number(row.get("depth"));
            if (depth < 1 || depth > size || rows.size() != GreptimeLogAnalysis.number(row.get("node_count"))) {
                throw new IllegalArgumentException("Incomplete analysis hierarchy");
            }
            groups.add(GreptimeLogAnalysis.group(row, request, (int) depth));
        }
        return new LogAnalysis.Result(window, null, request.view(), request.limit(), request.order(),
                request.minCount(), total, overflow > 0, null, groups, request.measure(), request.grouping(), request.additionalMeasures());
    }
}
