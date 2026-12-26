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

package org.apache.hertzbeat.collector.collect.rocketmq;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockConstruction;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson.JSONObject;
import com.jayway.jsonpath.InvalidPathException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.apache.hertzbeat.collector.dispatch.DispatchConstants;
import org.apache.hertzbeat.collector.util.JsonPathParser;
import org.apache.hertzbeat.common.concurrent.ManagedExecutor;
import org.apache.hertzbeat.common.concurrent.ManagedExecutors;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.RocketmqProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.rocketmq.common.MixAll;
import org.apache.rocketmq.common.admin.ConsumeStats;
import org.apache.rocketmq.common.protocol.body.ClusterInfo;
import org.apache.rocketmq.common.protocol.body.KVTable;
import org.apache.rocketmq.common.protocol.body.SubscriptionGroupWrapper;
import org.apache.rocketmq.common.protocol.body.TopicList;
import org.apache.rocketmq.common.protocol.route.BrokerData;
import org.apache.rocketmq.common.subscription.SubscriptionGroupConfig;
import org.apache.rocketmq.tools.admin.DefaultMQAdminExt;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * Test case for {@link RocketmqSingleCollectImpl}
 */
public class RocketmqSingleCollectTest {
    private static final List<String> CONSUMER_FIELDS = List.of(
            "consumerGroup", "clientQuantity", "messageModel", "consumeType", "consumeTps", "diffTotal");

    private static final List<String> CLUSTER_FIELDS = List.of(
            "brokerId", "address", "version", "producerMessageTps", "consumerMessageTps",
            "yesterdayProduceCount", "yesterdayConsumeCount", "todayProduceCount", "todayConsumeCount");

    private RocketmqSingleCollectImpl collect;

    @BeforeEach
    public void setUp() throws Exception {
        collect = new RocketmqSingleCollectImpl();
    }

    @AfterEach
    void tearDown() {
        if (collect != null) {
            collect.destroy();
        }
    }

    @Test
    void preCheck() {
        // metrics is null
        assertThrows(IllegalArgumentException.class, () -> {
            collect.preCheck(null);
        });

        // rocketmq is null
        assertThrows(IllegalArgumentException.class, () -> {
            collect.preCheck(Metrics.builder().build());
        });

        // rocketmq srv host is null
        assertThrows(IllegalArgumentException.class, () -> {
            RocketmqProtocol mq = new RocketmqProtocol();
            collect.preCheck(Metrics.builder().rocketmq(mq).build());
        });

        // rocketmq srv port is null
        assertThrows(IllegalArgumentException.class, () -> {
            RocketmqProtocol mq = RocketmqProtocol.builder().namesrvHost("127.0.0.1").build();
            collect.preCheck(Metrics.builder().rocketmq(mq).build());
        });

        // no exception throw
        assertDoesNotThrow(() -> {
            RocketmqProtocol mq = RocketmqProtocol.builder().namesrvHost("127.0.0.1").namesrvPort("9876").build();
            collect.preCheck(Metrics.builder().rocketmq(mq).build());
        });
    }

    @Test
    void destroy() {
        assertDoesNotThrow(() -> {
            collect.destroy();
        });
    }

    @Test
    void collect() {
        // metrics is null
        assertDoesNotThrow(() -> {
            CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
            collect.collect(builder, null);
        });

        assertDoesNotThrow(() -> {
            CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
            RocketmqProtocol mq = RocketmqProtocol.builder().namesrvHost("127.0.0.1").namesrvPort("9876").build();
            Metrics metrics = Metrics.builder().rocketmq(mq).build();
            collect.collect(builder, metrics);
        });
    }

    @Test
    void collectClusterSkipsConsumerAndTopicQueries() throws Exception {
        try (var admins = mockConstruction(DefaultMQAdminExt.class, (admin, context) -> {
            when(admin.examineBrokerClusterInfo()).thenReturn(createSingleBrokerClusterInfo());
            KVTable stats = new KVTable();
            stats.getTable().put("brokerVersionDesc", "V4_9_4");
            when(admin.fetchBrokerRuntimeStats("127.0.0.1:10911")).thenReturn(stats);
            when(admin.getAllSubscriptionGroup("127.0.0.1:10911", 3000L)).thenThrow(new RuntimeException("groups unavailable"));
        })) {
            var result = collectMetrics("$.clusterBrokerDataList.*", CLUSTER_FIELDS);

            assertEquals(CollectRep.Code.SUCCESS, result.getCode());
            assertRowsEqual(List.of(List.of("0", "127.0.0.1:10911", "V4_9_4", "0.0", "0.0", "0", "0", "0", "0")), result);
            var admin = admins.constructed().get(0);
            verify(admin, never()).getAllSubscriptionGroup("127.0.0.1:10911", 3000L);
            verify(admin, never()).fetchAllTopicList();
            verify(admin).shutdown();
        }
    }

    @Test
    void collectConsumerSkipsBrokerStatsAndTopicQueries() throws Exception {
        try (var admins = mockConstruction(DefaultMQAdminExt.class, (admin, context) -> {
            when(admin.examineBrokerClusterInfo()).thenReturn(createSingleBrokerClusterInfo());
            when(admin.fetchBrokerRuntimeStats(anyString())).thenThrow(new RuntimeException("stats unavailable"));
            when(admin.getAllSubscriptionGroup("127.0.0.1:10911", 3000L))
                    .thenReturn(createSubscriptionGroupWrapper("app-consumer-group"));
            ConsumeStats consumeStats = new ConsumeStats();
            consumeStats.setConsumeTps(12.5);
            when(admin.examineConsumeStats("app-consumer-group")).thenReturn(consumeStats);
        })) {
            var result = collectMetrics("$.consumerInfoList.*", CONSUMER_FIELDS);

            assertEquals(CollectRep.Code.SUCCESS, result.getCode());
            assertRowsEqual(List.of(List.of("app-consumer-group", "0", CommonConstants.NULL_VALUE,
                    CommonConstants.NULL_VALUE, "12.5", "0")), result);
            var admin = admins.constructed().get(0);
            verify(admin, never()).fetchBrokerRuntimeStats(anyString());
            verify(admin, never()).fetchAllTopicList();
            verify(admin).shutdown();
        }
    }

    @Test
    void collectCustomPathKeepsFullSnapshot() throws Exception {
        try (var admins = mockConstruction(DefaultMQAdminExt.class, (admin, context) -> {
            when(admin.examineBrokerClusterInfo()).thenReturn(createSingleBrokerClusterInfo());
            when(admin.fetchBrokerRuntimeStats(anyString())).thenReturn(new KVTable());
            when(admin.getAllSubscriptionGroup("127.0.0.1:10911", 3000L)).thenReturn(createSubscriptionGroupWrapper());
            when(admin.fetchAllTopicList()).thenReturn(new TopicList());
        })) {
            var result = collectMetrics("$['clusterBrokerDataList'].*", List.of("address"));

            assertEquals(CollectRep.Code.SUCCESS, result.getCode());
            assertRowsEqual(List.of(List.of("127.0.0.1:10911")), result);
            var admin = admins.constructed().get(0);
            verify(admin).getAllSubscriptionGroup("127.0.0.1:10911", 3000L);
            verify(admin).fetchAllTopicList();
        }
    }

    @Test
    void collectReportsRequiredQueryFailure() {
        try (var admins = mockConstruction(DefaultMQAdminExt.class, (admin, context) -> {
            when(admin.examineBrokerClusterInfo()).thenReturn(createSingleBrokerClusterInfo());
            when(admin.fetchBrokerRuntimeStats(anyString())).thenThrow(new RuntimeException("stats unavailable"));
        })) {
            var result = collectMetrics("$.clusterBrokerDataList.*", CLUSTER_FIELDS);

            assertEquals(CollectRep.Code.FAIL, result.getCode());
            assertEquals("stats unavailable", result.getMsg());
            assertEquals(0, result.getValuesCount());
            verify(admins.constructed().get(0)).shutdown();
        }
    }

    private CollectRep.MetricsData.Builder collectMetrics(String parseScript, List<String> aliasFields) {
        RocketmqProtocol mq = RocketmqProtocol.builder().namesrvHost("127.0.0.1").namesrvPort("9876")
                .parseScript(parseScript).build();
        Metrics metrics = Metrics.builder().rocketmq(mq).aliasFields(aliasFields).build();
        var result = CollectRep.MetricsData.newBuilder();
        collect.collect(result, metrics);
        return result;
    }

    @Test
    void supportProtocol() {
        assertEquals(DispatchConstants.PROTOCOL_ROCKETMQ, collect.supportProtocol());
    }

    @Test
    void executeConsumerTaskRunsOnVirtualThread() throws InterruptedException {
        CountDownLatch latch = new CountDownLatch(1);
        AtomicBoolean virtualThread = new AtomicBoolean(false);

        collect.executeConsumerTask(() -> {
            virtualThread.set(Thread.currentThread().isVirtual());
            latch.countDown();
        });

        assertTrue(latch.await(5, TimeUnit.SECONDS));
        assertTrue(virtualThread.get());
    }

    @Test
    void executeConsumerTaskDiscardsOldestWhenQueueIsFull() throws InterruptedException {
        ManagedExecutor executor = ManagedExecutors.newDiscardOldestVirtualExecutor("rocketmq-test",
                "rocketmq-test-", 1, 1, 1, (thread, throwable) -> {
                });
        RocketmqSingleCollectImpl testCollect = new RocketmqSingleCollectImpl(executor);
        CountDownLatch firstStarted = new CountDownLatch(1);
        CountDownLatch releaseFirst = new CountDownLatch(1);
        CountDownLatch thirdStarted = new CountDownLatch(1);
        AtomicBoolean secondExecuted = new AtomicBoolean(false);
        try {
            testCollect.executeConsumerTask(() -> {
                firstStarted.countDown();
                try {
                    releaseFirst.await(5, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            });
            assertTrue(firstStarted.await(5, TimeUnit.SECONDS));

            testCollect.executeConsumerTask(() -> secondExecuted.set(true));
            testCollect.executeConsumerTask(thirdStarted::countDown);

            releaseFirst.countDown();
            assertTrue(thirdStarted.await(5, TimeUnit.SECONDS));
            assertFalse(secondExecuted.get());
        } finally {
            releaseFirst.countDown();
            testCollect.destroy();
        }
    }

    @Test
    void collectConsumerDataDoesNotWaitForSystemConsumerGroups() throws Exception {
        DefaultMQAdminExt mqAdminExt = mock(DefaultMQAdminExt.class);
        ClusterInfo clusterInfo = createSingleBrokerClusterInfo();
        SubscriptionGroupWrapper wrapper = createSubscriptionGroupWrapper(
                MixAll.TOOLS_CONSUMER_GROUP, "app-consumer-group");

        ConsumeStats consumeStats = new ConsumeStats();
        consumeStats.setConsumeTps(12.5);

        when(mqAdminExt.examineBrokerClusterInfo()).thenReturn(clusterInfo);
        when(mqAdminExt.getAllSubscriptionGroup("127.0.0.1:10911", 3000L)).thenReturn(wrapper);
        when(mqAdminExt.examineConsumeStats("app-consumer-group")).thenReturn(consumeStats);
        when(mqAdminExt.examineConsumerConnectionInfo("app-consumer-group")).thenReturn(null);

        RocketmqCollectData data = new RocketmqCollectData();
        assertTimeoutPreemptively(Duration.ofSeconds(5), () -> collect.collectConsumerData(mqAdminExt, data));

        assertEquals(1, data.getConsumerInfoList().size());
        assertEquals("app-consumer-group", data.getConsumerInfoList().get(0).getConsumerGroup());
        assertEquals(12.5, data.getConsumerInfoList().get(0).getConsumeTps());
        verify(mqAdminExt, never()).examineConsumeStats(MixAll.TOOLS_CONSUMER_GROUP);
        verify(mqAdminExt, never()).examineConsumerConnectionInfo(MixAll.TOOLS_CONSUMER_GROUP);
    }

    @Test
    void collectConsumerDataCompletesImmediatelyWhenOnlySystemGroupsExist() throws Exception {
        DefaultMQAdminExt mqAdminExt = mock(DefaultMQAdminExt.class);
        ClusterInfo clusterInfo = createSingleBrokerClusterInfo();
        SubscriptionGroupWrapper wrapper = createSubscriptionGroupWrapper(
                MixAll.TOOLS_CONSUMER_GROUP, MixAll.SELF_TEST_CONSUMER_GROUP);

        when(mqAdminExt.examineBrokerClusterInfo()).thenReturn(clusterInfo);
        when(mqAdminExt.getAllSubscriptionGroup("127.0.0.1:10911", 3000L)).thenReturn(wrapper);

        RocketmqCollectData data = new RocketmqCollectData();
        assertTimeoutPreemptively(Duration.ofSeconds(5), () -> collect.collectConsumerData(mqAdminExt, data));

        assertTrue(data.getConsumerInfoList().isEmpty());
        verify(mqAdminExt, never()).examineConsumeStats(anyString());
        verify(mqAdminExt, never()).examineConsumerConnectionInfo(anyString());
    }

    @Test
    void collectConsumerDataCountsDownWhenAsyncRpcThrows() throws Exception {
        DefaultMQAdminExt mqAdminExt = mock(DefaultMQAdminExt.class);
        ClusterInfo clusterInfo = createSingleBrokerClusterInfo();
        SubscriptionGroupWrapper wrapper = createSubscriptionGroupWrapper(
                MixAll.TOOLS_CONSUMER_GROUP, "failing-consumer-group");

        when(mqAdminExt.examineBrokerClusterInfo()).thenReturn(clusterInfo);
        when(mqAdminExt.getAllSubscriptionGroup("127.0.0.1:10911", 3000L)).thenReturn(wrapper);
        when(mqAdminExt.examineConsumeStats("failing-consumer-group"))
                .thenThrow(new RuntimeException("broker timeout"));
        when(mqAdminExt.examineConsumerConnectionInfo("failing-consumer-group"))
                .thenThrow(new RuntimeException("connection reset"));

        RocketmqCollectData data = new RocketmqCollectData();
        assertTimeoutPreemptively(Duration.ofSeconds(5), () -> collect.collectConsumerData(mqAdminExt, data));

        assertEquals(1, data.getConsumerInfoList().size());
        assertEquals("failing-consumer-group", data.getConsumerInfoList().get(0).getConsumerGroup());
        verify(mqAdminExt, never()).examineConsumeStats(MixAll.TOOLS_CONSUMER_GROUP);
    }

    private ClusterInfo createSingleBrokerClusterInfo() {
        ClusterInfo clusterInfo = new ClusterInfo();
        HashMap<String, BrokerData> brokerAddrTable = new HashMap<>();
        HashMap<Long, String> brokerAddrs = new HashMap<>();
        brokerAddrs.put(0L, "127.0.0.1:10911");
        BrokerData brokerData = new BrokerData("DefaultCluster", "broker-a", brokerAddrs);
        brokerAddrTable.put("broker-a", brokerData);
        clusterInfo.setBrokerAddrTable(brokerAddrTable);
        return clusterInfo;
    }

    private SubscriptionGroupWrapper createSubscriptionGroupWrapper(String... groups) {
        SubscriptionGroupWrapper wrapper = new SubscriptionGroupWrapper();
        ConcurrentHashMap<String, SubscriptionGroupConfig> groupTable = new ConcurrentHashMap<>();
        for (String group : groups) {
            groupTable.put(group, new SubscriptionGroupConfig());
        }
        wrapper.setSubscriptionGroupTable(groupTable);
        return wrapper;
    }

    @Test
    void fillBuilderShouldBuildOneRowPerConsumerWithAllFields() {
        RocketmqCollectData data = buildCollectData(3);
        // a consumer whose connection info is unavailable leaves these fields null
        data.getConsumerInfoList().get(1).setMessageModel(null);
        data.getConsumerInfoList().get(1).setConsumeType(null);

        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        collect.fillBuilder(data, builder, CONSUMER_FIELDS, "$.consumerInfoList.*");

        assertEquals(3, builder.getValuesCount());
        assertEquals(List.of("group-0", "2", "CLUSTERING", "PUSH", "1.5", "10"),
                builder.getValues(0).getColumnsList());
        assertEquals(List.of("group-1", "3", CommonConstants.NULL_VALUE, CommonConstants.NULL_VALUE, "2.5", "11"),
                builder.getValues(1).getColumnsList());
        assertEquals(List.of("group-2", "4", "CLUSTERING", "PUSH", "3.5", "12"),
                builder.getValues(2).getColumnsList());
    }

    @Test
    void fillBuilderShouldMatchPerFieldParsingResult() {
        RocketmqCollectData data = buildCollectData(50);
        data.getConsumerInfoList().get(7).setMessageModel(null);
        data.getClusterBrokerDataList().get(1).setVersion(null);

        assertRowsEqual(legacyFillBuilder(data, CONSUMER_FIELDS, "$.consumerInfoList.*"),
                fill(data, CONSUMER_FIELDS, "$.consumerInfoList.*"));
        assertRowsEqual(legacyFillBuilder(data, CLUSTER_FIELDS, "$.clusterBrokerDataList.*"),
                fill(data, CLUSTER_FIELDS, "$.clusterBrokerDataList.*"));
        List<String> withUnknownField = new ArrayList<>(CONSUMER_FIELDS);
        withUnknownField.add("unknownField");
        assertRowsEqual(legacyFillBuilder(data, withUnknownField, "$.consumerInfoList.*"),
                fill(data, withUnknownField, "$.consumerInfoList.*"));
    }

    @Test
    void fillBuilderShouldAddNoRowWhenNothingMatches() {
        RocketmqCollectData data = buildCollectData(0);

        assertEquals(0, fill(data, CONSUMER_FIELDS, "$.consumerInfoList.*").getValuesCount());
        assertEquals(0, fill(buildCollectData(2), CONSUMER_FIELDS, "").getValuesCount());
    }

    @Test
    void fillBuilderShouldSkipFieldPathsWhenNoRowsMatch() {
        List<String> invalidFields = List.of("bad.");

        assertEquals(0, fill(buildCollectData(0), invalidFields, "$.consumerInfoList.*").getValuesCount());
        assertThrows(InvalidPathException.class,
                () -> fill(buildCollectData(1), invalidFields, "$.consumerInfoList.*"));
    }

    @Test
    void fillBuilderShouldStayFastForManyConsumerGroups() {
        RocketmqCollectData data = buildCollectData(2000);

        CollectRep.MetricsData.Builder builder = assertTimeoutPreemptively(Duration.ofSeconds(5),
                () -> fill(data, CONSUMER_FIELDS, "$.consumerInfoList.*"));

        assertEquals(2000, builder.getValuesCount());
        assertEquals("group-1999", builder.getValues(1999).getColumns(0));
    }

    private CollectRep.MetricsData.Builder fill(RocketmqCollectData data, List<String> aliasFields,
                                                String parseScript) {
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        collect.fillBuilder(data, builder, aliasFields, parseScript);
        return builder;
    }

    private static void assertRowsEqual(List<List<String>> expected, CollectRep.MetricsData.Builder builder) {
        List<List<String>> actual = new ArrayList<>();
        for (CollectRep.ValueRow row : builder.getValuesList()) {
            actual.add(row.getColumnsList());
        }
        assertFalse(expected.isEmpty());
        assertEquals(expected, actual);
    }

    /**
     * the previous implementation, which parsed the snapshot once per row and field, kept as the reference result
     */
    private static List<List<String>> legacyFillBuilder(RocketmqCollectData data, List<String> aliasFields,
                                                        String parseScript) {
        String dataJson = JSONObject.toJSONString(data);
        List<Object> results = JsonPathParser.parseContentWithJsonPath(dataJson, parseScript);
        List<List<String>> rows = new ArrayList<>();
        for (int i = 0; i < results.size(); i++) {
            List<String> row = new ArrayList<>();
            for (String aliasField : aliasFields) {
                List<Object> valueList = JsonPathParser.parseContentWithJsonPath(dataJson, parseScript + aliasField);
                if (valueList != null && valueList.size() > i) {
                    Object value = valueList.get(i);
                    row.add(value == null ? CommonConstants.NULL_VALUE : String.valueOf(value));
                } else {
                    row.add(CommonConstants.NULL_VALUE);
                }
            }
            rows.add(row);
        }
        return rows;
    }

    private static RocketmqCollectData buildCollectData(int consumerCount) {
        RocketmqCollectData data = new RocketmqCollectData();
        List<RocketmqCollectData.ConsumerInfo> consumers = new ArrayList<>();
        for (int i = 0; i < consumerCount; i++) {
            RocketmqCollectData.ConsumerInfo consumer = new RocketmqCollectData.ConsumerInfo();
            consumer.setConsumerGroup("group-" + i);
            consumer.setClientQuantity(i + 2);
            consumer.setMessageModel("CLUSTERING");
            consumer.setConsumeType("PUSH");
            consumer.setConsumeTps(i + 1.5);
            consumer.setDiffTotal(i + 10L);
            consumers.add(consumer);
        }
        data.setConsumerInfoList(consumers);
        List<RocketmqCollectData.ClusterBrokerData> brokers = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            RocketmqCollectData.ClusterBrokerData broker = new RocketmqCollectData.ClusterBrokerData();
            broker.setBrokerId((long) i);
            broker.setAddress("127.0.0.1:1091" + i);
            broker.setVersion("V4_9_4");
            broker.setProducerMessageTps(i * 10.0);
            broker.setTodayProduceCount(i * 100L);
            brokers.add(broker);
        }
        data.setClusterBrokerDataList(brokers);
        data.setTopicInfoList(Collections.singletonList(Collections.singletonMap("topic-a", new ArrayList<>())));
        return data;
    }
}
