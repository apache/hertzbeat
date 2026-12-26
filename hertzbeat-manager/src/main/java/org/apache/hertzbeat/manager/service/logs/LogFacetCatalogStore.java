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

package org.apache.hertzbeat.manager.service.logs;

import tools.jackson.core.type.TypeReference;
import java.util.List;
import java.util.Objects;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.logs.catalog.LogFacetAliases;
import org.apache.hertzbeat.observability.logs.catalog.LogFacetDefinition;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Durable, compare-and-set workspace dictionary. A shared revision also guards cross-definition alias constraints. */
@Service
public class LogFacetCatalogStore implements LogFacetAliases {
    private static final String SELECT = "SELECT revision, definitions FROM hzb_log_facet_catalog WHERE workspace_id=?";
    private final JdbcTemplate sql;

    public LogFacetCatalogStore(JdbcTemplate sql) {
        this.sql = sql;
    }

    /** The revision remains monotonic when the last definition is deleted. */
    public record Catalog(long revision, List<LogFacetDefinition> definitions) { }

    public Catalog read(String workspace) {
        var rows = sql.query(SELECT, (rs, index) -> new Catalog(rs.getLong(1), decode(rs.getString(2))), workspace);
        return rows.isEmpty() ? new Catalog(0, List.of()) : rows.getFirst();
    }

    @Override
    public List<LogFacetDefinition> aliases(String workspace) {
        return sql.query("SELECT definitions FROM hzb_log_facet_catalog WHERE workspace_id=? AND has_aliases=TRUE",
                (rs, index) -> decode(rs.getString(1)), workspace).stream().flatMap(List::stream)
                .filter(d -> !d.sources().isEmpty()).toList();
    }

    private static List<LogFacetDefinition> decode(String json) {
        return Objects.requireNonNull(JsonUtil.fromJson(json, new TypeReference<List<LogFacetDefinition>>() { }));
    }

    public Catalog save(String workspace, Catalog change) {
        if (change == null || change.revision() < 0 || change.revision() == Long.MAX_VALUE) {
            throw new IllegalArgumentException("invalid_log_facet_revision");
        }
        var definitions = LogFacetDefinition.validate(change.definitions());
        String json = Objects.requireNonNull(JsonUtil.toJson(definitions));
        boolean aliases = definitions.stream().anyMatch(def -> !def.sources().isEmpty());
        if (change.revision() == 0) {
            try {
                sql.update("INSERT INTO hzb_log_facet_catalog (workspace_id,revision,definitions,has_aliases) VALUES (?,1,?,?)",
                        workspace, json, aliases);
            } catch (DuplicateKeyException stale) {
                throw conflict();
            }
        } else if (sql.update("UPDATE hzb_log_facet_catalog SET revision=revision+1,definitions=?,has_aliases=?"
                + " WHERE workspace_id=? AND revision=?", json, aliases, workspace, change.revision()) != 1) {
            throw conflict();
        }
        return new Catalog(change.revision() + 1, definitions);
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "log_facet_catalog_changed");
    }
}
