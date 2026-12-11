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

import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.JdbcProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.List;
import java.util.Properties;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Verify JDBC parameter encoding through the normal collection path.
 */
class JdbcEncodedUrlCollectTest {

    @ParameterizedTest
    @ValueSource(strings = {"%61llowLoadLocalInfile=true", "%2561llowLoadLocalInfile=true"})
    void collectRejectsEncodedUnsafeParameters(String encodedParameter) {
        JdbcCommonCollect collect = new JdbcCommonCollect() {
            @Override
            Connection openConnection(String url, String username, String password) {
                throw new AssertionError("Unsafe URL must be rejected before opening a connection");
            }
        };
        Metrics metrics = new Metrics();
        metrics.setJdbc(JdbcProtocol.builder()
                .platform("mysql")
                .url("jdbc:mysql://db.example:3306/sample?" + encodedParameter)
                .queryType("oneRow")
                .build());
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();

        collect.preCheck(metrics);
        collect.collect(builder, metrics);

        assertEquals(CollectRep.Code.FAIL, builder.getCode());
        assertTrue(builder.getMsg().contains("potentially malicious parameter"), builder.getMsg());
    }

    @ParameterizedTest
    @CsvSource(value = {
            "finance%26reporting|finance&reporting",
            "finance%2526reporting|finance%26reporting"
    }, delimiter = '|')
    void collectPreservesEncodedParameterValues(String encodedName, String expectedName) throws Exception {
        String originalUrl = "jdbc:postgresql://db.example:5432/sample?ApplicationName=" + encodedName;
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
        Metrics metrics = new Metrics();
        metrics.setJdbc(JdbcProtocol.builder()
                .platform("postgresql")
                .host("db.example")
                .port("5432")
                .url(originalUrl)
                .username("test-user")
                .password("test-password")
                .queryType("oneRow")
                .sql("SELECT 1 AS value")
                .build());
        metrics.setAliasFields(List.of("value"));
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();

        collect.preCheck(metrics);
        collect.collect(builder, metrics);

        assertEquals(CollectRep.Code.SUCCESS, builder.getCode(), builder.getMsg());
        assertEquals(1, builder.getValuesCount());
        assertEquals("1", builder.getValues(0).getColumns(0));
        assertNotNull(capturedUrl.get());
        Properties driverProperties = org.postgresql.Driver.parseURL(capturedUrl.get(), new Properties());
        assertNotNull(driverProperties);
        assertEquals(expectedName, driverProperties.getProperty("ApplicationName"));
        assertEquals(originalUrl, capturedUrl.get());
        verify(resultSet).close();
        verify(statement).close();
        verify(connection).close();
    }
}
