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

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.apache.hertzbeat.common.observability.dto.log.LogSubquery;
import org.apache.hertzbeat.common.observability.query.MetricReferenceJoin;
import org.apache.hertzbeat.observability.logs.pipeline.LogLookup;
import org.apache.hertzbeat.observability.logs.service.LogReferenceTableLookup;
import org.apache.hertzbeat.observability.metrics.reference.MetricReferenceLookup;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** Workspace-scoped metadata with atomic, revision-checked replacement and indexed lookups. */
@Service
public class MetricReferenceTableStore implements MetricReferenceLookup, LogReferenceTableLookup, LogLookup.Tables {
    private static final String FIELDS = "table_name,revision,primary_column,columns_json,row_count";
    private final JdbcTemplate sql;
    private final ObjectMapper json;
    private final TransactionTemplate transaction;
    private final ReferenceTableCells cells;

    public MetricReferenceTableStore(JdbcTemplate sql, ObjectMapper json, TransactionTemplate transaction) {
        this.sql = sql;
        this.json = json;
        this.transaction = transaction;
        cells = new ReferenceTableCells(sql);
    }

    /** Available column names and current import revision, without exposing unrelated cell contents. */
    public record Summary(String name, UUID revision, String primaryKey, List<String> columns, int rowCount) { }

    /** Catalog page ordered by immutable table name. */
    public record Page(List<Summary> items, String next) { }

    /** An absent revision creates a new table. */
    public record Import(String name, UUID revision, String primaryKey, String csv) { }

    private record Stored(String id, Summary summary) { }

    public Page list(String workspace, String after) {
        if (after != null && !MetricReferenceJoin.validTable(after)) { throw invalid(); }
        var rows = sql.query("SELECT " + FIELDS + " FROM hzb_metric_reference_table WHERE workspace_id=? AND table_name>? ORDER BY table_name LIMIT 51",
                summaryMapper(), workspace, after == null ? "" : after);
        return rows.size() > 50 ? new Page(rows.subList(0, 50), rows.get(49).name()) : new Page(rows, null);
    }

    public Summary read(String workspace, String name) {
        return stored(workspace, name).summary();
    }

    private RowMapper<Summary> summaryMapper() {
        return (rs, number) -> new Summary(rs.getString("table_name"), UUID.fromString(rs.getString("revision")), rs.getString("primary_column"),
                List.of(json.readValue(rs.getString("columns_json"), String[].class)), rs.getInt("row_count"));
    }

    private Stored stored(String workspace, String name) {
        if (!MetricReferenceJoin.validTable(name)) { throw invalid(); }
        var summary = summaryMapper();
        return sql.query("SELECT table_id," + FIELDS + " FROM hzb_metric_reference_table WHERE workspace_id=? AND table_name=?",
                (rs, n) -> new Stored(rs.getString("table_id"), summary.mapRow(rs, n)), workspace, name)
                .stream().findFirst().orElseThrow(MetricReferenceLookup.MissingTable::new);
    }

    public Summary save(String workspace, Import request) {
        if (request == null || !MetricReferenceJoin.validTable(request.name()) || !MetricReferenceJoin.validTag(request.primaryKey())) { throw invalid(); }
        var data = ReferenceTableImport.parse(request.csv(), request.primaryKey());
        var saved = new Summary(request.name(), UUID.randomUUID(), request.primaryKey(), data.columns(), data.rows().size());
        try {
            return transaction.execute(status -> {
                String id;
                String columns = json.writeValueAsString(saved.columns());
                if (request.revision() == null) {
                    id = UUID.randomUUID().toString();
                    sql.update("INSERT INTO hzb_metric_reference_table (workspace_id,table_id," + FIELDS + ") VALUES (?,?,?,?,?,?,?)",
                            workspace, id, saved.name(), saved.revision().toString(), saved.primaryKey(), columns, saved.rowCount());
                } else {
                    var old = stored(workspace, saved.name());
                    id = old.id();
                    if (sql.update("UPDATE hzb_metric_reference_table SET revision=?,primary_column=?,columns_json=?,row_count=?"
                                    + " WHERE workspace_id=? AND table_id=? AND revision=?", saved.revision().toString(), saved.primaryKey(), columns,
                            saved.rowCount(), workspace, id, request.revision().toString()) != 1) { throw conflict(); }
                    sql.update("DELETE FROM hzb_metric_reference_cell WHERE table_id=?", id);
                }
                cells.insert(id, data.rows());
                return saved;
            });
        } catch (DuplicateKeyException simultaneousCreate) {
            throw conflict();
        }
    }

    public void delete(String workspace, String name, UUID revision) {
        if (!MetricReferenceJoin.validTable(name) || revision == null) { throw invalid(); }
        if (sql.update("DELETE FROM hzb_metric_reference_table WHERE workspace_id=? AND table_name=? AND revision=?",
                workspace, name, revision.toString()) != 1) { throw conflict(); }
    }

    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Projection resolve(String workspace, MetricReferenceJoin join, Set<String> keys) {
        var table = stored(workspace, join.table());
        var columns = table.summary().columns();
        int lookup = columns.indexOf(join.column());
        if (lookup < 0 || !columns.containsAll(join.columns())) { throw invalid(); }
        var projected = join.columns().stream().map(columns::indexOf).toList();
        return new Projection(table.summary().revision(), cells.find(table.id(), lookup, projected, keys, columns));
    }

    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public LogSubquery.Membership membership(String workspace, LogSubquery.Reference reference) {
        var table = stored(workspace, reference.table());
        int column = table.summary().columns().indexOf(reference.column());
        if (column < 0) { throw invalid(); }
        var keys = new StringBuilder();
        sql.query("SELECT cell_value FROM hzb_metric_reference_cell WHERE table_id=? AND column_num=?",
                row -> {
                    if (!keys.isEmpty()) { keys.append('\0'); }
                    keys.append(row.getString(1));
                }, table.id(), column);
        return new LogSubquery.Membership(table.summary().revision(), keys.toString());
    }

    @Override
    public void validate(String workspace, LogLookup.Reference reference) {
        lookupTable(workspace, reference);
    }

    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, String> column(String workspace, LogLookup.Reference reference) {
        var table = lookupTable(workspace, reference);
        var definition = table.summary();
        return cells.column(table.id(), definition.revision(), definition.columns().indexOf(definition.primaryKey()),
                definition.columns().indexOf(reference.column()));
    }

    private Stored lookupTable(String workspace, LogLookup.Reference reference) {
        var table = stored(workspace, reference.table());
        if (!table.summary().columns().contains(reference.column())) {
            throw invalid();
        }
        return table;
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "metric_reference_revision_conflict");
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("invalid_metric_reference_table");
    }
}
