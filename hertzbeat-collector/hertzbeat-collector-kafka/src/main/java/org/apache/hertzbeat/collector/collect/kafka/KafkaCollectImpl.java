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

import lombok.extern.slf4j.Slf4j;

import org.apache.hertzbeat.collector.collect.AbstractCollect;
import org.apache.hertzbeat.collector.collect.common.cache.AbstractConnection;
import org.apache.hertzbeat.collector.collect.common.cache.CacheIdentifier;
import org.apache.hertzbeat.collector.collect.common.cache.GlobalConnectionCache;
import org.apache.hertzbeat.collector.collect.kafka.constants.InternalTopic;
import org.apache.hertzbeat.collector.collect.kafka.constants.SupportedCommand;
import org.apache.hertzbeat.collector.dispatch.DispatchConstants;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.KafkaProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.kafka.clients.admin.AdminClient;
import org.apache.kafka.clients.admin.AdminClientConfig;
import org.apache.kafka.clients.admin.ConsumerGroupListing;
import org.apache.kafka.clients.admin.DescribeTopicsResult;
import org.apache.kafka.clients.admin.KafkaAdminClient;
import org.apache.kafka.clients.admin.ListOffsetsResult;
import org.apache.kafka.clients.admin.ListTopicsOptions;
import org.apache.kafka.clients.admin.ListTopicsResult;
import org.apache.kafka.clients.admin.OffsetSpec;
import org.apache.kafka.clients.admin.TopicDescription;
import org.apache.kafka.clients.consumer.OffsetAndMetadata;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.TopicPartitionInfo;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Map.Entry;
import java.util.Optional;
import java.util.Properties;
import java.util.Set;
import java.util.StringJoiner;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.stream.Collectors;

@Slf4j
public class KafkaCollectImpl extends AbstractCollect {

    private final GlobalConnectionCache connectionCommonCache = GlobalConnectionCache.getInstance();

    /**
     * Collect the list of topics
     *
     * @param builder     The MetricsData builder
     * @param adminClient The AdminClient
     */
    private static void collectTopicList(CollectRep.MetricsData.Builder builder, AdminClient adminClient, Boolean monitorInternalTopic) throws InterruptedException, ExecutionException {
        ListTopicsOptions options = new ListTopicsOptions().listInternal(true);
        Set<String> topicNames = adminClient.listTopics(options).names().get();
        topicNames.forEach(topicName -> {
            if (filterInternalTopics(topicName, monitorInternalTopic)) {
                CollectRep.ValueRow valueRow = CollectRep.ValueRow.newBuilder().addColumn(topicName).build();
                builder.addValueRow(valueRow);
            }
        });
    }

    /**
     * Collect the description of each topic
     *
     * @param builder     The MetricsData builder
     * @param adminClient The AdminClient
     */
    private static void collectTopicDescribe(CollectRep.MetricsData.Builder builder, AdminClient adminClient, Boolean monitorInternalTopic) throws InterruptedException, ExecutionException {
        ListTopicsOptions options = new ListTopicsOptions();
        options.listInternal(true);
        ListTopicsResult listTopicsResult = adminClient.listTopics(options);
        Set<String> names = listTopicsResult.names().get();
        DescribeTopicsResult describeTopicsResult = adminClient.describeTopics(names);
        Map<String, TopicDescription> topicDescriptionMap = describeTopicsResult.all().get().entrySet().stream()
                .filter(entry -> filterInternalTopics(entry.getKey(), monitorInternalTopic))
                .collect(Collectors.toMap(Entry::getKey, Entry::getValue));
        topicDescriptionMap.forEach((key, value) -> {
            List<TopicPartitionInfo> listp = value.partitions();
            listp.forEach(info -> {
                CollectRep.ValueRow.Builder valueRowBuilder = CollectRep.ValueRow.newBuilder();
                valueRowBuilder.addColumn(value.name());
                valueRowBuilder.addColumn(String.valueOf(value.partitions().size()));
                valueRowBuilder.addColumn(String.valueOf(info.partition()));
                valueRowBuilder.addColumn(info.leader().host());
                valueRowBuilder.addColumn(String.valueOf(info.leader().port()));
                valueRowBuilder.addColumn(String.valueOf(info.replicas().size()));
                valueRowBuilder.addColumn(String.valueOf(info.replicas()));
                builder.addValueRow(valueRowBuilder.build());
            });
        });
    }

    private static void collectTopicConsumerGroups(CollectRep.MetricsData.Builder builder, AdminClient adminClient,
            Boolean monitorInternalTopic) throws InterruptedException, ExecutionException {
        // Keep the result empty if reading committed offsets fails for a later group.
        List<CollectRep.ValueRow> rows = new ArrayList<>();
        OffsetSpec latest = OffsetSpec.latest();
        for (ConsumerGroupListing group : adminClient.listConsumerGroups().all().get()) {
            String groupId = group.groupId();
            Map<TopicPartition, OffsetAndMetadata> offsets = adminClient.listConsumerGroupOffsets(groupId)
                    .partitionsToOffsetAndMetadata().get();
            Map<String, List<TopicPartition>> partitionsByTopic = new HashMap<>();
            Map<TopicPartition, OffsetSpec> request = new HashMap<>();
            offsets.forEach((partition, committed) -> {
                if (committed != null && filterInternalTopics(partition.topic(), monitorInternalTopic)) {
                    partitionsByTopic.computeIfAbsent(partition.topic(), key -> new ArrayList<>()).add(partition);
                    request.put(partition, latest);
                }
            });
            if (request.isEmpty()) {
                continue;
            }

            int memberCount;
            try {
                memberCount = adminClient.describeConsumerGroups(Collections.singletonList(groupId))
                        .describedGroups().get(groupId).get().members().size();
            } catch (ExecutionException e) {
                log.warn("Failed to describe consumer group {}: {}", groupId, e.getMessage());
                continue;
            }

            ListOffsetsResult latestOffsets = adminClient.listOffsets(request);
            for (var topic : partitionsByTopic.entrySet()) {
                try {
                    rows.add(getConsumerGroupMetrics(groupId, memberCount, topic, offsets, latestOffsets));
                } catch (ExecutionException e) {
                    log.warn("Failed to get offsets for group {} and topic {}: {}", groupId, topic.getKey(), e.getMessage());
                }
            }
        }
        rows.forEach(builder::addValueRow);
    }

    private static CollectRep.ValueRow getConsumerGroupMetrics(String groupId, int memberCount,
            Entry<String, List<TopicPartition>> topic, Map<TopicPartition, OffsetAndMetadata> offsets,
            ListOffsetsResult latestOffsets) throws ExecutionException, InterruptedException {
        long totalLag = 0L;
        StringJoiner partitionOffsets = new StringJoiner(",", "[", "]");
        for (TopicPartition partition : topic.getValue()) {
            long committed = offsets.get(partition).offset();
            // Resolve partitions individually so a failed lookup only affects its own topic.
            totalLag += latestOffsets.partitionResult(partition).get().offset() - committed;
            partitionOffsets.add(String.valueOf(committed));
        }
        return CollectRep.ValueRow.newBuilder()
                .addColumn(groupId)
                .addColumn(String.valueOf(memberCount))
                .addColumn(topic.getKey())
                .addColumn(partitionOffsets.toString())
                .addColumn(String.valueOf(totalLag))
                .build();
    }

    private static boolean filterInternalTopics(String topic, Boolean monitorInternalTopic) {
        if (monitorInternalTopic) {
            return true;
        } else {
            return !InternalTopic.isInternalTopic(topic);
        }
    }

    @Override
    public void preCheck(Metrics metrics) throws IllegalArgumentException {
        require(metrics != null, "Metrics cannot be null");
        KafkaProtocol kafkaProtocol = metrics.getKclient();

        // Ensure that metrics and kafkaProtocol are not null
        require(kafkaProtocol != null, "Kafka collect must have kafkaProtocol params");
        // Ensure that host and port are not empty
        requireHasText(kafkaProtocol.getHost(), "Kafka Protocol host is required.");
        requireHasText(kafkaProtocol.getPort(), "Kafka Protocol port is required.");
    }

    @Override
    public void collect(CollectRep.MetricsData.Builder builder, Metrics metrics) {
        try {
            KafkaProtocol kafkaProtocol = metrics.getKclient();
            String command = kafkaProtocol.getCommand();
            Boolean monitorInternalTopic = Boolean.valueOf(kafkaProtocol.getMonitorInternalTopic());
            boolean isKafkaCommand = SupportedCommand.isKafkaCommand(command);
            if (!isKafkaCommand) {
                log.error("Unsupported command: {}", command);
                builder.setCode(CollectRep.Code.FAIL);
                return;
            }

            // Create AdminClient with the provided host and port
            AdminClient adminClient = getAdminClient(kafkaProtocol);

            // Execute the appropriate collection method based on the command
            switch (SupportedCommand.fromCommand(command)) {
                case TOPIC_DESCRIBE:
                    collectTopicDescribe(builder, adminClient, monitorInternalTopic);
                    break;
                case TOPIC_LIST:
                    collectTopicList(builder, adminClient, monitorInternalTopic);
                    break;
                case TOPIC_OFFSET:
                    collectTopicOffset(builder, adminClient, monitorInternalTopic);
                    break;
                case CONSUMER_DETAIL:
                    collectTopicConsumerGroups(builder, adminClient, monitorInternalTopic);
                    break;
                default:
                    log.error("Unsupported command: {}", command);
                    break;
            }
        } catch (InterruptedException | ExecutionException e) {
            builder.setCode(CollectRep.Code.FAIL);
            builder.setMsg("Kafka collect error: " + e.getMessage());
            log.error("Kafka collect error", e);
        }
    }

    protected AdminClient getAdminClient(KafkaProtocol kafkaProtocol) {
        CacheIdentifier kafkaAdminClientIdentifier = CacheIdentifier.builder()
                .ip(kafkaProtocol.getHost()).port(kafkaProtocol.getPort())
                .build();
        Optional<AbstractConnection<?>> kafkaClientCache =
                connectionCommonCache.getCache(kafkaAdminClientIdentifier, true);
        if (kafkaClientCache.isPresent()) {
            KafkaConnect kafkaConnect = (KafkaConnect) kafkaClientCache.get();
            AdminClient adminClient = kafkaConnect.getConnection();
            if (adminClient != null) {
                return adminClient;
            }
            // Cached KafkaConnect is present but AdminClient is null, invalidate the cache
            connectionCommonCache.removeCache(kafkaAdminClientIdentifier);
        }
        // Cached AdminClient was not present or was invalid; create a new AdminClient
        Properties properties = new Properties();
        properties.put(AdminClientConfig.BOOTSTRAP_SERVERS_CONFIG,
                kafkaProtocol.getHost() + ":" + kafkaProtocol.getPort());
        AdminClient adminClient = KafkaAdminClient.create(properties);
        if (adminClient == null) {
            return null;
        }
        connectionCommonCache.addCache(kafkaAdminClientIdentifier, new KafkaConnect(adminClient));
        return adminClient;
    }


    /**
     * Collect the earliest and latest offsets for each topic
     *
     * @param builder The MetricsData builder
     * @param adminClient The AdminClient
     * @throws InterruptedException If the thread is interrupted
     * @throws ExecutionException If an error occurs during execution
     */
    private void collectTopicOffset(CollectRep.MetricsData.Builder builder, AdminClient adminClient,
            Boolean monitorInternalTopic) throws InterruptedException, ExecutionException {
        ListTopicsResult listTopicsResult = adminClient.listTopics(new ListTopicsOptions().listInternal(true));
        Set<String> topicNames = listTopicsResult.names().get();
        topicNames.forEach(topicName -> {
            if (filterInternalTopics(topicName, monitorInternalTopic)) {
                try {
                    Map<String, TopicDescription> map =
                            adminClient.describeTopics(Collections.singleton(topicName)).all()
                                    .get(3L, TimeUnit.SECONDS);
                    map.forEach((key, value) -> value.partitions()
                            .forEach(info -> extractedOffset(builder, adminClient, topicName, value, info)));
                } catch (TimeoutException | InterruptedException | ExecutionException e) {
                    log.warn("Topic {} get offset fail", topicName);
                }
            }
        });
    }

    private void extractedOffset(CollectRep.MetricsData.Builder builder, AdminClient adminClient, String name,
            TopicDescription value, TopicPartitionInfo info) {
        try {
            TopicPartition topicPartition = new TopicPartition(value.name(), info.partition());
            long earliestOffset = getEarliestOffset(adminClient, topicPartition);
            long latestOffset = getLatestOffset(adminClient, topicPartition);
            CollectRep.ValueRow.Builder valueRowBuilder = CollectRep.ValueRow.newBuilder();
            valueRowBuilder.addColumn(value.name());
            valueRowBuilder.addColumn(String.valueOf(info.partition()));
            valueRowBuilder.addColumn(String.valueOf(earliestOffset));
            valueRowBuilder.addColumn(String.valueOf(latestOffset));
            builder.addValueRow(valueRowBuilder.build());
        } catch (TimeoutException | InterruptedException | ExecutionException e) {
            log.warn("Topic {} get offset fail", name);
        }
    }

    /**
     * Get the earliest offset for a given topic partition
     *
     * @param adminClient The AdminClient
     * @param topicPartition The TopicPartition
     * @return The earliest offset
     */
    private long getEarliestOffset(AdminClient adminClient, TopicPartition topicPartition)
            throws InterruptedException, ExecutionException, TimeoutException {
        return adminClient
                .listOffsets(Collections.singletonMap(topicPartition, OffsetSpec.earliest()))
                .all()
                .get(3L, TimeUnit.SECONDS)
                .get(topicPartition)
                .offset();
    }

    /**
     * Get the latest offset for a given topic partition
     *
     * @param adminClient The AdminClient
     * @param topicPartition The TopicPartition
     * @return The latest offset
     */
    private long getLatestOffset(AdminClient adminClient, TopicPartition topicPartition)
            throws InterruptedException, ExecutionException, TimeoutException {
        return adminClient
                .listOffsets(Collections.singletonMap(topicPartition, OffsetSpec.latest()))
                .all()
                .get(3L, TimeUnit.SECONDS)
                .get(topicPartition)
                .offset();
    }

    @Override
    public String supportProtocol() {
        return DispatchConstants.PROTOCOL_KAFKA;
    }

    private static void require(boolean expression, String message) {
        if (!expression) {
            throw new IllegalArgumentException(message);
        }
    }

    private static void requireHasText(String value, String message) {
        require(value != null && !value.trim().isEmpty(), message);
    }
}
