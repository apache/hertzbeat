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
import java.util.UUID;
import org.apache.hertzbeat.observability.metrics.derived.DerivedMetric;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Durable, revision-checked workspace definitions shared by interactive and scheduled metric reads. */
@Service
public class DerivedMetricStore implements DerivedMetric.Source {
    private final JdbcTemplate sql;
    private static final String COLUMNS = "metric_name, revision, metric_a, metric_b, formula";

    public DerivedMetricStore(JdbcTemplate sql) {
        this.sql = sql;
    }

    /** A saved definition and the revision required to change or delete it. */
    public record Entry(String name, UUID revision, DerivedMetric definition) {
    }

    /** Keyset page in immutable metric name order. */
    public record Page(List<Entry> items, String next) {
    }

    public Page list(String workspace, String after) {
        if (after != null && !DerivedMetric.named(after)) {
            throw new IllegalArgumentException("Invalid derived metric cursor");
        }
        var rows = sql.query("SELECT " + COLUMNS + " FROM hzb_derived_metric WHERE workspace_id=? AND metric_name>? ORDER BY metric_name LIMIT 51",
                (r, i) -> new Entry(r.getString(1), UUID.fromString(r.getString(2)),
                        new DerivedMetric(r.getString(3), r.getString(4), r.getString(5))), workspace, after == null ? "" : after);
        return rows.size() > 50 ? new Page(rows.subList(0, 50), rows.get(49).name()) : new Page(rows, null);
    }

    @Override
    public DerivedMetric find(String workspace, String name) {
        return sql.query("SELECT metric_a,metric_b,formula FROM hzb_derived_metric WHERE workspace_id=? AND metric_name=?",
                (r, i) -> new DerivedMetric(r.getString(1), r.getString(2), r.getString(3)), workspace, name).stream().findFirst().orElse(null);
    }

    public Entry save(String workspace, String name, UUID expected, DerivedMetric definition) {
        if (!DerivedMetric.named(name) || definition == null) {
            throw new IllegalArgumentException("Invalid derived metric");
        }
        UUID revision = UUID.randomUUID();
        if (expected == null) {
            try {
                sql.update("INSERT INTO hzb_derived_metric (workspace_id," + COLUMNS + ") VALUES (?,?,?,?,?,?)",
                        workspace, name, revision.toString(), definition.a(), definition.b(), definition.formula());
            } catch (DuplicateKeyException duplicate) {
                throw conflict();
            }
        } else if (sql.update("UPDATE hzb_derived_metric SET revision=?,metric_a=?,metric_b=?,formula=? "
                        + "WHERE workspace_id=? AND metric_name=? AND revision=?", revision.toString(),
                definition.a(), definition.b(), definition.formula(), workspace, name, expected.toString()) != 1) {
            throw conflict();
        }
        return new Entry(name, revision, definition);
    }

    public void delete(String workspace, String name, UUID revision) {
        if (sql.update("DELETE FROM hzb_derived_metric WHERE workspace_id=? AND metric_name=? AND revision=?", workspace, name, revision.toString()) != 1) {
            throw conflict();
        }
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "derived_metric_revision_conflict");
    }
}
