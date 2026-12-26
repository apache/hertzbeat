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

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.List;
import java.util.Locale;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.JdbcProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.parallel.ResourceLock;
import org.junit.jupiter.api.parallel.Resources;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Regression tests for column matching and cleanup through the collection path.
 */
@ResourceLock(Resources.LOCALE)
class JdbcCollectionRegressionTest {

    @ParameterizedTest
    @ValueSource(strings = {"en-US", "tr-TR"})
    void matchesColumnKeysIndependentlyOfDefaultLocale(String languageTag) throws Exception {
        Locale original = Locale.getDefault();
        try {
            Locale.setDefault(Locale.forLanguageTag(languageTag));
            Connection connection = mock(Connection.class);
            Statement statement = mock(Statement.class);
            ResultSet resultSet = mock(ResultSet.class);
            when(connection.createStatement()).thenReturn(statement);
            when(statement.getConnection()).thenReturn(connection);
            when(statement.executeQuery("SELECT 1")).thenReturn(resultSet);
            when(resultSet.next()).thenReturn(true, false);
            when(resultSet.getString(1)).thenReturn("ID");
            when(resultSet.getString(2)).thenReturn("7");

            JdbcCommonCollect collect = collector(connection);
            Metrics metrics = metrics("columns");
            CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
            collect.preCheck(metrics);
            collect.collect(builder, metrics);

            assertEquals(CollectRep.Code.SUCCESS, builder.getCode(), builder.getMsg());
            assertEquals(1, builder.getValuesCount());
            assertEquals("7", builder.getValues(0).getColumns(0));
            verify(resultSet).close();
            verify(statement).close();
            verify(connection).close();
        } finally {
            Locale.setDefault(original);
        }
    }

    @Test
    void closesStatementWhenConnectionLookupFailsDuringQueryCleanup() throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery("SELECT 1")).thenThrow(new SQLException("query failed"));
        when(statement.getConnection()).thenThrow(new SQLException("connection lookup failed"));

        JdbcCommonCollect collect = collector(connection);
        Metrics metrics = metrics("oneRow");
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        collect.preCheck(metrics);
        collect.collect(builder, metrics);

        assertEquals(CollectRep.Code.FAIL, builder.getCode());
        verify(statement).close();
    }

    @Test
    void closesConnectionWhenStatementCloseFailsDuringQueryCleanup() throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.getConnection()).thenReturn(connection);
        when(statement.executeQuery("SELECT 1")).thenThrow(new SQLException("query failed"));
        doThrow(new SQLException("statement close failed")).when(statement).close();

        JdbcCommonCollect collect = collector(connection);
        Metrics metrics = metrics("oneRow");
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        collect.preCheck(metrics);
        collect.collect(builder, metrics);

        assertEquals(CollectRep.Code.FAIL, builder.getCode());
        verify(statement).close();
        verify(connection).close();
    }

    private static JdbcCommonCollect collector(Connection connection) {
        return new JdbcCommonCollect() {
            @Override
            Connection openConnection(String url, String username, String password) {
                return connection;
            }
        };
    }

    private static Metrics metrics(String queryType) {
        Metrics metrics = new Metrics();
        metrics.setJdbc(JdbcProtocol.builder()
                .platform("mysql")
                .url("jdbc:mysql://db.example:3306/sample")
                .queryType(queryType)
                .sql("SELECT 1")
                .reuseConnection("false")
                .build());
        metrics.setAliasFields(List.of("id"));
        return metrics;
    }
}
