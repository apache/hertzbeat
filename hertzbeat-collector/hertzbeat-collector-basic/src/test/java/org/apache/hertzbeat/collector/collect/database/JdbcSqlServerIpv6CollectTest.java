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

import com.microsoft.sqlserver.jdbc.SQLServerDriver;
import java.lang.reflect.Method;
import java.sql.Connection;
import java.sql.DriverPropertyInfo;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.List;
import java.util.Properties;
import java.util.concurrent.atomic.AtomicReference;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.JdbcProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Verify generated SQL Server URLs using the actual driver without opening a database connection.
 */
class JdbcSqlServerIpv6CollectTest {

    @ParameterizedTest
    @ValueSource(strings = {"::1", "2001:db8::1", "127.0.0.1", "db.example"})
    void generatedUrlPreservesTheValidatedHostAndPort(String host) throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.getConnection()).thenReturn(connection);
        when(statement.executeQuery("SELECT 1 AS value")).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getString("value")).thenReturn("1");
        AtomicReference<String> capturedUrl = new AtomicReference<>();
        JdbcCommonCollect collect = new JdbcCommonCollect() {
            @Override
            Connection openConnection(String url, String username, String password) {
                capturedUrl.set(url);
                return connection;
            }
        };
        JdbcProtocol jdbc = protocol(host, "1433");
        assertFalse(jdbc.isInvalid(), "The protocol already accepts this host");
        Metrics metrics = new Metrics();
        metrics.setJdbc(jdbc);
        metrics.setAliasFields(List.of("value"));
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();

        collect.preCheck(metrics);
        collect.collect(builder, metrics);

        assertEquals(CollectRep.Code.SUCCESS, builder.getCode(), builder.getMsg());
        assertEquals("1", builder.getValues(0).getColumns(0));
        assertNotNull(capturedUrl.get());
        DriverPropertyInfo[] properties = assertDoesNotThrow(
                () -> new SQLServerDriver().getPropertyInfo(capturedUrl.get(), new Properties()));
        assertProperty(properties, "serverName", host);
        assertProperty(properties, "portNumber", "1433");
        assertProperty(properties, "databaseName", "sample");
        if (!host.contains(":")) {
            assertEquals("jdbc:sqlserver://" + host
                    + ":1433;DatabaseName=sample;trustServerCertificate=true;", capturedUrl.get());
        }
        verify(resultSet).close();
        verify(statement).close();
        verify(connection).close();
    }

    @Test
    void usesTheForwardedEndpointInsteadOfTheOriginalIpv6Host() throws Exception {
        String url = construct(protocol("2001:db8::1", "1433"), "localhost", "17654");
        DriverPropertyInfo[] properties = new SQLServerDriver().getPropertyInfo(url, new Properties());
        assertProperty(properties, "serverName", "localhost");
        assertProperty(properties, "portNumber", "17654");
    }

    @Test
    void leavesAnExplicitIpv6ConnectionUrlUnchanged() throws Exception {
        String original = "jdbc:sqlserver://;serverName=::1;portNumber=1433;"
                + "databaseName=sample;trustServerCertificate=true";
        JdbcProtocol jdbc = protocol("db.example", "1433");
        jdbc.setUrl(original);
        assertEquals(original, construct(jdbc, "localhost", "17654"));
    }

    private static JdbcProtocol protocol(String host, String port) {
        return JdbcProtocol.builder().platform("sqlserver").host(host).port(port)
                .database("sample").sql("SELECT 1 AS value").queryType("oneRow")
                .reuseConnection("false").build();
    }

    private static String construct(JdbcProtocol jdbc, String host, String port) throws Exception {
        Method method = JdbcCommonCollect.class.getDeclaredMethod(
                "constructDatabaseUrl", JdbcProtocol.class, String.class, String.class);
        method.setAccessible(true);
        return (String) method.invoke(new JdbcCommonCollect(), jdbc, host, port);
    }

    private static void assertProperty(DriverPropertyInfo[] properties, String name, String expected) {
        for (DriverPropertyInfo property : properties) {
            if (name.equalsIgnoreCase(property.name)) {
                assertEquals(expected, property.value, name);
                return;
            }
        }
        throw new AssertionError("Missing driver property: " + name);
    }
}
