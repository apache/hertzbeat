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

package org.apache.hertzbeat.collector.collect.kafka;

import org.apache.hertzbeat.collector.collect.kafka.constants.SupportedCommand;
import org.apache.hertzbeat.collector.dispatch.DispatchConstants;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.KafkaProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.kafka.clients.admin.AdminClient;
import org.apache.kafka.clients.admin.ConsumerGroupDescription;
import org.apache.kafka.clients.admin.ConsumerGroupListing;
import org.apache.kafka.clients.admin.DescribeConsumerGroupsResult;
import org.apache.kafka.clients.admin.ListConsumerGroupOffsetsResult;
import org.apache.kafka.clients.admin.ListConsumerGroupsResult;
import org.apache.kafka.clients.admin.ListOffsetsResult;
import org.apache.kafka.clients.admin.ListOffsetsResult.ListOffsetsResultInfo;
import org.apache.kafka.clients.admin.ListTopicsOptions;
import org.apache.kafka.clients.admin.ListTopicsResult;
import org.apache.kafka.clients.admin.MemberDescription;
import org.apache.kafka.clients.admin.OffsetSpec;
import org.apache.kafka.clients.consumer.OffsetAndMetadata;
import org.apache.kafka.common.KafkaFuture;
import org.apache.kafka.common.TopicPartition;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.Mockito;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Test case for {@link KafkaCollectImpl}
 */
@ExtendWith(MockitoExtension.class)
public class KafkaCollectTest {

    private static final String HOST = "127.0.0.1";
    private static final String PORT = "9092";

    private static final TopicPartition ORDERS_0 = new TopicPartition("orders", 0);
    private static final TopicPartition ORDERS_1 = new TopicPartition("orders", 1);
    private static final TopicPartition PAYMENTS_0 = new TopicPartition("payments", 0);

    private KafkaCollectImpl collect;

    @Mock
    private AdminClient adminClient;

    @BeforeEach
    public void setUp() throws Exception {
        collect = new KafkaCollectImpl(){
            @Override
            protected AdminClient getAdminClient(KafkaProtocol protocol) {
                return adminClient;
            }
        };
    }

    @Test
    void preCheck() {
        // metrics is null
        assertThrows(IllegalArgumentException.class, () -> {
            collect.preCheck(null);
        });

        // kafka is null
        assertThrows(IllegalArgumentException.class, () -> {
            collect.preCheck(Metrics.builder().build());
        });

        KafkaProtocol kafka = new KafkaProtocol();
        Metrics metric = Metrics.builder().kclient(kafka).build();
        // kafka srv host is null
        assertThrows(IllegalArgumentException.class, () -> {
            collect.preCheck(metric);
        });
        // kafka port is null
        assertThrows(IllegalArgumentException.class, () -> {
            kafka.setHost(HOST);
            collect.preCheck(metric);
        });
        // no exception throw
        assertDoesNotThrow(() -> {
            kafka.setPort(PORT);
            collect.preCheck(metric);
        });
    }

    @Test
    void testCollect() throws Exception {
        Set<String> topicSet = new HashSet<>();
        topicSet.add("test-topic");

        ListTopicsResult listTopicsResult = Mockito.mock(ListTopicsResult.class);
        KafkaFuture<Set<String>> future = Mockito.mock(KafkaFuture.class);

        Mockito.when(adminClient.listTopics(Mockito.any(ListTopicsOptions.class))).thenReturn(listTopicsResult);
        Mockito.when(listTopicsResult.names()).thenReturn(future);
        Mockito.when(future.get()).thenReturn(topicSet);

        KafkaProtocol kafka = KafkaProtocol.builder()
                .host(HOST)
                .port(PORT)
                .build();

        Metrics metrics = Metrics.builder()
                .kclient(kafka)
                .build();

        // test if not kafka command
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        collect.collect(builder, metrics);
        assertEquals(CollectRep.Code.FAIL, builder.getCode());

        //test kafka command
        kafka.setCommand(SupportedCommand.TOPIC_LIST.getCommand());
        builder.setCode(CollectRep.Code.forNumber(6));
        collect.collect(builder, metrics);

        assertEquals(CollectRep.Code.SUCCESS, builder.getCode());
        assertEquals(1, builder.getValuesList().size());
        assertEquals("test-topic", builder.getValues(0).getColumns(0));
        Mockito.verify(adminClient).listTopics(Mockito.any(ListTopicsOptions.class));
    }

    @Test
    void collectConsumerDetailBatchesVisiblePartitionsPerGroup() {
        Map<TopicPartition, OffsetAndMetadata> offsets = new LinkedHashMap<>();
        offsets.put(ORDERS_1, new OffsetAndMetadata(12));
        offsets.put(PAYMENTS_0, new OffsetAndMetadata(4));
        offsets.put(ORDERS_0, new OffsetAndMetadata(7));
        offsets.put(new TopicPartition("__consumer_offsets", 0), new OffsetAndMetadata(1));
        mockGroupOffsets(offsets);
        mockGroupDescription();
        mockLatestOffsets(Map.of(ORDERS_0, latest(10), ORDERS_1, latest(20), PAYMENTS_0, latest(9)));

        CollectRep.MetricsData.Builder result = collectConsumerDetail();

        assertEquals(CollectRep.Code.SUCCESS, result.getCode());
        assertEquals(2, result.getValuesCount());
        assertEquals(Set.of(List.of("group", "1", "orders", "[12,7]", "11"),
                        List.of("group", "1", "payments", "[4]", "5")),
                result.getValuesList().stream().map(CollectRep.ValueRow::getColumnsList).collect(Collectors.toSet()));
        Mockito.verify(adminClient).listConsumerGroupOffsets("group");
        Mockito.verify(adminClient).describeConsumerGroups(List.of("group"));
        ArgumentCaptor<Map<TopicPartition, OffsetSpec>> request = ArgumentCaptor.captor();
        Mockito.verify(adminClient).listOffsets(request.capture());
        assertEquals(Set.of(ORDERS_0, ORDERS_1, PAYMENTS_0), request.getValue().keySet());
        assertTrue(request.getValue().values().stream().allMatch(OffsetSpec.LatestSpec.class::isInstance));
    }

    @Test
    void collectConsumerDetailSkipsOnlyTopicsWithFailedPartitions() {
        mockGroupOffsets(Map.of(ORDERS_0, new OffsetAndMetadata(7), ORDERS_1, new OffsetAndMetadata(12),
                PAYMENTS_0, new OffsetAndMetadata(4)));
        mockGroupDescription();
        KafkaFuture<ListOffsetsResultInfo> failed = latest(0).thenApply(ignored -> {
            throw new IllegalStateException("Partition unavailable");
        });
        mockLatestOffsets(Map.of(ORDERS_0, latest(10), ORDERS_1, failed, PAYMENTS_0, latest(9)));

        CollectRep.MetricsData.Builder result = collectConsumerDetail();

        assertEquals(CollectRep.Code.SUCCESS, result.getCode());
        assertEquals(1, result.getValuesCount());
        assertEquals(List.of("group", "1", "payments", "[4]", "5"), result.getValues(0).getColumnsList());
    }

    @Test
    void collectConsumerDetailSkipsGroupsWithoutVisibleOffsets() {
        Map<TopicPartition, OffsetAndMetadata> offsets = new LinkedHashMap<>();
        offsets.put(new TopicPartition("__consumer_offsets", 0), new OffsetAndMetadata(1));
        offsets.put(ORDERS_0, null);
        mockGroupOffsets(offsets);

        CollectRep.MetricsData.Builder result = collectConsumerDetail();

        assertEquals(CollectRep.Code.SUCCESS, result.getCode());
        assertEquals(0, result.getValuesCount());
        Mockito.verify(adminClient, Mockito.never()).describeConsumerGroups(Mockito.anyCollection());
        Mockito.verify(adminClient, Mockito.never()).listOffsets(Mockito.anyMap());
    }

    private void mockGroupOffsets(Map<TopicPartition, OffsetAndMetadata> offsets) {
        ListConsumerGroupsResult groups = Mockito.mock(ListConsumerGroupsResult.class);
        Mockito.when(adminClient.listConsumerGroups()).thenReturn(groups);
        Mockito.when(groups.all()).thenReturn(KafkaFuture.completedFuture(
                List.of(new ConsumerGroupListing("group", false))));
        ListConsumerGroupOffsetsResult result = Mockito.mock(ListConsumerGroupOffsetsResult.class);
        Mockito.when(adminClient.listConsumerGroupOffsets("group")).thenReturn(result);
        Mockito.when(result.partitionsToOffsetAndMetadata()).thenReturn(KafkaFuture.completedFuture(offsets));
    }

    private void mockGroupDescription() {
        ConsumerGroupDescription description = Mockito.mock(ConsumerGroupDescription.class);
        MemberDescription member = Mockito.mock(MemberDescription.class);
        Mockito.when(description.members()).thenReturn(List.of(member));
        Mockito.when(adminClient.describeConsumerGroups(List.of("group"))).thenReturn(
                new DescribeConsumerGroupsResult(Map.of("group", KafkaFuture.completedFuture(description))));
    }

    private void mockLatestOffsets(Map<TopicPartition, KafkaFuture<ListOffsetsResultInfo>> latestOffsets) {
        Mockito.when(adminClient.listOffsets(Mockito.anyMap())).thenAnswer(invocation -> {
            Map<TopicPartition, OffsetSpec> request = invocation.getArgument(0);
            return new ListOffsetsResult(request.keySet().stream()
                    .collect(Collectors.toMap(partition -> partition, latestOffsets::get)));
        });
    }

    private static KafkaFuture<ListOffsetsResultInfo> latest(long offset) {
        return KafkaFuture.completedFuture(new ListOffsetsResultInfo(offset, 0L, Optional.empty()));
    }

    private CollectRep.MetricsData.Builder collectConsumerDetail() {
        KafkaProtocol kafka = KafkaProtocol.builder().host(HOST).port(PORT)
                .command(SupportedCommand.CONSUMER_DETAIL.getCommand()).build();
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        collect.collect(builder, Metrics.builder().kclient(kafka).build());
        return builder;
    }

    @Test
    void supportProtocol() {
        assertEquals(DispatchConstants.PROTOCOL_KAFKA, collect.supportProtocol());
    }
}
