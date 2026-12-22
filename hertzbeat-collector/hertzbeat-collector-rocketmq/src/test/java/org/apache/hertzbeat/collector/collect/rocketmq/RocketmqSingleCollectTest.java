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
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.HashMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.apache.hertzbeat.collector.dispatch.DispatchConstants;
import org.apache.hertzbeat.common.concurrent.ManagedExecutor;
import org.apache.hertzbeat.common.concurrent.ManagedExecutors;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.RocketmqProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.rocketmq.common.MixAll;
import org.apache.rocketmq.common.admin.ConsumeStats;
import org.apache.rocketmq.common.protocol.body.ClusterInfo;
import org.apache.rocketmq.common.protocol.body.SubscriptionGroupWrapper;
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
}
