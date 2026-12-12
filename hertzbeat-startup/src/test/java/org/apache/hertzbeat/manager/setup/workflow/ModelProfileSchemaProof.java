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

package org.apache.hertzbeat.manager.setup.workflow;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Real-database contract for the standalone versioned model-profile schema. */
public final class ModelProfileSchemaProof {

    private static final String PROFILE = "hzb_model_profile";
    private static final String CREDENTIAL = "hzb_model_credential_revision";
    private static final String REVISION = "hzb_model_profile_revision";
    private static final String VERIFICATION = "hzb_model_verification";
    private static final int LARGE_CIPHERTEXT_LENGTH = 64 * 1024;

    private ModelProfileSchemaProof() {
    }

    /**
     * Verifies the base tables, immutable revision references and uniqueness on a fresh or upgraded schema.
     *
     * @param connection disposable database connection
     * @throws SQLException on metadata or fixture failure
     */
    public static void assertInstalled(Connection connection) throws SQLException {
        assertColumns(connection);
        assertConstraints(connection);
        assertReferences(connection);
    }

    private static void assertColumns(Connection connection) throws SQLException {
        assertThat(columns(connection, PROFILE))
                .containsExactly("current_version", "id", "name", "row_version");
        assertThat(columns(connection, CREDENTIAL))
                .containsExactly("encrypted_value", "id", "revoked_at");
        assertThat(columns(connection, REVISION))
                .containsExactly("base_url", "capability", "created_at", "credential_ref", "id", "model",
                        "model_family", "name", "profile_id", "protocol", "provider_code", "provider_type",
                        "provider_uid", "revision_number");
        assertThat(columns(connection, VERIFICATION))
                .containsExactly("checked_at", "elapsed_ms", "revision_id", "status");
    }

    private static void assertConstraints(Connection connection) throws SQLException {
        assertThat(indexes(connection, REVISION).values())
                .contains(List.of("profile_id", "revision_number"));
        assertThat(foreignKeys(connection, REVISION))
                .containsEntry("fk_model_profile_revision", List.of(PROFILE, "profile_id", "id"))
                .containsEntry("fk_model_credential_revision", List.of(CREDENTIAL, "credential_ref", "id"));
        assertThat(indexes(connection, VERIFICATION).values())
                .contains(List.of("revision_id"));
        assertThat(foreignKeys(connection, VERIFICATION))
                .containsEntry("fk_model_verification_revision", List.of(REVISION, "revision_id", "id"));
    }

    private static void assertReferences(Connection connection) throws SQLException {
        execute(connection, "INSERT INTO " + PROFILE
                + " (id, name, current_version, row_version) VALUES ('profile-a', 'Profile v1', 1, 0)");
        String ciphertext = "ciphertext-".repeat(LARGE_CIPHERTEXT_LENGTH / 11) + "end";
        insertCredential(connection, "credential-a", ciphertext);
        execute(connection, revisionInsert("revision-a", "profile-a", 1, "Vision v1", "credential-a"));

        assertThatThrownBy(() -> execute(connection,
                revisionInsert("revision-orphan-profile", "missing-profile", 1, "Missing profile", "credential-a")))
                .isInstanceOf(SQLException.class);
        assertThatThrownBy(() -> execute(connection,
                revisionInsert("revision-orphan-credential", "profile-a", 2,
                        "Missing credential", "missing-credential")))
                .isInstanceOf(SQLException.class);
        assertThatThrownBy(() -> execute(connection,
                revisionInsert("revision-duplicate", "profile-a", 1, "Duplicate revision", "credential-a")))
                .isInstanceOf(SQLException.class);
        assertThatThrownBy(() -> execute(connection, "DELETE FROM " + PROFILE + " WHERE id = 'profile-a'"))
                .isInstanceOf(SQLException.class);
        assertThatThrownBy(() -> execute(connection, "DELETE FROM " + CREDENTIAL + " WHERE id = 'credential-a'"))
                .isInstanceOf(SQLException.class);

        execute(connection, "UPDATE " + PROFILE
                + " SET name = 'Profile v2', current_version = 2 WHERE id = 'profile-a'");
        try (Statement statement = connection.createStatement();
                ResultSet revision = statement.executeQuery("SELECT profile_id, revision_number, name, credential_ref "
                        + "FROM " + REVISION + " WHERE id = 'revision-a'")) {
            assertThat(revision.next()).isTrue();
            assertThat(revision.getString("profile_id")).isEqualTo("profile-a");
            assertThat(revision.getInt("revision_number")).isEqualTo(1);
            assertThat(revision.getString("name")).isEqualTo("Vision v1");
            assertThat(revision.getString("credential_ref")).isEqualTo("credential-a");
            assertThat(revision.next()).isFalse();
        }
        try (Statement statement = connection.createStatement();
                ResultSet credential = statement.executeQuery(
                        "SELECT encrypted_value FROM " + CREDENTIAL + " WHERE id = 'credential-a'")) {
            assertThat(credential.next()).isTrue();
            assertThat(credential.getString("encrypted_value")).isEqualTo(ciphertext);
            assertThat(credential.next()).isFalse();
        }

        execute(connection, "INSERT INTO " + VERIFICATION
                + " (revision_id, status, elapsed_ms, checked_at) "
                + "VALUES ('revision-a', 'TEXT_CONNECTION_ONLY', 12, 34)");
        try (Statement statement = connection.createStatement();
                ResultSet verification = statement.executeQuery("SELECT status, elapsed_ms, checked_at "
                        + "FROM " + VERIFICATION + " WHERE revision_id = 'revision-a'")) {
            assertThat(verification.next()).isTrue();
            assertThat(verification.getString("status")).isEqualTo("TEXT_CONNECTION_ONLY");
            assertThat(verification.getLong("elapsed_ms")).isEqualTo(12);
            assertThat(verification.getLong("checked_at")).isEqualTo(34);
            assertThat(verification.next()).isFalse();
        }
        assertThatThrownBy(() -> execute(connection, "DELETE FROM " + REVISION + " WHERE id = 'revision-a'"))
                .isInstanceOf(SQLException.class);

        execute(connection, "DELETE FROM " + VERIFICATION + " WHERE revision_id = 'revision-a'");
        execute(connection, "DELETE FROM " + REVISION + " WHERE id = 'revision-a'");
        execute(connection, "DELETE FROM " + PROFILE + " WHERE id = 'profile-a'");
        execute(connection, "DELETE FROM " + CREDENTIAL + " WHERE id = 'credential-a'");
    }

    private static String revisionInsert(
            String id, String profileId, int revisionNumber, String name, String credentialRef) {
        return "INSERT INTO " + REVISION + " (id, profile_id, revision_number, name, provider_uid, "
                + "provider_type, base_url, model, capability, credential_ref, created_at) VALUES ('"
                + id + "', '" + profileId + "', " + revisionNumber + ", '" + name + "', 'provider', "
                + "'openai-compatible', 'https://example.invalid/v1', 'synthetic-model', 'VISION', '"
                + credentialRef + "', 1)";
    }

    private static void insertCredential(Connection connection, String id, String ciphertext) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement(
                "INSERT INTO " + CREDENTIAL + " (id, encrypted_value, revoked_at) VALUES (?, ?, NULL)")) {
            statement.setString(1, id);
            statement.setString(2, ciphertext);
            assertThat(statement.executeUpdate()).isEqualTo(1);
        }
    }

    private static List<String> columns(Connection connection, String table) throws SQLException {
        DatabaseMetaData metadata = connection.getMetaData();
        String[] identity = resolveTable(connection, table);
        assertThat(identity).as("table " + table).isNotNull();
        List<String> columns = new ArrayList<>();
        try (ResultSet result = metadata.getColumns(identity[0], identity[1], identity[2], null)) {
            while (result.next()) {
                columns.add(result.getString("COLUMN_NAME").toLowerCase(Locale.ROOT));
            }
        }
        columns.sort(String::compareTo);
        return List.copyOf(columns);
    }

    private static Map<String, List<String>> indexes(Connection connection, String table) throws SQLException {
        DatabaseMetaData metadata = connection.getMetaData();
        String[] identity = resolveTable(connection, table);
        assertThat(identity).as("table " + table).isNotNull();
        Map<String, List<String>> indexes = new LinkedHashMap<>();
        try (ResultSet result = metadata.getIndexInfo(identity[0], identity[1], identity[2], false, false)) {
            while (result.next()) {
                String name = result.getString("INDEX_NAME");
                String column = result.getString("COLUMN_NAME");
                if (name == null || column == null || result.getBoolean("NON_UNIQUE")) {
                    continue;
                }
                indexes.computeIfAbsent(name.toLowerCase(Locale.ROOT), ignored -> new ArrayList<>())
                        .add(column.toLowerCase(Locale.ROOT));
            }
        }
        return indexes;
    }

    private static Map<String, List<String>> foreignKeys(Connection connection, String table) throws SQLException {
        DatabaseMetaData metadata = connection.getMetaData();
        String[] identity = resolveTable(connection, table);
        assertThat(identity).as("table " + table).isNotNull();
        Map<String, List<String>> foreignKeys = new LinkedHashMap<>();
        try (ResultSet result = metadata.getImportedKeys(identity[0], identity[1], identity[2])) {
            while (result.next()) {
                String name = result.getString("FK_NAME").toLowerCase(Locale.ROOT);
                foreignKeys.put(name, List.of(
                        result.getString("PKTABLE_NAME").toLowerCase(Locale.ROOT),
                        result.getString("FKCOLUMN_NAME").toLowerCase(Locale.ROOT),
                        result.getString("PKCOLUMN_NAME").toLowerCase(Locale.ROOT)));
            }
        }
        return foreignKeys;
    }

    private static String[] resolveTable(Connection connection, String table) throws SQLException {
        DatabaseMetaData metadata = connection.getMetaData();
        try (ResultSet result = metadata.getTables(
                connection.getCatalog(), connection.getSchema(), "%", new String[]{"TABLE"})) {
            while (result.next()) {
                if (table.equalsIgnoreCase(result.getString("TABLE_NAME"))) {
                    return new String[]{
                            result.getString("TABLE_CAT"), result.getString("TABLE_SCHEM"),
                            result.getString("TABLE_NAME")};
                }
            }
        }
        return null;
    }

    private static void execute(Connection connection, String sql) throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute(sql);
        }
    }
}
