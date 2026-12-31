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

package org.apache.hertzbeat.manager.service.metrics;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

/** One index probe for all matching metric groups, independent of the reference table's row count. */
final class ReferenceTableCells {
    private static final String INSERT = "INSERT INTO hzb_metric_reference_cell (table_id,row_num,column_num,cell_value) VALUES (?,?,?,?)";

    private record Column(String tableId, UUID revision, int index) { }

    private final Cache<Column, Map<String, String>> lookupColumns = Caffeine.newBuilder().maximumWeight(8 * 1024 * 1024)
            .weigher((Column key, Map<String, String> values) -> 1 + values.entrySet().stream()
                    .mapToInt(e -> 64 + 2 * (e.getKey().length() + e.getValue().length())).sum()).build();
    private final JdbcTemplate sql;
    private final NamedParameterJdbcTemplate named;

    ReferenceTableCells(JdbcTemplate sql) {
        this.sql = sql;
        named = new NamedParameterJdbcTemplate(sql);
    }

    void insert(String id, List<List<String>> rows) {
        var batch = new ArrayList<Object[]>(512);
        for (int row = 0; row < rows.size(); row++) {
            var values = rows.get(row);
            for (int col = 0; col < values.size(); col++) {
                String value = values.get(col);
                if (value.isEmpty()) { continue; }
                batch.add(new Object[]{id, row, col, value});
                if (batch.size() == 512) {
                    sql.batchUpdate(INSERT, batch);
                    batch.clear();
                }
            }
        }
        if (!batch.isEmpty()) { sql.batchUpdate(INSERT, batch); }
    }

    Map<String, String> column(String id, UUID revision, int primary, int output) {
        return lookupColumns.get(new Column(id, revision, output), column -> {
            var result = new HashMap<String, String>();
            sql.query("SELECT k.cell_value, v.cell_value FROM hzb_metric_reference_cell k JOIN hzb_metric_reference_cell v"
                            + " ON v.table_id=k.table_id AND v.row_num=k.row_num AND v.column_num=? WHERE k.table_id=? AND k.column_num=?",
                    row -> { result.put(row.getString(1), row.getString(2)); }, output, id, primary);
            return Map.copyOf(result);
        });
    }

    Map<String, Map<String, String>> find(String id, int lookup, List<Integer> output, Set<String> keys, List<String> columns) {
        if (keys.isEmpty()) { return Map.of(); }
        Map<String, Map<String, String>> matches = new HashMap<>();
        Map<String, Integer> foundRows = new HashMap<>();
        var params = Map.of("id", id, "lookup", lookup, "keys", keys, "output", output);
        named.query("SELECT k.cell_value,k.row_num,v.column_num,v.cell_value FROM hzb_metric_reference_cell k"
                + " LEFT JOIN hzb_metric_reference_cell v ON k.table_id=v.table_id AND k.row_num=v.row_num AND v.column_num IN (:output)"
                + " WHERE k.table_id=:id AND k.column_num=:lookup AND k.cell_value IN (:keys)", params, rs -> {
                    String key = rs.getString(1);
                    if (!keys.contains(key)) { return; }
                    int row = rs.getInt(2);
                    Integer seen = foundRows.putIfAbsent(key, row);
                    if (seen != null && seen != row) { throw new IllegalArgumentException("metric_reference_ambiguous_key"); }
                    var tags = matches.computeIfAbsent(key, unused -> new HashMap<>());
                    int col = rs.getInt(3);
                    if (!rs.wasNull()) { tags.put(columns.get(col), rs.getString(4)); }
                });
        return matches;
    }
}
