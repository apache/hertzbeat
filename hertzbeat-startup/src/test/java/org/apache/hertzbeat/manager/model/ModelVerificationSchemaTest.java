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

package org.apache.hertzbeat.manager.model;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Set;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

class ModelVerificationSchemaTest {

    @Test
    void h2FreshBaselineRunsTheShippedSharedB200Schema() {
        var source = PublicB200Schema.fresh("model-verification-baseline");
        var sql = new JdbcTemplate(source);

        assertEquals(Set.of("revision_id", "status", "elapsed_ms", "checked_at"),
                Set.copyOf(sql.queryForList(
                        "select column_name from information_schema.columns "
                                + "where table_name='HZB_MODEL_VERIFICATION'", String.class)
                        .stream().map(column -> column.toLowerCase(Locale.ROOT)).toList()));

        sql.update("insert into hzb_model_profile values(?,?,?,?)",
                "profile-a", "Synthetic profile", 1, 0L);
        sql.update("insert into hzb_model_profile_revision "
                        + "(id,profile_id,revision_number,name,provider_uid,provider_type,base_url,model,"
                        + "capability,created_at) values(?,?,?,?,?,?,?,?,?,?)",
                "profile-a@1", "profile-a", 1, "Synthetic revision", "provider", "openai-compatible",
                "https://example.invalid/v1", "synthetic-model", "LANGUAGE", 1L);
        sql.update("insert into hzb_model_verification values(?,?,?,?)",
                "profile-a@1", "OK", 12L, 34L);

        assertEquals("OK", sql.queryForObject(
                "select status from hzb_model_verification where revision_id=?", String.class, "profile-a@1"));
        assertThrows(DataIntegrityViolationException.class, () -> sql.update(
                "insert into hzb_model_verification values(?,?,?,?)",
                "missing-revision@1", "OK", 12L, 34L));
    }

    @ParameterizedTest
    @ValueSource(strings = {"h2", "mysql", "postgresql"})
    void freshAndUpgradeResourcesShipTheSameSafeReceiptContract(String vendor) throws Exception {
        String upgrade = resource("/db/migration/" + vendor + "/V200__create_entity_foundation.sql");
        String baseline = "h2".equals(vendor)
                ? resource("/db/migration/mysql/B200__current_schema.sql")
                : resource("/db/migration/" + vendor + "/B200__current_schema.sql");

        assertReceiptContract(baseline);
        assertReceiptContract(upgrade);
    }

    @Test
    void h2BaselineKeepsTheExistingSharedSchemaDelegation() throws Exception {
        String baseline = resource("/db/migration/h2/B200__current_schema.sql");

        assertTrue(baseline.contains(
                "RUNSCRIPT FROM 'classpath:db/migration/mysql/B200__current_schema.sql'"));
    }

    private static void assertReceiptContract(String sql) {
        String lower = sql.toLowerCase(Locale.ROOT);
        String declaration = lower.substring(
                lower.indexOf("create table if not exists hzb_model_verification"));
        declaration = declaration.substring(0, declaration.indexOf("\n)"));

        assertEquals(Set.of("revision_id", "status", "elapsed_ms", "checked_at"), columns(declaration));
        assertTrue(declaration.contains("revision_id varchar(64) primary key"));
        assertTrue(declaration.contains("foreign key (revision_id) references hzb_model_profile_revision(id)"));
        assertFalse(declaration.contains("credential"));
        assertFalse(declaration.contains("api_key"));
        assertFalse(declaration.contains("provider"));
    }

    private static Set<String> columns(String declaration) {
        return Set.of(declaration.lines()
                .map(String::strip)
                .filter(line -> line.matches("[a-z_]+ (varchar|bigint).*"))
                .map(line -> line.substring(0, line.indexOf(' ')))
                .toArray(String[]::new));
    }

    private static String resource(String path) throws Exception {
        try (InputStream input = ModelVerificationSchemaTest.class.getResourceAsStream(path)) {
            assertNotNull(input, path);
            return new String(input.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
}
