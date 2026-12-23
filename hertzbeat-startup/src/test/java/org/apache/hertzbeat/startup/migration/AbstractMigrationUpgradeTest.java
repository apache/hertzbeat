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

package org.apache.hertzbeat.startup.migration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import javax.sql.DataSource;
import org.apache.hertzbeat.common.entity.ai.SopSchedule;
import org.apache.hertzbeat.manager.config.H2LegacyHistoryIndexCallback;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationInfo;
import org.flywaydb.core.api.MigrationVersion;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.flywaydb.core.api.output.MigrateResult;
import org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.hibernate.SpringImplicitNamingStrategy;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.orm.jpa.LocalContainerEntityManagerFactoryBean;
import org.springframework.orm.jpa.persistenceunit.PersistenceManagedTypes;
import org.springframework.orm.jpa.vendor.HibernateJpaVendorAdapter;
import org.yaml.snakeyaml.Yaml;

/**
 * Upgrade regression for the 2.0.0 migration chain, run once per supported dialect.
 *
 * <p>The historical fixture is migrated to V190 before applying current upgrades.
 * The two starting states cover both Hibernate and Flyway creating the schedule table.
 */
abstract class AbstractMigrationUpgradeTest {

    protected static final String SOP_SCHEDULE_TABLE = "hzb_sop_schedule";

    protected static final String ALERT_DEFINE_TABLE = "hzb_alert_define";

    // The 1.9.1 release has a nine-column token table but no additional Flyway migration.
    private static final String LAST_RELEASED_MIGRATION = "190";

    private static final String CURRENT_VERSION = Integer.toString(MigrationInventoryTest.LATEST_VERSION);

    private static final List<String> CURRENT_UPGRADE_VERSIONS = List.of(CURRENT_VERSION);

    private static final List<String> WITHDRAWN_VERSIONS = List.of("181", "182", "183");

    private static final List<String> SCHEDULE_INDEX_CONVERSATION = List.of("conversation_id");

    private static final List<String> SCHEDULE_INDEX_ENABLED_NEXT = List.of("enabled", "next_run_time");

    private static final List<String> SCHEDULE_INDEX_CREATOR_CONVERSATION = List.of("creator", "conversation_id");

    private static final String SEEDED_EXPR = "usage>90";

    private static final Map<String, Object> SHIPPED_FLYWAY_SETTINGS = loadShippedFlywaySettings();

    /**
     * The data source of the freshly created database under test.
     *
     * @return data source
     */
    protected abstract DataSource dataSource();

    /**
     * Flyway vendor directory holding the dialect specific migrations.
     *
     * @return vendor directory name
     */
    protected abstract String vendor();

    /**
     * Reads the type the database itself reports for a column.
     *
     * @param table  table name
     * @param column column name
     * @return the declared type, normalised to lower case
     * @throws SQLException on query failure
     */
    protected abstract String declaredType(String table, String column) throws SQLException;

    /**
     * The types this dialect uses for a boolean column. More than one spelling is legitimate:
     * on MySQL Hibernate declares {@code bit(1)} while the migration's own {@code BOOLEAN}
     * lands as {@code tinyint(1)}, and both hold the same values.
     *
     * @return accepted types of {@code hzb_sop_schedule.enabled}
     */
    protected abstract Set<String> expectedBooleanTypes();

    /**
     * The type {@code hzb_alert_define.expr} must have once V190 has enlarged it.
     *
     * @return expected type of {@code hzb_alert_define.expr}
     */
    protected abstract String expectedEnlargedTextType();

    /**
     * Stored routines left behind in the schema under test.
     *
     * @return routine names, empty when the migrations cleaned up after themselves
     * @throws SQLException on query failure
     */
    protected abstract List<String> storedRoutines() throws SQLException;

    @Test
    @DisplayName("V200 adds missing 1.9.1 token metadata before indexing without granting a scope")
    void upgradesUnscopedTokenRows() throws SQLException {
        startFromLastReleasedState();
        createReleasedTokenTable();
        execute("INSERT INTO hzb_auth_token (id, token_hash, status) VALUES (1, 'fixture-one', 0), (2, 'fixture-two', 1)");

        assertEquals(1, flyway().migrate().migrationsExecuted);
        assertSecondStartupChangesNothing();
        assertEquals("2", queryString("""
                SELECT COUNT(*) FROM hzb_auth_token
                WHERE token_scope IS NULL AND workspace_id IS NULL AND revoked_time IS NULL AND revoked_by IS NULL
                AND ((id = 1 AND token_hash = 'fixture-one' AND status = 0) OR (id = 2 AND token_hash = 'fixture-two' AND status = 1))
                """));
        var indexes = indexColumns("hzb_auth_token");
        assertEquals(1, indexes.values().stream().filter(List.of("token_hash")::equals).count());
        assertEquals(List.of("creator"), indexes.get("idx_hzb_auth_token_creator"));
        assertEquals(List.of("status"), indexes.get("idx_hzb_auth_token_status"));
        assertEquals(List.of("token_scope"), indexes.get("idx_hzb_auth_token_scope"));
        assertEquals(List.of("workspace_id"), indexes.get("idx_hzb_auth_token_workspace"));
        assertEquals(List.of("token_scope", "workspace_id"), indexes.get("idx_hzb_auth_token_scope_workspace"));
        assertEquals(List.of("revoked_by"), indexes.get("idx_hzb_auth_token_revoked_by"));
    }

    @Test
    @DisplayName("V200 preserves existing grants and revocation metadata")
    void keepsPreviouslyScopedRows() throws SQLException {
        startFromLastReleasedState();
        createReleasedTokenTable();
        execute("ALTER TABLE hzb_auth_token ADD COLUMN token_scope VARCHAR(32)");
        execute("ALTER TABLE hzb_auth_token ADD COLUMN workspace_id VARCHAR(64)");
        execute("ALTER TABLE hzb_auth_token ADD COLUMN revoked_time TIMESTAMP NULL");
        execute("ALTER TABLE hzb_auth_token ADD COLUMN revoked_by VARCHAR(64)");
        execute("""
                INSERT INTO hzb_auth_token (id, token_hash, status, token_scope, workspace_id, revoked_by)
                VALUES (3, 'fixture-three', 1, 'readonly-query', 'sample', 'operator')
                """);
        assertEquals(1, flyway().migrate().migrationsExecuted);
        assertEquals("1", queryString("""
                SELECT COUNT(*) FROM hzb_auth_token WHERE id = 3 AND status = 1 AND token_scope = 'readonly-query'
                AND workspace_id = 'sample' AND revoked_by = 'operator'
                """));
        assertSecondStartupChangesNothing();
    }

    @Test
    @DisplayName("Current migrations upgrade a V190 database whose schedule table Hibernate owns")
    void upgradesDatabaseWhoseScheduleTableHibernateOwns() throws SQLException {
        startFromLastReleasedState();
        seedSchedules();
        seedAlertDefine();
        // V190 has already run on the released database, so its owner scoping cleanup
        // has already converged the seeded rows before V200 sees them.
        execute("UPDATE " + SOP_SCHEDULE_TABLE
                + " SET enabled = FALSE WHERE creator IS NULL OR TRIM(creator) = ''");

        Flyway flyway = flyway();
        assertPendingVersions(flyway, CURRENT_UPGRADE_VERSIONS);

        MigrateResult result = flyway.migrate();
        assertEquals(CURRENT_UPGRADE_VERSIONS.size(), result.migrationsExecuted,
                "all current migrations must run after the released baseline");
        assertEquals(CURRENT_VERSION, result.targetSchemaVersion);

        assertScheduleRowsScopedToOwner();
        assertBooleanColumn();
        assertEquals(expectedEnlargedTextType(), declaredType(ALERT_DEFINE_TABLE, "expr"));
        assertSeededExprSurvived();
        assertOversizedExprRoundTrips();
        assertScheduleIndexes(List.of(
                SCHEDULE_INDEX_CONVERSATION,
                SCHEDULE_INDEX_ENABLED_NEXT,
                SCHEDULE_INDEX_CREATOR_CONVERSATION));
        assertNoStoredRoutinesLeftBehind();
        assertHistoryChain();

        assertSecondStartupChangesNothing();
        assertScheduleRowsScopedToOwner();
    }

    @Test
    @DisplayName("Current migrations upgrade a V190 database whose schedule table the migration creates")
    void upgradesDatabaseWhoseScheduleTableTheMigrationCreates() throws SQLException {
        loadHistoricalSchema();
        MigrateResult released = flyway(LAST_RELEASED_MIGRATION).migrate();
        assertEquals(LAST_RELEASED_MIGRATION, released.targetSchemaVersion,
                "the released baseline must stop at V" + LAST_RELEASED_MIGRATION);

        Flyway flyway = flyway();
        MigrateResult result = flyway.migrate();
        assertEquals(CURRENT_UPGRADE_VERSIONS.size(), result.migrationsExecuted,
                "all current migrations must run after the released baseline");

        assertBooleanColumn();
        assertEquals(expectedEnlargedTextType(), declaredType(ALERT_DEFINE_TABLE, "expr"));
        assertScheduleIndexes(List.of(SCHEDULE_INDEX_CONVERSATION, SCHEDULE_INDEX_ENABLED_NEXT));
        assertNoStoredRoutinesLeftBehind();
        assertHistoryChain();

        // The migration ran against an empty table, so replay its own update statement to prove
        // the column it created accepts the FALSE literal the script uses.
        seedSchedules();
        execute("UPDATE " + SOP_SCHEDULE_TABLE + " SET enabled = FALSE WHERE creator IS NULL OR TRIM(creator) = ''");
        assertScheduleRowsScopedToOwner();

        assertSecondStartupChangesNothing();
    }

    @Test
    @DisplayName("Unscoped 1.9.1 monitors and alert definitions belong only to the default workspace")
    void assignsReleasedRowsToDefaultWorkspace() throws SQLException {
        startFromLastReleasedState();
        createReleasedTokenTable();
        seedAlertDefine();
        execute("INSERT INTO hzb_monitor (id, name, intervals, status, type) VALUES (101, 'old', 60, 0, 0)");

        assertEquals(1, flyway().migrate().migrationsExecuted);
        assertSecondStartupChangesNothing();

        assertEquals("default", queryString("SELECT workspace_id FROM hzb_monitor WHERE id = 101"));
        assertEquals("default", queryString("SELECT workspace_id FROM hzb_alert_define WHERE name = 'seeded'"));
        assertSeededExprSurvived();
    }

    @Test
    @DisplayName("V200 keeps a known owner, quarantines ambiguous monitors and assigns unscoped dashboards")
    void assignsPreexistingRowsWithoutSharingAcrossWorkspaces() throws SQLException, IOException {
        startFromLastReleasedState();
        // These tables first ship in 2.0. Exercise the existing-table branch separately from the 1.9.1 fixture.
        String sql = new ClassPathResource("db/migration/" + vendor() + "/V200__create_entity_foundation.sql")
                .getContentAsString(StandardCharsets.UTF_8);
        for (String table : List.of("hzb_entity", "hzb_entity_monitor_bind", "hzb_signal_dashboard")) {
            int start = sql.indexOf("CREATE TABLE IF NOT EXISTS " + table + " (");
            assertTrue(start >= 0, table);
            execute(sql.substring(start, sql.indexOf(';', start)));
        }
        execute("""
                INSERT INTO hzb_entity (id, entity_type, name, status, source, workspace_id)
                VALUES (1, 'service', 'left', 'active', 'test', 'left'), (2, 'service', 'right', 'active', 'test', 'right')
                """);
        execute("""
                INSERT INTO hzb_monitor (id, name, intervals, status, type)
                VALUES (101, 'known', 60, 0, 0), (102, 'conflicting', 60, 0, 0), (103, 'orphan', 60, 0, 0)
                """);
        execute("""
                INSERT INTO hzb_entity_monitor_bind (monitor_id, entity_id, bind_type, bind_source, status)
                VALUES (101, 1, 'manual', 'test', 'ACTIVE'), (101, 2, 'manual', 'test', 'inactive'),
                       (102, 1, 'manual', 'test', 'active'), (102, 2, 'manual', 'test', 'active'),
                       (103, 3, 'manual', 'test', 'active')
                """);
        execute("""
                INSERT INTO hzb_signal_dashboard (id, creator, dashboard_key, title, layout, widgets)
                VALUES (77, 'operator', 'existing', 'Existing', '{}', '[]')
                """);

        assertEquals(1, flyway().migrate().migrationsExecuted);
        assertSecondStartupChangesNothing();

        assertEquals("left", queryString("SELECT workspace_id FROM hzb_monitor WHERE id = 101"));
        assertEquals("2", queryString("SELECT COUNT(*) FROM hzb_monitor WHERE id IN (102, 103) AND workspace_id IS NULL"));
        assertEquals("default", queryString("SELECT workspace_id FROM hzb_signal_dashboard WHERE id = 77"));
    }

    @Test
    @DisplayName("V200 excludes retired notebooks and preserves workspace incidents on restart")
    void preservesWorkspaceIncidents() throws SQLException {
        var upgrade = flyway(CURRENT_VERSION);
        upgrade.migrate();
        execute("""
                INSERT INTO hzb_workspace_incident (workspace_id, incident_key, title, severity, creator, created_at, signal_json)
                VALUES ('one', 'case', 'Queue pressure', 'SEV2', 'alice', 3000, '{"kind":"signal"}')
                """);

        assertEquals(0, upgrade.migrate().migrationsExecuted);
        assertFalse(hasTable("hzb_workspace_notebook"));
        assertEquals("{\"kind\":\"signal\"}", queryString("""
                SELECT signal_json FROM hzb_workspace_incident
                WHERE workspace_id = 'one' AND incident_key = 'case' AND title = 'Queue pressure'
                    AND severity = 'SEV2' AND creator = 'alice' AND created_at = 3000
                """));
        assertEquals(0, upgrade.migrate().migrationsExecuted);
    }

    // Hibernate created this table in 1.9.1 outside the released SQL migrations.
    private void createReleasedTokenTable() throws SQLException {
        execute("""
                CREATE TABLE hzb_auth_token (
                    id BIGINT PRIMARY KEY, name VARCHAR(255), token_hash VARCHAR(128) NOT NULL UNIQUE,
                    token_mask VARCHAR(64), status SMALLINT NOT NULL, creator VARCHAR(255),
                    gmt_create TIMESTAMP NULL, expire_time TIMESTAMP NULL, last_used_time TIMESTAMP NULL
                )
                """);
    }

    /**
     * Creates the Hibernate-owned schedule table before applying the released migrations.
     */
    private void startFromLastReleasedState() throws SQLException {
        loadHistoricalSchema();
        createScheduleWithHibernate();
        MigrateResult result = flyway(LAST_RELEASED_MIGRATION).migrate();
        assertEquals(LAST_RELEASED_MIGRATION, result.targetSchemaVersion,
                "the released baseline must stop at V" + LAST_RELEASED_MIGRATION);
    }

    protected void loadHistoricalSchema() throws SQLException {
        String fixtureVendor = "h2".equals(vendor()) ? "mysql" : vendor();
        new ResourceDatabasePopulator(new ClassPathResource("db/historical/" + fixtureVendor + "/V159__schema.sql"))
                .execute(dataSource());
    }

    private void createScheduleWithHibernate() {
        LocalContainerEntityManagerFactoryBean factory = new LocalContainerEntityManagerFactoryBean();
        factory.setDataSource(dataSource());
        factory.setManagedTypes(PersistenceManagedTypes.of(SopSchedule.class.getName()));
        factory.setJpaVendorAdapter(new HibernateJpaVendorAdapter());
        Properties properties = new Properties();
        properties.setProperty("hibernate.hbm2ddl.auto", "update");
        // The naming strategies Spring Boot applies by default, so the generated column names
        // are the ones the running application has.
        properties.setProperty("hibernate.implicit_naming_strategy", SpringImplicitNamingStrategy.class.getName());
        properties.setProperty("hibernate.physical_naming_strategy",
                CamelCaseToUnderscoresNamingStrategy.class.getName());
        factory.setJpaProperties(properties);
        factory.afterPropertiesSet();
        factory.destroy();
        try (var connection = dataSource().getConnection();
                var tables = connection.getMetaData().getTables(connection.getCatalog(), connection.getSchema(), null, new String[]{"TABLE"})) {
            while (tables.next()) {
                String table = tables.getString("TABLE_NAME");
                assertFalse("hzb_service_map_binding".equalsIgnoreCase(table)
                                || "hzb_service_dependency_decision".equalsIgnoreCase(table),
                        "released-schema fixture must not pre-create 2.0 service tables");
            }
        } catch (SQLException error) {
            throw new IllegalStateException("Cannot inspect released-schema fixture", error);
        }
    }

    private Flyway flyway() {
        return flyway(null);
    }

    /**
     * Configures Flyway from the shipped {@code application.yml} rather than from a copy of it,
     * so the regression cannot drift away from what the application actually runs. The
     * {@code {vendor}} placeholder is resolved the way Spring Boot resolves it at startup.
     *
     * @param target version to stop at, {@code null} to migrate to the latest
     * @return configured Flyway instance
     */
    private Flyway flyway(String target) {
        List<String> locations = shippedSetting("locations", List.class).stream()
                .map(location -> String.valueOf(location).replace("{vendor}", vendor()))
                .toList();
        FluentConfiguration configuration = Flyway.configure()
                .dataSource(dataSource())
                .locations(locations.toArray(new String[0]))
                .baselineOnMigrate(shippedSetting("baseline-on-migrate", Boolean.class))
                .baselineVersion(String.valueOf(shippedSetting("baseline-version", Object.class)))
                .cleanDisabled(shippedSetting("clean-disabled", Boolean.class));
        configuration.callbacks(new H2LegacyHistoryIndexCallback());
        if (target != null) {
            configuration.target(MigrationVersion.fromVersion(target));
        }
        return configuration.load();
    }

    private static <T> T shippedSetting(String key, Class<T> type) {
        Object value = SHIPPED_FLYWAY_SETTINGS.get(key);
        assertNotNull(value, () -> "spring.flyway." + key + " is not declared in application.yml");
        return type.cast(value);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> loadShippedFlywaySettings() {
        try (InputStream stream = AbstractMigrationUpgradeTest.class.getClassLoader()
                .getResourceAsStream("application.yml")) {
            assertNotNull(stream, "application.yml must be on the test classpath");
            for (Object document : new Yaml().loadAll(stream)) {
                if (!(document instanceof Map<?, ?> root)) {
                    continue;
                }
                Object spring = root.get("spring");
                if (spring instanceof Map<?, ?> springSection
                        && springSection.get("flyway") instanceof Map<?, ?> flyway) {
                    return (Map<String, Object>) flyway;
                }
            }
        } catch (IOException e) {
            throw new UncheckedIOException("cannot read the shipped application.yml", e);
        }
        throw new IllegalStateException("application.yml declares no spring.flyway section");
    }

    private void assertPendingVersions(Flyway flyway, List<String> expected) {
        List<String> pending = new ArrayList<>();
        for (MigrationInfo info : flyway.info().pending()) {
            pending.add(info.getVersion().getVersion());
        }
        assertEquals(expected, pending);
    }

    private void assertSecondStartupChangesNothing() {
        Flyway restart = flyway();
        assertEquals(0, restart.info().pending().length, "a restart must have nothing left to apply");
        MigrateResult result = restart.migrate();
        assertEquals(0, result.migrationsExecuted, "a restart must not re-run any migration");
        assertTrue(restart.validateWithResult().validationSuccessful,
                "a restart must validate cleanly against the recorded history");
    }

    private void assertHistoryChain() {
        List<String> applied = new ArrayList<>();
        for (MigrationInfo info : flyway().info().applied()) {
            assertFalse(info.getState().isFailed(),
                    () -> "migration " + info.getVersion() + " is recorded as failed");
            if (info.getVersion() != null) {
                applied.add(info.getVersion().getVersion());
            }
        }
        assertEquals(1, applied.stream().filter(CURRENT_VERSION::equals).count(),
                () -> "V" + CURRENT_VERSION + " must be recorded exactly once, history is " + applied);
        for (String withdrawn : WITHDRAWN_VERSIONS) {
            assertTrue(applied.stream().noneMatch(withdrawn::equals),
                    () -> "withdrawn version V" + withdrawn + " must not appear in the history, history is " + applied);
        }
        List<String> expected = new ArrayList<>(List.of(LAST_RELEASED_MIGRATION));
        expected.addAll(CURRENT_UPGRADE_VERSIONS);
        assertEquals(expected, applied.subList(applied.size() - expected.size(), applied.size()),
                () -> "expected the current upgrade chain after V190, found " + applied);
    }

    private void seedSchedules() throws SQLException {
        try (Connection connection = dataSource().getConnection();
             PreparedStatement statement = connection.prepareStatement("INSERT INTO " + SOP_SCHEDULE_TABLE
                     + " (conversation_id, sop_name, cron_expression, enabled, creator) VALUES (?, ?, ?, ?, ?)")) {
            addSchedule(statement, 1L, "owned", "alice");
            addSchedule(statement, 2L, "null-owner", null);
            addSchedule(statement, 3L, "blank-owner", "   ");
            statement.executeBatch();
        }
    }

    private void addSchedule(PreparedStatement statement, long conversationId, String name, String creator)
            throws SQLException {
        statement.setLong(1, conversationId);
        statement.setString(2, name);
        statement.setString(3, "0 0 * * * ?");
        statement.setBoolean(4, true);
        statement.setString(5, creator);
        statement.addBatch();
    }

    private void assertScheduleRowsScopedToOwner() throws SQLException {
        Map<String, Boolean> enabledByName = new LinkedHashMap<>();
        try (Connection connection = dataSource().getConnection();
             Statement statement = connection.createStatement();
             ResultSet rs = statement.executeQuery("SELECT sop_name, enabled FROM " + SOP_SCHEDULE_TABLE)) {
            while (rs.next()) {
                enabledByName.put(rs.getString("sop_name"), rs.getBoolean("enabled"));
            }
        }
        assertEquals(Boolean.TRUE, enabledByName.get("owned"), "a schedule with an owner must stay enabled");
        assertEquals(Boolean.FALSE, enabledByName.get("null-owner"), "a schedule without an owner must be disabled");
        assertEquals(Boolean.FALSE, enabledByName.get("blank-owner"), "a blank owner must count as no owner");
    }

    private void seedAlertDefine() throws SQLException {
        try (Connection connection = dataSource().getConnection();
             PreparedStatement statement = connection.prepareStatement("INSERT INTO " + ALERT_DEFINE_TABLE
                     + " (name, expr, enable) VALUES (?, ?, ?)")) {
            statement.setString(1, "seeded");
            statement.setString(2, SEEDED_EXPR);
            statement.setBoolean(3, true);
            statement.executeUpdate();
        }
    }

    private void assertSeededExprSurvived() throws SQLException {
        try (Connection connection = dataSource().getConnection();
             PreparedStatement statement = connection.prepareStatement(
                     "SELECT expr FROM " + ALERT_DEFINE_TABLE + " WHERE name = ?")) {
            statement.setString(1, "seeded");
            try (ResultSet rs = statement.executeQuery()) {
                assertTrue(rs.next(), "the alert define seeded before the upgrade must still be there");
                assertEquals(SEEDED_EXPR, rs.getString("expr"), "widening expr must not rewrite existing rows");
            }
        }
    }

    private void assertOversizedExprRoundTrips() throws SQLException {
        String expr = "a".repeat(100_000);
        try (Connection connection = dataSource().getConnection();
             PreparedStatement insert = connection.prepareStatement("INSERT INTO " + ALERT_DEFINE_TABLE
                     + " (name, expr, enable) VALUES (?, ?, ?)")) {
            insert.setString(1, "oversized");
            insert.setString(2, expr);
            insert.setBoolean(3, true);
            insert.executeUpdate();
        }
        try (Connection connection = dataSource().getConnection();
             PreparedStatement select = connection.prepareStatement(
                     "SELECT expr FROM " + ALERT_DEFINE_TABLE + " WHERE name = ?")) {
            select.setString(1, "oversized");
            try (ResultSet rs = select.executeQuery()) {
                assertTrue(rs.next(), "the oversized alert define must have been stored");
                assertEquals(expr.length(), rs.getString("expr").length(),
                        "expr must hold an expression far beyond the pre-1.9.0 limit");
            }
        }
    }

    private void assertBooleanColumn() throws SQLException {
        String actual = declaredType(SOP_SCHEDULE_TABLE, "enabled");
        assertTrue(expectedBooleanTypes().contains(actual),
                () -> "enabled must be a boolean column, but is declared " + actual
                        + "; expected one of " + expectedBooleanTypes());
    }

    private void assertNoStoredRoutinesLeftBehind() throws SQLException {
        List<String> routines = storedRoutines();
        assertTrue(routines.isEmpty(), () -> "migrations left stored routines behind: " + routines);
    }

    private void assertScheduleIndexes(List<List<String>> expected) throws SQLException {
        Map<String, List<String>> indexes = indexColumns(SOP_SCHEDULE_TABLE);
        List<List<String>> actual = indexes.values().stream()
                .filter(columns -> !columns.equals(List.of("id")))
                .toList();
        for (List<String> signature : expected) {
            assertEquals(1, actual.stream().filter(signature::equals).count(),
                    () -> "index on " + signature + " must exist exactly once, found " + indexes);
        }
        assertEquals(expected.size(), actual.size(), () -> "unexpected indexes on " + SOP_SCHEDULE_TABLE + ": " + indexes);
    }

    private Map<String, List<String>> indexColumns(String table) throws SQLException {
        Map<String, List<String>> indexes = new LinkedHashMap<>();
        try (Connection connection = dataSource().getConnection()) {
            String[] identity = resolveTable(connection, table);
            assertNotNull(identity, () -> "table " + table + " does not exist");
            try (ResultSet rs = connection.getMetaData()
                    .getIndexInfo(identity[0], identity[1], identity[2], false, false)) {
                while (rs.next()) {
                    String name = rs.getString("INDEX_NAME");
                    String column = rs.getString("COLUMN_NAME");
                    if (name == null || column == null) {
                        continue;
                    }
                    indexes.computeIfAbsent(name.toLowerCase(Locale.ROOT), key -> new ArrayList<>())
                            .add(column.toLowerCase(Locale.ROOT));
                }
            }
        }
        return indexes;
    }

    private boolean hasTable(String table) throws SQLException {
        try (Connection connection = dataSource().getConnection()) {
            return resolveTable(connection, table) != null;
        }
    }

    /**
     * Resolves the catalog, schema and stored spelling of a table. The lookup is pinned to the
     * catalog and schema of the connection: MySQL Connector/J defaults {@code nullCatalogMeansCurrent}
     * to false, so an unqualified lookup would happily match a table of the same name in another
     * database on the same server.
     *
     * @param connection connection to the database under test
     * @param table      table name, in any case
     * @return catalog, schema and table name, or {@code null} when the table does not exist
     * @throws SQLException on metadata failure
     */
    private String[] resolveTable(Connection connection, String table) throws SQLException {
        String catalog = connection.getCatalog();
        String schema = connection.getSchema();
        try (ResultSet rs = connection.getMetaData().getTables(catalog, schema, "%", new String[]{"TABLE"})) {
            while (rs.next()) {
                if (table.equalsIgnoreCase(rs.getString("TABLE_NAME"))) {
                    return new String[]{rs.getString("TABLE_CAT"), rs.getString("TABLE_SCHEM"),
                            rs.getString("TABLE_NAME")};
                }
            }
        }
        return null;
    }

    /**
     * Runs a statement against the database under test.
     *
     * @param sql statement to run
     * @throws SQLException on execution failure
     */
    protected void execute(String sql) throws SQLException {
        try (Connection connection = dataSource().getConnection();
             Statement statement = connection.createStatement()) {
            statement.execute(sql);
        }
    }

    /**
     * Runs a single value query against the database under test.
     *
     * @param sql        query returning one column
     * @param parameters query parameters
     * @return the first column of the first row, lower cased, or {@code null} when there is no row
     * @throws SQLException on execution failure
     */
    protected String queryString(String sql, Object... parameters) throws SQLException {
        try (Connection connection = dataSource().getConnection();
             PreparedStatement statement = connection.prepareStatement(sql)) {
            for (int index = 0; index < parameters.length; index++) {
                statement.setObject(index + 1, parameters[index]);
            }
            try (ResultSet rs = statement.executeQuery()) {
                if (!rs.next()) {
                    return null;
                }
                String value = rs.getString(1);
                return value == null ? null : value.toLowerCase(Locale.ROOT);
            }
        }
    }

    /**
     * Runs a query collecting a single string column.
     *
     * @param sql query returning one column
     * @return every value of the first column
     * @throws SQLException on execution failure
     */
    protected List<String> queryStrings(String sql) throws SQLException {
        List<String> values = new ArrayList<>();
        try (Connection connection = dataSource().getConnection();
             Statement statement = connection.createStatement();
             ResultSet rs = statement.executeQuery(sql)) {
            while (rs.next()) {
                values.add(rs.getString(1));
            }
        }
        return values;
    }

    /**
     * Waits until the container database accepts JDBC connections. MySQL briefly listens while
     * its entrypoint is still bootstrapping, so a single successful connect is not enough.
     *
     * @param url      jdbc url
     * @param username user name
     * @param password password
     */
    protected static void awaitDatabaseReady(String url, String username, String password) {
        long deadline = System.currentTimeMillis() + Duration.ofMinutes(5).toMillis();
        int consecutiveSuccesses = 0;
        SQLException last = null;
        while (System.currentTimeMillis() < deadline) {
            try (Connection connection = DriverManager.getConnection(url, username, password);
                 Statement statement = connection.createStatement()) {
                statement.execute("SELECT 1");
                if (++consecutiveSuccesses == 3) {
                    return;
                }
            } catch (SQLException e) {
                last = e;
                consecutiveSuccesses = 0;
            }
            try {
                Thread.sleep(1000L);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("interrupted while waiting for the database", e);
            }
        }
        throw new IllegalStateException("timed out waiting for " + url, last);
    }
}
