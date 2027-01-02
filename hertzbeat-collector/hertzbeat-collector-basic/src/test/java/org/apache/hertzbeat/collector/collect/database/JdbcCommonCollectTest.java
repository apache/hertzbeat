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

package org.apache.hertzbeat.collector.collect.database;

import org.apache.hertzbeat.collector.collect.common.cache.CacheIdentifier;
import org.apache.hertzbeat.collector.collect.common.cache.GlobalConnectionCache;
import org.apache.hertzbeat.collector.dispatch.DispatchConstants;
import org.apache.hertzbeat.common.util.JdbcUrlSafetyUtil;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.JdbcProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.CALLS_REAL_METHODS;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Test case for {@link JdbcCommonCollect}
 */
class JdbcCommonCollectTest {
    private JdbcCommonCollect jdbcCommonCollect;

    @BeforeEach
    void setup() {
        jdbcCommonCollect = new JdbcCommonCollect();
    }

    @Test
    void preCheck() {
        assertThrows(IllegalArgumentException.class, () -> {
            jdbcCommonCollect.preCheck(null);
        });
        assertThrows(IllegalArgumentException.class, () -> {
            Metrics metrics = new Metrics();
            jdbcCommonCollect.preCheck(metrics);
        });

        assertDoesNotThrow(() -> {
            JdbcProtocol jdbc = new JdbcProtocol();
            jdbc.setUrl("jdbc:mysql://localhost:3306/test");

            Metrics metrics = new Metrics();
            metrics.setJdbc(jdbc);
            jdbcCommonCollect.preCheck(metrics);
        });

        String[] invalidKeywords = new String[]{
            "allowLoadLocalInfile", "allowLoadLocalInfileInPath", "useLocalInfile"
        };
        for (String keyword : invalidKeywords) {
            // contains not allowed keywords
            assertThrows(IllegalArgumentException.class, () -> {
                JdbcProtocol jdbc = new JdbcProtocol();
                jdbc.setUrl("jdbc:mysql://localhost:3306/test?" + keyword);
    
                Metrics metrics = new Metrics();
                metrics.setJdbc(jdbc);
                jdbcCommonCollect.preCheck(metrics);
            });
        }
    }

    @Test
    void collect() {
        assertDoesNotThrow(() -> {
            JdbcProtocol jdbc = new JdbcProtocol();
            jdbc.setUrl("jdbc:mysql://localhost:3306/test");
            jdbc.setUsername("root");
            jdbc.setPassword("123456");
            jdbc.setQueryType("select");

            Metrics metrics = new Metrics();
            metrics.setJdbc(jdbc);

            CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
            jdbcCommonCollect.collect(builder, metrics);
        });
    }

    @Test
    void supportProtocol() {
        String protocol = jdbcCommonCollect.supportProtocol();
        assertEquals(DispatchConstants.PROTOCOL_JDBC, protocol);
    }

    @Test
    void testUrlPassThrough() {
        String[] testUrls = {
                "jdbc:mysql://localhost:3306/test?allowPublicKeyRetrieval=true&useSSL=false",
                "jdbc:mysql://localhost:3306/test?usessl=false&verifyServerCertificate=true",
                "jdbc:mysql://localhost:3306/test?serverTimezone=UTC&autoReconnect=false"
        };
        JdbcCommonCollect jdbcCollect = new JdbcCommonCollect();
        for (String originalUrl : testUrls) {
            try {
                JdbcProtocol jdbcProtocol = JdbcProtocol.builder()
                        .host("localhost")
                        .port("3306")
                        .platform("mysql")
                        .username("root")
                        .password("root")
                        .database("test")
                        .url(originalUrl)
                        .build();

                String processedUrl = constructDatabaseUrl(jdbcCollect, jdbcProtocol, "localhost", "3306");
                // Verify that the processed URL is the same as the original URL
                assertEquals(originalUrl, processedUrl,
                    "URL should be passed through without modification: " + originalUrl);
            } catch (Exception e) {
                System.out.println("URL rejected by security validation: " + originalUrl + ", reason: " + e.getMessage());
            }
        }
    }

    @Test
    void testConstructDatabaseUrlByPlatform() throws Exception {
        Map<String, String> expectedUrls = new LinkedHashMap<>();
        expectedUrls.put("mysql", "jdbc:mysql://localhost:3306/test?useUnicode=true&characterEncoding=utf-8&useSSL=false");
        expectedUrls.put("mariadb", "jdbc:mysql://localhost:3306/test?useUnicode=true&characterEncoding=utf-8&useSSL=false");
        expectedUrls.put("postgresql", "jdbc:postgresql://localhost:3306/test");
        expectedUrls.put("clickhouse", "jdbc:clickhouse://localhost:3306/test");
        expectedUrls.put("sqlserver", "jdbc:sqlserver://localhost:3306;DatabaseName=test;trustServerCertificate=true;");
        expectedUrls.put("oracle", "jdbc:oracle:thin:@localhost:3306/test");
        expectedUrls.put("dm", "jdbc:dm://localhost:3306");

        for (Map.Entry<String, String> entry : expectedUrls.entrySet()) {
            JdbcProtocol jdbcProtocol = JdbcProtocol.builder()
                    .platform(entry.getKey())
                    .database("test")
                    .build();

            assertEquals(entry.getValue(), constructDatabaseUrl(jdbcCommonCollect, jdbcProtocol, "localhost", "3306"));
        }
    }

    @Test
    void testConstructDatabaseUrlRejectsUnsupportedPlatform() {
        JdbcProtocol jdbcProtocol = JdbcProtocol.builder()
                .platform("invalid")
                .database("test")
                .build();

        IllegalArgumentException exception = assertThrows(IllegalArgumentException.class,
                () -> constructDatabaseUrl(jdbcCommonCollect, jdbcProtocol, "localhost", "3306"));
        assertEquals("Not support database platform: invalid", exception.getMessage());
    }

    /**
     * The url blacklist only guards a user supplied url. Driver properties smuggled through the
     * database name reach the very same connection, so they have to be rejected too.
     */
    @Test
    void testConstructDatabaseUrlRejectsDriverPropertiesInDatabaseName() {
        String[] payloads = {
            "test?allowLoadLocalInfile=true&z=",
            "test?autoDeserialize=true&queryInterceptors=com.mysql.cj.jdbc.interceptors.ServerStatusDiffInterceptor&z=",
            "test&useSSL=false",
        };
        for (String payload : payloads) {
            JdbcProtocol jdbcProtocol = JdbcProtocol.builder()
                    .platform("mysql")
                    .database(payload)
                    .build();

            assertThrows(IllegalArgumentException.class,
                    () -> constructDatabaseUrl(jdbcCommonCollect, jdbcProtocol, "localhost", "3306"),
                    "database name should be rejected: " + payload);
        }
    }

    @Test
    void testConstructDatabaseUrlRejectsUrlSyntaxInHostAndPort() {
        JdbcProtocol mysqlProtocol = JdbcProtocol.builder()
                .platform("mysql")
                .database("test")
                .build();
        String[] badHosts = {
            "localhost:3306/other?sslMode=DISABLED#",
            "localhost/other?allowPublicKeyRetrieval=true#",
            "evil.example.com@localhost",
            "localhost;encrypt=false",
            "[127.0.0.1]",
            "",
            null
        };
        for (String badHost : badHosts) {
            assertThrows(IllegalArgumentException.class,
                    () -> constructDatabaseUrl(jdbcCommonCollect, mysqlProtocol, badHost, "3306"),
                    "host should be rejected: " + badHost);
        }
        String[] badPorts = {
            "3306/other?sslMode=DISABLED#",
            "3306;encrypt=false",
            "3306?useSSL=false#",
            "abc",
            "",
            null
        };
        for (String badPort : badPorts) {
            assertThrows(IllegalArgumentException.class,
                    () -> constructDatabaseUrl(jdbcCommonCollect, mysqlProtocol, "localhost", badPort),
                    "port should be rejected: " + badPort);
        }
    }

    @Test
    void testConstructDatabaseUrlAcceptsBracketedIpv6Host() throws Exception {
        JdbcProtocol mysqlProtocol = JdbcProtocol.builder()
                .platform("mysql")
                .database("test")
                .build();
        assertEquals(
                "jdbc:mysql://[::1]:3306/test?useUnicode=true&characterEncoding=utf-8&useSSL=false",
                constructDatabaseUrl(jdbcCommonCollect, mysqlProtocol, "[::1]", "3306"));
        assertEquals(
                "jdbc:postgresql://[2001:db8::1]:5432/test",
                constructDatabaseUrl(jdbcCommonCollect,
                        JdbcProtocol.builder().platform("postgresql").database("test").build(),
                        "[2001:db8::1]", "5432"));
    }

    @Test
    void testCloseConnectionWhenCreateStatementFails() throws Exception {
        String url = "jdbc:postgresql://localhost:5432/hertzbeat";
        String username = "root";
        String password = "root";
        Connection connection = mock(Connection.class);
        when(connection.createStatement()).thenThrow(new SQLException("create statement failed"));

        try (MockedStatic<DriverManager> driverManager = mockStatic(DriverManager.class)) {
            driverManager.when(() -> DriverManager.getConnection(url, username, password)).thenReturn(connection);

            SQLException exception = assertThrows(SQLException.class,
                    () -> getConnection(jdbcCommonCollect, username, password, url, 1000, false));

            assertEquals("create statement failed", exception.getMessage());
            verify(connection).close();
        }
    }

    @Test
    void testReuseConnectionSerializesCreationForSameIdentifier() throws Exception {
        String url = "jdbc:hertzbeat-test:concurrent";
        String username = "root";
        String password = "root";
        Connection firstConnection = mock(Connection.class);
        Connection secondConnection = mock(Connection.class);
        Statement firstStatement = mock(Statement.class);
        Statement reusedStatement = mock(Statement.class);
        when(firstConnection.createStatement()).thenReturn(firstStatement, reusedStatement);
        when(secondConnection.createStatement()).thenReturn(mock(Statement.class));

        BlockingJdbcCommonCollect collect = new BlockingJdbcCommonCollect(firstConnection, secondConnection);
        CacheIdentifier identifier = CacheIdentifier.builder()
                .ip(url).username(username).password(password).build();
        GlobalConnectionCache.getInstance().removeCache(identifier);

        try (ExecutorService executor = Executors.newFixedThreadPool(2)) {
            Future<Statement> first = executor.submit(() -> getConnection(collect, username, password, url, 1000, true));
            assertTrue(collect.firstOpenStarted.await(5, TimeUnit.SECONDS));

            CountDownLatch secondTaskStarted = new CountDownLatch(1);
            Future<Statement> second = executor.submit(() -> {
                secondTaskStarted.countDown();
                return getConnection(collect, username, password, url, 1000, true);
            });
            assertTrue(secondTaskStarted.await(5, TimeUnit.SECONDS));
            boolean secondPhysicalConnectionOpened = collect.secondOpenStarted.await(1, TimeUnit.SECONDS);
            collect.allowFirstOpen.countDown();

            assertSame(firstStatement, first.get(5, TimeUnit.SECONDS));
            assertSame(reusedStatement, second.get(5, TimeUnit.SECONDS));
            assertFalse(secondPhysicalConnectionOpened);
            assertEquals(1, collect.openCount.get());
        } finally {
            collect.allowFirstOpen.countDown();
            GlobalConnectionCache.getInstance().removeCache(identifier);
        }
    }

    @Test
    void testConstructDatabaseUrlSecurityInterception() {
        JdbcCommonCollect jdbcCollect = new JdbcCommonCollect();
        String[] maliciousUrls = {
                // URL length limit test
                "jdbc:mysql://localhost:3306/test?" + "a".repeat(2050) + "=value",
                // url format check
                "jdbca:mysql://localhost:3306/test?allowLoadLocalInfile=true",
                // backlist check
                "jdbc:mysql://localhost:3306/test?allowLoadLocalInfile=true",
                // universal detection of JDBC injection and deserialization attacks
                "jdbc:mysql://localhost:3306/test?jndi:ldap://duansg.com/exploit",
                // universal detection of bypass
                "jdbc:mysql://localhost:3306/test?param=create\\trigger",
                // database platform specific bypass detection
                "jdbc:mysql://localhost:3306/test?allow\\nload\\nlocal\\ninfile=true"

        };

        // Test malicious URLs - should throw exceptions
        for (String maliciousUrl : maliciousUrls) {
            JdbcProtocol jdbcProtocol = JdbcProtocol.builder()
                    .host("localhost")
                    .port("3306")
                    .platform("mysql")
                    .username("root")
                    .password("root")
                    .database("test")
                    .url(maliciousUrl)
                    .build();

            assertThrows(Exception.class, () -> {
                constructDatabaseUrl(jdbcCollect, jdbcProtocol, "localhost", "3306");
            }, "Malicious URL should be blocked: " + maliciousUrl);
        }
    }

    @Test
    void validatesTheFinalCustomJdbcUrl() throws Exception {
        String url = "jdbc:postgresql://example.invalid/metrics?sslmode=require";
        JdbcProtocol protocol = JdbcProtocol.builder().platform("postgresql").url(url).build();
        try (var validator = mockStatic(JdbcUrlSafetyUtil.class, CALLS_REAL_METHODS)) {
            assertEquals(url, constructDatabaseUrl(jdbcCommonCollect, protocol, "example.invalid", "5432"));
            validator.verify(() -> JdbcUrlSafetyUtil.requireSafeJdbcUrl(url));
        }
    }

    @Test
    void testCustomJdbcUrlPreservesExistingTlsAndConnectionOptions() throws Exception {
        String[] urls = {
                "jdbc:postgresql://example.invalid/test?ssl=true&sslmode=verify-full&sslrootcert=/etc/postgresql/root.crt",
                "jdbc:postgresql://example.invalid/test?sslfactory=org.postgresql.ssl.LibPQFactory",
                "jdbc:postgresql://example.invalid/test?sslfactory=org.postgresql.ssl.jdbc4.LibPQFactory",
                "jdbc:postgresql://example.invalid/test?sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory",
                "jdbc:postgresql://example.invalid/test?sslfactory=org.postgresql.ssl.NonValidatingFactory",
                "jdbc:postgresql://example.invalid:5432,example.test:5433/test?targetServerType=primary",
                "jdbc:postgresql://example.invalid/test?connectTimeout=10&socketTimeout=30&ApplicationName=hertzbeat",
                "jdbc:mysql://example.invalid/test?allowPublicKeyRetrieval=true&useSSL=true"
        };
        for (String url : urls) {
            JdbcProtocol protocol = JdbcProtocol.builder().platform("postgresql").url(url).build();
            assertEquals(url, constructDatabaseUrl(jdbcCommonCollect, protocol, "example.invalid", "5432"));
        }
    }

    private String constructDatabaseUrl(JdbcCommonCollect jdbcCollect, JdbcProtocol jdbcProtocol,
                                        String host, String port) throws Exception {
        try {
            Method constructMethod = JdbcCommonCollect.class
                    .getDeclaredMethod("constructDatabaseUrl", JdbcProtocol.class, String.class, String.class);
            constructMethod.setAccessible(true);
            return (String) constructMethod.invoke(jdbcCollect, jdbcProtocol, host, port);
        } catch (InvocationTargetException e) {
            Throwable cause = e.getCause();
            if (cause instanceof Exception exception) {
                throw exception;
            }
            if (cause instanceof Error error) {
                throw error;
            }
            throw new RuntimeException(cause);
        }
    }

    private Statement getConnection(JdbcCommonCollect jdbcCollect, String username, String password, String url,
                                    Integer timeout, boolean reuseConnection) throws Exception {
        try {
            Method getConnectionMethod = JdbcCommonCollect.class
                    .getDeclaredMethod("getConnection", String.class, String.class, String.class,
                            Integer.class, boolean.class);
            getConnectionMethod.setAccessible(true);
            return (Statement) getConnectionMethod.invoke(jdbcCollect, username, password, url, timeout,
                    reuseConnection);
        } catch (InvocationTargetException e) {
            Throwable cause = e.getCause();
            if (cause instanceof Exception exception) {
                throw exception;
            }
            if (cause instanceof Error error) {
                throw error;
            }
            throw new RuntimeException(cause);
        }
    }

    private static final class BlockingJdbcCommonCollect extends JdbcCommonCollect {

        private final Connection firstConnection;
        private final Connection secondConnection;
        private final CountDownLatch firstOpenStarted = new CountDownLatch(1);
        private final CountDownLatch secondOpenStarted = new CountDownLatch(1);
        private final CountDownLatch allowFirstOpen = new CountDownLatch(1);
        private final AtomicInteger openCount = new AtomicInteger();

        private BlockingJdbcCommonCollect(Connection firstConnection, Connection secondConnection) {
            this.firstConnection = firstConnection;
            this.secondConnection = secondConnection;
        }

        @Override
        Connection openConnection(String url, String username, String password) throws SQLException {
            if (openCount.incrementAndGet() == 1) {
                firstOpenStarted.countDown();
                try {
                    if (!allowFirstOpen.await(5, TimeUnit.SECONDS)) {
                        throw new SQLException("Timed out waiting to open the first connection");
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new SQLException("Interrupted while opening the first connection", e);
                }
                return firstConnection;
            }
            secondOpenStarted.countDown();
            return secondConnection;
        }
    }

}
