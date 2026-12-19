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

package org.apache.hertzbeat.manager.setup.workflow;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.nio.file.Path;
import java.sql.DriverManager;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ServiceMapBindingMigrationTest {
    @TempDir
    Path directory;

    @Test
    void upgradeCreatesCaseSensitiveBindingsBeforeTheManagerStarts() throws Exception {
        String url = "jdbc:h2:file:" + directory.resolve("service-map") + ";MODE=MYSQL";
        migrate(url, "200");
        try (var db = DriverManager.getConnection(url, "sa", ""); var sql = db.createStatement()) {
            sql.executeUpdate("INSERT INTO hzb_service_map_binding (service_key, revision, target_basis_points, window_days)"
                    + " VALUES ('service:X', 0, 9900, 7), ('service:x', 0, 9500, 1)");
        }
        assertEquals(0, migrate(url, "200"));
        try (var db = DriverManager.getConnection(url, "sa", ""); var sql = db.createStatement();
             var rows = sql.executeQuery("SELECT target_basis_points, objective_json, objective_targets_json, burn_rate_json"
                     + " FROM hzb_service_map_binding WHERE service_key='service:X'")) {
            rows.next();
            assertEquals(9900, rows.getInt(1));
            assertNull(rows.getString(2));
            assertNull(rows.getString(3));
            assertNull(rows.getString(4));
        }
    }

    private int migrate(String url, String target) {
        return Flyway.configure().dataSource(url, "sa", "")
                .locations("classpath:db/migration/h2")
                .target(target).cleanDisabled(true).load().migrate().migrationsExecuted;
    }
}
