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
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.KafkaProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.kafka.clients.admin.AdminClient;
import org.apache.kafka.clients.admin.KafkaAdminClient;
import org.apache.kafka.clients.admin.NewTopic;
import org.apache.kafka.clients.consumer.OffsetAndMetadata;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.StringSerializer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.KafkaContainer;
import org.testcontainers.containers.Network;
import org.testcontainers.containers.output.Slf4jLogConsumer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.lifecycle.Startables;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.utility.DockerLoggerFactory;

import java.time.Duration;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.stream.Stream;

/**
 * KafkaCollectE2E
 */
@Slf4j
public class KafkaCollectE2eTest {

    private static final String ZOOKEEPER_IMAGE_NAME = "zookeeper:3.8.4";
    private static final String ZOOKEEPER_NAME = "zookeeper";
    private static final Integer ZOOKEEPER_PORT = 2181;
    private static final String KAFKA_IMAGE_NAME = "confluentinc/cp-kafka:7.4.7";
    private static final String KAFKA_NAME = "kafka";
    private static GenericContainer<?> zookeeperContainer;
    private static KafkaContainer kafkaContainer;
    private Metrics metrics;
    private KafkaCollectImpl kafkaCollect;
    private CollectRep.MetricsData.Builder builder;

    @AfterAll
    public static void tearDown() {
        try {
            if (kafkaContainer != null) {
                kafkaContainer.stop();
            }
        } finally {
            if (zookeeperContainer != null) {
                zookeeperContainer.stop();
            }
        }
    }

    @BeforeEach
    public void setUp() {
        kafkaCollect = new KafkaCollectImpl();
        metrics = new Metrics();
        Network.NetworkImpl network = Network.builder().build();
        zookeeperContainer = new GenericContainer<>(DockerImageName.parse(ZOOKEEPER_IMAGE_NAME))
                .withExposedPorts(ZOOKEEPER_PORT)
                .withNetwork(network)
                .withNetworkAliases(ZOOKEEPER_NAME)
                .waitingFor(Wait.forListeningPort())
                .withStartupTimeout(Duration.ofSeconds(120));
        zookeeperContainer.setPortBindings(Collections.singletonList(ZOOKEEPER_PORT + ":" + ZOOKEEPER_PORT));

        Startables.deepStart(Stream.of(zookeeperContainer)).join();

        kafkaContainer = new KafkaContainer(DockerImageName.parse(KAFKA_IMAGE_NAME))
                .withExternalZookeeper(ZOOKEEPER_NAME + ":2181")
                .withNetwork(network)
                .withNetworkAliases(KAFKA_NAME)
                .withLogConsumer(
                        new Slf4jLogConsumer(
                                DockerLoggerFactory.getLogger(KAFKA_IMAGE_NAME)))
                .withStartupTimeout(Duration.ofSeconds(120));
        Startables.deepStart(Stream.of(kafkaContainer)).join();
    }

    @Test
    public void testKafkaCollect() throws ExecutionException, InterruptedException, TimeoutException {

        Assertions.assertTrue(zookeeperContainer.isRunning(), "Zookeeper container should be running");
        Assertions.assertTrue(kafkaContainer.isRunning(), "Kafka container should be running");

        String topicName = "test-topic";

        String bootstrapServers = kafkaContainer.getBootstrapServers().replace("PLAINTEXT://", "");
        KafkaProtocol kafkaProtocol = new KafkaProtocol();
        kafkaProtocol.setHost(bootstrapServers.split(":")[0]);
        kafkaProtocol.setPort(bootstrapServers.split(":")[1]);
        kafkaProtocol.setCommand("topic-list");
        metrics.setKclient(kafkaProtocol);
        log.info("bootstrapServers: {}", bootstrapServers);

        // Create Topic
        Properties properties = new Properties();
        properties.put("bootstrap.servers", bootstrapServers);
        int numPartitions = 2;
        short replicationFactor = 1;
        try (AdminClient adminClient = KafkaAdminClient.create(properties);
                KafkaProducer<String, String> producer = new KafkaProducer<>(properties,
                        new StringSerializer(), new StringSerializer())) {
            NewTopic newTopic = new NewTopic(topicName, numPartitions, replicationFactor);
            adminClient.createTopics(Collections.singletonList(newTopic)).all().get(60, TimeUnit.SECONDS);

            // End offsets are 1 and 2. Each group commits the same offset on both partitions.
            for (int partition : List.of(0, 1, 1)) {
                producer.send(new ProducerRecord<>(topicName, partition, null, "event")).get(60, TimeUnit.SECONDS);
            }
            for (int offset = 0; offset < 2; offset++) {
                OffsetAndMetadata committed = new OffsetAndMetadata(offset);
                adminClient.alterConsumerGroupOffsets("group-" + offset, Map.of(
                        new TopicPartition(topicName, 0), committed,
                        new TopicPartition(topicName, 1), committed)).all().get(60, TimeUnit.SECONDS);
            }
        }

        // Verify the information of topic list monitoring
        builder = CollectRep.MetricsData.newBuilder();
        kafkaCollect.collect(builder, metrics);
        Assertions.assertTrue(builder.getValuesList().stream()
                .anyMatch(valueRow -> valueRow.getColumns(0).equals(topicName)));

        // Verify the information monitored by topic description
        builder = CollectRep.MetricsData.newBuilder();
        kafkaProtocol.setCommand("topic-describe");
        kafkaCollect.collect(builder, metrics);
        List<CollectRep.ValueRow> topicDescribeList = builder.getValuesList();
        CollectRep.ValueRow firstRow = topicDescribeList.stream()
                .filter(row -> topicName.equals(row.getColumns(0)) && "0".equals(row.getColumns(2)))
                .findFirst().orElseThrow();
        Assertions.assertAll(
                () -> Assertions.assertEquals(topicName, firstRow.getColumns(0)),
                () -> Assertions.assertEquals(String.valueOf(numPartitions), firstRow.getColumns(1)),
                () -> Assertions.assertEquals("0", firstRow.getColumns(2)),
                () -> Assertions.assertEquals(kafkaProtocol.getHost(), firstRow.getColumns(3)),
                () -> Assertions.assertEquals(kafkaProtocol.getPort(), firstRow.getColumns(4)),
                () -> Assertions.assertEquals(String.valueOf(replicationFactor), firstRow.getColumns(5))
        );

        builder = CollectRep.MetricsData.newBuilder();
        kafkaProtocol.setCommand("consumer-detail");
        kafkaCollect.collect(builder, metrics);
        List<List<String>> rows = builder.getValuesList().stream().map(CollectRep.ValueRow::getColumnsList).toList();
        Assertions.assertEquals(CollectRep.Code.SUCCESS, builder.getCode());
        Assertions.assertEquals(2, rows.size());
        Assertions.assertEquals(Set.of(
                List.of("group-0", "0", topicName, "[0,0]", "3"),
                List.of("group-1", "0", topicName, "[1,1]", "1")), Set.copyOf(rows));
    }
}
