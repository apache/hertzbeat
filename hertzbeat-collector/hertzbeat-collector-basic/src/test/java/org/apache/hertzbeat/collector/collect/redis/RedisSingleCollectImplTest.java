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

package org.apache.hertzbeat.collector.collect.redis;

import static org.apache.hertzbeat.common.constants.CommonConstants.NULL_VALUE;
import static org.apache.hertzbeat.common.constants.CommonConstants.TYPE_STRING;
import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import io.lettuce.core.RedisClient;
import io.lettuce.core.RedisCommandExecutionException;
import io.lettuce.core.RedisCommandTimeoutException;
import io.lettuce.core.RedisURI;
import io.lettuce.core.api.StatefulRedisConnection;
import io.lettuce.core.api.sync.RedisCommands;
import io.lettuce.core.cluster.RedisClusterClient;
import io.lettuce.core.resource.ClientResources;
import java.util.ArrayList;
import java.util.List;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.RedisProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockedStatic;
import org.mockito.Mockito;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

/**
 * Test case for {@link RedisCommonCollectImpl}
 */
@ExtendWith(MockitoExtension.class)
class RedisSingleCollectImplTest {


    @Mock
    private RedisProtocol redisProtocol;

    @Mock
    private StatefulRedisConnection<String, String> connection;

    @Mock
    private RedisCommands<String, String> cmd;

    @Mock
    private RedisClient client;


    @InjectMocks
    private RedisCommonCollectImpl redisSingleCollect;

    @BeforeEach
    void setUp() {
        redisProtocol = RedisProtocol.builder()
                .host("192.168.77.100")
                .port("26379")
                .pattern("1")
                .build();
    }

    @AfterEach
    void setDown() {
        connection.close();
        client.shutdown();
    }

    @Test
    void getInstance() {
    }

    @Test
    void collectPreservesIpv6MasterHost() {
        String info = """
                # Replication
                master_host:2001:db8::1
                master_port:6379
                master_replid:
                """;
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        List<String> aliasField = new ArrayList<>();
        aliasField.add("master_host");
        aliasField.add("master_port");
        aliasField.add("master_replid");
        Metrics metrics = new Metrics();
        metrics.setRedis(redisProtocol);
        metrics.setName("replication");
        metrics.setAliasFields(aliasField);
        metrics.setFields(List.of());

        MockedStatic<RedisClient> clientMockedStatic = Mockito.mockStatic(RedisClient.class);
        clientMockedStatic.when(() -> RedisClient.create(Mockito.any(ClientResources.class), Mockito.any(RedisURI.class)))
                .thenReturn(client);
        Mockito.when(client.connect()).thenReturn(connection);
        Mockito.when(connection.sync()).thenReturn(cmd);
        Mockito.when(cmd.info(metrics.getName())).thenReturn(info);
        redisSingleCollect.collect(builder, metrics);
        assertEquals("2001:db8::1", builder.getValues(0).getColumns(0));
        assertEquals("6379", builder.getValues(0).getColumns(1));
        assertEquals(NULL_VALUE, builder.getValues(0).getColumns(2));
        clientMockedStatic.close();
    }

    @Test
    void testCollect() {
        String redisInfoTemplate = """
                # Server
                redis_mode:%s
                redis_version:%s
                                """;
        String redisMode = "standalone";
        String version = "7.2.4";
        String redisInfo = String.format(redisInfoTemplate, redisMode, version);

        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        List<String> aliasField = new ArrayList<>();
        aliasField.add("redis_mode");
        aliasField.add("redis_version");

        List<Metrics.Field> fields = new ArrayList<>();
        fields.add(Metrics.Field.builder()
                .field("redis_mode")
                .type(TYPE_STRING)
                .build());
        fields.add(Metrics.Field.builder()
                .field("redis_version")
                .type(TYPE_STRING)
                .build());

        Metrics metrics = new Metrics();
        metrics.setName("server");
        metrics.setRedis(redisProtocol);
        metrics.setAliasFields(aliasField);
        metrics.setFields(fields);

        MockedStatic<RedisClient> clientMockedStatic = Mockito.mockStatic(RedisClient.class);
        clientMockedStatic.when(() -> RedisClient.create(Mockito.any(ClientResources.class), Mockito.any(RedisURI.class)))
                .thenReturn(client);

        Mockito.when(client.connect()).thenReturn(connection);
        Mockito.when(connection.sync()).thenReturn(cmd);
        Mockito.when(cmd.info(metrics.getName())).thenReturn(redisInfo);

        redisSingleCollect.preCheck(metrics);
        redisSingleCollect.collect(builder, metrics);
        assertEquals(builder.getCode(), CollectRep.Code.SUCCESS);
        for (CollectRep.ValueRow row : builder.getValuesList()) {
            assertEquals(row.getColumnsCount(), 2);
            assertEquals(row.getColumns(0), redisMode);
            assertEquals(row.getColumns(1), version);
        }
        clientMockedStatic.close();
        client.shutdown();
    }

    @ParameterizedTest
    @CsvSource({",1", "'',1", "false,1", "^_^enableSlowlog^_^,1", "true,2", "true,3"})
    void slowlogRequiresOptInAndStandaloneRedis(String enabled, String pattern) {
        redisProtocol.setEnableSlowlog(enabled);
        redisProtocol.setPattern(pattern);
        try (MockedStatic<RedisClient> redis = Mockito.mockStatic(RedisClient.class);
             MockedStatic<RedisClusterClient> cluster = Mockito.mockStatic(RedisClusterClient.class)) {
            CollectRep.MetricsData.Builder result = collectSlowlog();
            assertEquals(CollectRep.Code.SUCCESS, result.getCode());
            assertEquals(0, result.getValuesList().size());
            redis.verifyNoInteractions();
            cluster.verifyNoInteractions();
            Mockito.verifyNoInteractions(cmd);
        }
    }

    @Test
    void slowlogSummarizesOnlyTimingFields() {
        redisProtocol.setPattern(null);
        Mockito.when(cmd.slowlogGet(10)).thenReturn(List.of(
                List.of(9L, 1700000001L, 12L, List.of("SET", "key", "value"), "127.0.0.1:3456", ""),
                List.of(8L, 1700000000L, 31L, List.of("GET", "key"))));
        assertEquals(List.of("2", "12", "31", "21.5", "2023-11-14T22:13:21Z"), collectEnabledSlowlog().getValues(0).getColumnsList());
        Mockito.verify(cmd).slowlogGet(10);
        Mockito.verifyNoMoreInteractions(cmd);
    }

    @Test
    void emptySlowlogHasNoDurationOrTimestamp() {
        Mockito.when(cmd.slowlogGet(10)).thenReturn(List.of());
        assertEquals(List.of("0", NULL_VALUE, NULL_VALUE, NULL_VALUE, NULL_VALUE), collectEnabledSlowlog().getValues(0).getColumnsList());
    }

    @Test
    void malformedSlowlogFailsWithoutReturningPartialData() {
        Mockito.when(cmd.slowlogGet(10)).thenReturn(List.of(
                List.of(2L, 1700000001L, 5L, List.of("GET", "key")), List.of(1L, 1700000000L)));
        CollectRep.MetricsData.Builder result = collectEnabledSlowlog();
        assertEquals(CollectRep.Code.FAIL, result.getCode());
        assertEquals(0, result.getValuesList().size());
    }

    @Test
    void slowlogFailureIsNotAnEmptyLog() {
        Mockito.when(cmd.slowlogGet(10)).thenThrow(new RedisCommandExecutionException("NOPERM"), new RedisCommandTimeoutException("timeout"));
        assertEquals(CollectRep.Code.FAIL, collectEnabledSlowlog().getCode());
        assertEquals(CollectRep.Code.FAIL, collectEnabledSlowlog().getCode());
    }

    private CollectRep.MetricsData.Builder collectEnabledSlowlog() {
        redisProtocol.setEnableSlowlog("true");
        try (MockedStatic<RedisClient> redis = Mockito.mockStatic(RedisClient.class)) {
            redis.when(() -> RedisClient.create(Mockito.any(ClientResources.class), Mockito.any(RedisURI.class))).thenReturn(client);
            Mockito.when(client.connect()).thenReturn(connection);
            Mockito.when(connection.sync()).thenReturn(cmd);
            return collectSlowlog();
        }
    }

    private CollectRep.MetricsData.Builder collectSlowlog() {
        Metrics metrics = new Metrics();
        metrics.setRedis(redisProtocol);
        metrics.setName("slowlog");
        metrics.setAliasFields(List.of("sample_count", "latest_duration", "max_duration", "avg_duration", "last_timestamp"));
        CollectRep.MetricsData.Builder result = CollectRep.MetricsData.newBuilder();
        redisSingleCollect.collect(result, metrics);
        return result;
    }

    @ParameterizedTest
    @ValueSource(strings = {"monitor", "default"})
    void testAclAuthentication(String username) {
        RedisURI uri = redisUri(username, "redis-password");

        assertEquals(username, uri.getUsername());
        assertArrayEquals("redis-password".toCharArray(), uri.getPassword());
        assertNull(uri.getClientName());
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = " ")
    void testPasswordOnlyAuthentication(String username) {
        RedisURI uri = redisUri(username, "redis-password");

        assertNull(uri.getUsername());
        assertArrayEquals("redis-password".toCharArray(), uri.getPassword());
        assertNull(uri.getClientName());
    }

    @ParameterizedTest
    @NullAndEmptySource
    void testAclAuthenticationWithEmptyPassword(String password) {
        RedisURI uri = redisUri("monitor", password);

        assertEquals("monitor", uri.getUsername());
        assertArrayEquals(new char[0], uri.getPassword());
        assertNull(uri.getClientName());
    }

    @Test
    void testNoAuthentication() {
        RedisURI uri = redisUri(null, null);

        assertNull(uri.getUsername());
        assertNull(uri.getPassword());
        assertNull(uri.getClientName());
    }

    private RedisURI redisUri(String username, String password) {
        RedisProtocol protocol = RedisProtocol.builder()
                .username(username)
                .password(password)
                .build();
        RedisURI uri = ReflectionTestUtils.invokeMethod(redisSingleCollect, "redisUri", protocol, "localhost", "6379");
        assertNotNull(uri);
        return uri;
    }
}
