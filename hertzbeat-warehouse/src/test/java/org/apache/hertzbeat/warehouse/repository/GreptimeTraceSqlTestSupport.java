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

import java.sql.Connection;
import java.sql.SQLException;

final class GreptimeTraceSqlTestSupport {
    private GreptimeTraceSqlTestSupport() { }

    static void installFunctions(Connection db) throws SQLException {
        // DuckDB's json_extract returns typed JSON for a key and a list of typed JSON values for a wildcard.
        try (var sql = db.createStatement()) {
            sql.execute("""
                    CREATE MACRO json_get(doc,path) AS json_extract(doc,path);
                    CREATE MACRO json_object_keys(v) AS json_keys(v);
                    CREATE MACRO json_is_string(v) AS json_type(v)='VARCHAR';
                    CREATE MACRO regexp_like(v,p) AS regexp_matches(v,p);
                    CREATE MACRO arrays_zip(keys,vals) AS list_zip(keys,vals);
                    CREATE MACRO array_except(entries,ignored) AS list_filter(entries,e -> NOT list_contains(ignored,e))
                    """);
        }
    }

    static String duckDbTypes(String sql) {
        return sql.replace(" AS ARRAY<BYTEA>", " AS JSON[]").replace(" AS BYTEA)", " AS JSON)");
    }
}
