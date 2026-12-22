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

package org.apache.hertzbeat.collector.mysql.r2dbc;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;
import org.junit.jupiter.api.TestInstance;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.utility.DockerImageName;

@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class MysqlR2dbcQueryExecutorIntegrationTest {

    private static final String TEST_DATABASE = "hzb";
    private static final String TEST_USERNAME = "test";
    private static final String TEST_PASSWORD = "test123";

    private static final DatabaseTarget MYSQL_57 =
            new DatabaseTarget("mysql-5.7", DockerImageName.parse("mysql:5.7.44"), false, false);
    private static final DatabaseTarget MYSQL_80_DEFAULT_AUTH =
            new DatabaseTarget("mysql-8.0-default-auth", DockerImageName.parse("mysql:8.0.36"), false, false);
    private static final DatabaseTarget MYSQL_80_NATIVE_AUTH =
            new DatabaseTarget("mysql-8.0-native-auth", DockerImageName.parse("mysql:8.0.36"), false, true);
    private static final DatabaseTarget MARIADB_114 =
            new DatabaseTarget("mariadb-11.4", DockerImageName.parse("mariadb:11.4"), true, false);
    private static final List<DatabaseTarget> TARGETS =
            List.of(MYSQL_57, MYSQL_80_DEFAULT_AUTH, MYSQL_80_NATIVE_AUTH, MARIADB_114);

    private final MysqlQueryExecutor executor = new MysqlR2dbcQueryExecutor(
            new MysqlR2dbcConnectionFactoryProvider(), new ResultSetMapper(), new SqlGuard());

    private final Map<DatabaseTarget, GenericContainer<?>> containers = new LinkedHashMap<>();
    private final Map<DatabaseTarget, CompletableFuture<GenericContainer<?>>> readyContainers = new LinkedHashMap<>();
    private ExecutorService starter;

    @BeforeAll
    void startContainers() {
        if (!DockerClientFactory.instance().isDockerAvailable()) {
            return;
        }
        starter = Executors.newFixedThreadPool(TARGETS.size());
        for (DatabaseTarget target : TARGETS) {
            GenericContainer<?> container = createContainer(target);
            containers.put(target, container);
            readyContainers.put(target, CompletableFuture.supplyAsync(() -> startReady(container), starter));
        }
    }

    @AfterAll
    void stopContainers() {
        CompletableFuture.allOf(readyContainers.values().toArray(CompletableFuture[]::new))
                .handle((ignored, failure) -> null)
                .join();
        containers.values().forEach(GenericContainer::stop);
        if (starter != null) {
            starter.shutdown();
        }
    }

    @TestFactory
    Stream<DynamicTest> shouldRunReadOnlyQueriesAcrossCompatibilityMatrix() {
        return TARGETS.stream()
                .map(target -> DynamicTest.dynamicTest(target.name(), () -> verifyReadOnlyQueries(target)));
    }

    @Test
    void shouldRejectIllegalSqlBeforeConnecting() {
        assertThrows(IllegalArgumentException.class, () -> executor.execute("DELETE FROM sample_metrics", QueryOptions.builder()
                .host("127.0.0.1")
                .port(3306)
                .username("test")
                .password("test123")
                .database("hzb")
                .build()));
    }

    @Test
    void shouldReturnTimeoutErrorOnSlowQuery() {
        GenericContainer<?> container = startedContainer(MYSQL_80_NATIVE_AUTH);
        QueryResult result = executor.execute("SELECT SLEEP(3)", buildOptions(container, TEST_DATABASE, Duration.ofSeconds(1)));
        assertTrue(result.hasError());
    }

    @Test
    void shouldSupportMysql8DefaultCachingSha2Users() {
        GenericContainer<?> container = startedContainer(MYSQL_80_DEFAULT_AUTH);
        QueryResult result = executor.execute("SELECT 1 AS value", buildOptions(container, TEST_DATABASE, Duration.ofSeconds(5)));
        assertFalse(result.hasError(), () -> "mysql-8.0-default-auth failed: " + result.getError());
        assertEquals(List.of("value"), result.getColumns());
        assertEquals(List.of(List.of("1")), result.getRows());
    }

    @Test
    void shouldEnforceSqlGuardAcrossAnsiQuotesAndNoBackslashEscapesSessions() throws Exception {
        GenericContainer<?> container = startedContainer(MYSQL_80_DEFAULT_AUTH);
        QueryOptions options = buildOptions(container, TEST_DATABASE, Duration.ofSeconds(5));
        QueryResult originalModeResult = executor.execute("SELECT CAST(@@GLOBAL.sql_mode AS CHAR) AS sql_mode", options);
        assertFalse(originalModeResult.hasError(),
                () -> "Failed to query original sql_mode: " + originalModeResult.getError());
        String originalSqlMode = originalModeResult.getRows().get(0).get(0);

        try {
            // Default mode: backslash escapes work in single- and double-quoted literals
            QueryResult defaultSingleEscape = executor.execute("SELECT 'don\\'t delete' AS label", options);
            assertFalse(defaultSingleEscape.hasError(),
                    () -> "default single-quote escape failed: " + defaultSingleEscape.getError());
            assertEquals(List.of(List.of("don't delete")), defaultSingleEscape.getRows());
            QueryResult defaultDoubleEscape = executor.execute("SELECT \"don\\\"t delete\" AS label", options);
            assertFalse(defaultDoubleEscape.hasError(),
                    () -> "default double-quote escape failed: " + defaultDoubleEscape.getError());
            assertEquals(List.of(List.of("don\"t delete")), defaultDoubleEscape.getRows());

            // ANSI_QUOTES: double quotes delimit identifiers without backslash escaping
            setGlobalSqlMode(container, "STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION,ANSI_QUOTES");
            QueryResult ansiMode = executor.execute("SELECT CAST(@@SESSION.sql_mode AS CHAR) AS sql_mode", options);
            assertFalse(ansiMode.hasError(), () -> "ANSI_QUOTES mode query failed: " + ansiMode.getError());
            assertTrue(ansiMode.getRows().get(0).get(0).contains("ANSI_QUOTES"));

            QueryResult ansiIdentifier = executor.execute("SELECT \"label\" FROM sample_metrics WHERE id = 1", options);
            assertFalse(ansiIdentifier.hasError(), () -> "ANSI_QUOTES identifier query failed: " + ansiIdentifier.getError());
            assertEquals(List.of(List.of("alpha")), ansiIdentifier.getRows());

            IllegalArgumentException ansiBypass = assertThrows(IllegalArgumentException.class,
                    () -> executor.execute(
                            "SELECT label AS \"a\\\" FROM sample_metrics "
                                    + "WHERE id = (SELECT id FROM sample_metrics WHERE id = 1 FOR UPDATE) "
                                    + "AND label != '\" \\''",
                            options));
            assertTrue(ansiBypass.getMessage().contains("read-only"));

            IllegalArgumentException ansiAmbiguous = assertThrows(IllegalArgumentException.class,
                    () -> executor.execute("SELECT label AS \"a\\\" FROM sample_metrics", options));
            assertTrue(ansiAmbiguous.getMessage().contains("unterminated"));

            // NO_BACKSLASH_ESCAPES: backslashes are ordinary characters inside quotes
            setGlobalSqlMode(container, "STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION,NO_BACKSLASH_ESCAPES");
            QueryResult noBackslashMode = executor.execute("SELECT CAST(@@SESSION.sql_mode AS CHAR) AS sql_mode", options);
            assertFalse(noBackslashMode.hasError(),
                    () -> "NO_BACKSLASH_ESCAPES mode query failed: " + noBackslashMode.getError());
            assertTrue(noBackslashMode.getRows().get(0).get(0).contains("NO_BACKSLASH_ESCAPES"));

            QueryResult doubledQuote = executor.execute("SELECT 'don''t delete' AS label", options);
            assertFalse(doubledQuote.hasError(), () -> "NO_BACKSLASH_ESCAPES doubled quote failed: " + doubledQuote.getError());
            assertEquals(List.of(List.of("don't delete")), doubledQuote.getRows());

            IllegalArgumentException noBackslashBypass = assertThrows(IllegalArgumentException.class,
                    () -> executor.execute("SELECT 'a\\' FOR UPDATE UNION SELECT ' , '\\' , '", options));
            assertTrue(noBackslashBypass.getMessage().contains("read-only"));

            IllegalArgumentException noBackslashAmbiguous = assertThrows(IllegalArgumentException.class,
                    () -> executor.execute("SELECT 'C:\\' AS label", options));
            assertTrue(noBackslashAmbiguous.getMessage().contains("unterminated"));

            // Combined ANSI_QUOTES + NO_BACKSLASH_ESCAPES
            setGlobalSqlMode(container, "STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION,ANSI_QUOTES,NO_BACKSLASH_ESCAPES");
            QueryResult combinedMode = executor.execute("SELECT CAST(@@SESSION.sql_mode AS CHAR) AS sql_mode", options);
            assertFalse(combinedMode.hasError(), () -> "combined sql_mode query failed: " + combinedMode.getError());
            assertTrue(combinedMode.getRows().get(0).get(0).contains("ANSI_QUOTES"));
            assertTrue(combinedMode.getRows().get(0).get(0).contains("NO_BACKSLASH_ESCAPES"));

            QueryResult combinedIdentifier = executor.execute("SELECT \"label\" FROM sample_metrics WHERE id = 1", options);
            assertFalse(combinedIdentifier.hasError(),
                    () -> "combined identifier query failed: " + combinedIdentifier.getError());
            assertEquals(List.of(List.of("alpha")), combinedIdentifier.getRows());
            assertThrows(IllegalArgumentException.class,
                    () -> executor.execute(
                            "SELECT label AS \"a\\\" FROM sample_metrics "
                                    + "WHERE id = (SELECT id FROM sample_metrics WHERE id = 1 FOR UPDATE) "
                                    + "AND label != '\" \\''",
                            options));
        } finally {
            setGlobalSqlMode(container, originalSqlMode);
        }
    }

    private GenericContainer<?> startedContainer(DatabaseTarget target) {
        Assumptions.assumeTrue(DockerClientFactory.instance().isDockerAvailable(), "Docker is required for integration tests");
        return readyContainers.get(target).join();
    }

    private GenericContainer<?> startReady(GenericContainer<?> container) {
        try {
            container.start();
            awaitTcpLoginReady(container);
            initSchema(container);
            return container;
        } catch (Exception e) {
            throw new CompletionException(e);
        }
    }

    private void verifyReadOnlyQueries(DatabaseTarget target) {
        GenericContainer<?> container = startedContainer(target);
        QueryOptions options = buildOptions(container, TEST_DATABASE, Duration.ofSeconds(5));

        QueryResult selectResult = executor.execute("SELECT 1 AS value", options);
        assertFalse(selectResult.hasError(),
                () -> target.name() + " SELECT 1 failed: " + selectResult.getError());
        assertEquals(List.of("value"), selectResult.getColumns());
        assertEquals(List.of(List.of("1")), selectResult.getRows());

        QueryResult showResult = executor.execute("SHOW VARIABLES LIKE 'version%'", options);
        assertFalse(showResult.hasError(),
                () -> target.name() + " SHOW VARIABLES failed: " + showResult.getError());
        assertTrue(showResult.getRowCount() > 0);

        QueryResult businessResult = executor.execute("SELECT label FROM sample_metrics WHERE id = 1", options);
        assertFalse(businessResult.hasError(),
                () -> target.name() + " business SQL failed: " + businessResult.getError());
        assertEquals(List.of(List.of("alpha")), businessResult.getRows());
    }

    private GenericContainer<?> createContainer(DatabaseTarget target) {
        GenericContainer<?> container = new GenericContainer<>(target.image())
                .withExposedPorts(3306)
                .waitingFor(Wait.forListeningPort());
        if (target.mariaDb()) {
            container.withEnv("MARIADB_DATABASE", TEST_DATABASE)
                    .withEnv("MARIADB_USER", TEST_USERNAME)
                    .withEnv("MARIADB_PASSWORD", TEST_PASSWORD)
                    .withEnv("MARIADB_ROOT_PASSWORD", "root123");
            return container;
        }
        container.withEnv("MYSQL_DATABASE", TEST_DATABASE)
                .withEnv("MYSQL_USER", TEST_USERNAME)
                .withEnv("MYSQL_PASSWORD", TEST_PASSWORD)
                .withEnv("MYSQL_ROOT_PASSWORD", "root123");
        if (target.mysqlNativePasswordUser()) {
            container.withCommand("--default-authentication-plugin=mysql_native_password");
        }
        return container;
    }

    private QueryOptions buildOptions(GenericContainer<?> container, String database, Duration timeout) {
        return QueryOptions.builder()
                .host(normalizeLoopbackHost(container.getHost()))
                .port(container.getMappedPort(3306))
                .username(TEST_USERNAME)
                .password(TEST_PASSWORD)
                .database(database)
                .timeout(timeout)
                .maxRows(1000)
                .fetchSize(128)
                .readOnly(true)
                .build();
    }

    private void awaitTcpLoginReady(GenericContainer<?> container) throws Exception {
        long deadline = System.currentTimeMillis() + Duration.ofSeconds(30).toMillis();
        String command = String.join(" ",
                "CLIENT=$(command -v mysql || command -v mariadb)",
                "&&",
                "$CLIENT --protocol=TCP -h127.0.0.1 -P3306",
                "-u" + TEST_USERNAME,
                "-p" + TEST_PASSWORD,
                TEST_DATABASE,
                "-e",
                "\"SELECT 1\"");
        while (System.currentTimeMillis() < deadline) {
            try {
                var result = container.execInContainer("sh", "-lc", command);
                if (result.getExitCode() == 0) {
                    return;
                }
            } catch (Exception ignored) {
                // The entrypoint may still be switching from the temporary bootstrap server to the final one.
            }
            Thread.sleep(1000);
        }
        throw new IllegalStateException("Timed out waiting for " + container.getDockerImageName() + " TCP login to become ready");
    }

    private String normalizeLoopbackHost(String host) {
        return host;
    }

    private void initSchema(GenericContainer<?> container) throws Exception {
        String command = String.join(" ",
                "CLIENT=$(command -v mysql || command -v mariadb)",
                "&&",
                "$CLIENT --protocol=TCP -h127.0.0.1 -P3306",
                "-u" + TEST_USERNAME,
                "-p" + TEST_PASSWORD,
                TEST_DATABASE,
                "-e",
                "\"CREATE TABLE IF NOT EXISTS sample_metrics (id INT PRIMARY KEY, label VARCHAR(32));",
                "REPLACE INTO sample_metrics (id, label) VALUES (1, 'alpha');\"");
        container.execInContainer("sh", "-lc", command);
    }

    private void setGlobalSqlMode(GenericContainer<?> container, String sqlMode) throws Exception {
        String command = String.join(" ",
                "CLIENT=$(command -v mysql || command -v mariadb)",
                "&&",
                "$CLIENT --protocol=TCP -h127.0.0.1 -P3306",
                "-uroot",
                "-proot123",
                "-e",
                "\"SET GLOBAL sql_mode = '" + sqlMode + "';\"");
        var result = container.execInContainer("sh", "-lc", command);
        assertEquals(0, result.getExitCode(),
                () -> "Failed to set GLOBAL sql_mode=" + sqlMode + ": " + result.getStderr());
    }

    private record DatabaseTarget(String name, DockerImageName image, boolean mariaDb, boolean mysqlNativePasswordUser) {
    }
}
