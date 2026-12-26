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

package org.apache.hertzbeat.collector.collect.basic.mqtt;

import org.apache.hertzbeat.collector.collect.AbstractCollectE2eTest;
import org.apache.hertzbeat.collector.collect.mqtt.MqttCollectImpl;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.MqttProtocol;
import org.apache.hertzbeat.common.entity.job.protocol.Protocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.awaitility.Awaitility;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.junit.jupiter.MockitoExtension;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.utility.DockerImageName;

import java.time.Duration;
import java.util.List;

/**
 * Integration test for the MQTT collector against a Mosquitto broker
 */
@ExtendWith(MockitoExtension.class)
public class MqttCollectE2eTest extends AbstractCollectE2eTest {

    private static final String MOSQUITTO_IMAGE = "eclipse-mosquitto:2.0.23";
    private static final int MQTT_PORT = 1883;
    private static final String CLIENT_ID = "hertzbeat-mqtt-e2e";

    private static GenericContainer<?> broker;

    private String timeout = "10000";

    @BeforeAll
    public static void startBroker() {
        broker = new GenericContainer<>(DockerImageName.parse(MOSQUITTO_IMAGE))
                .withCommand("mosquitto", "-c", "/mosquitto-no-auth.conf")
                .withExposedPorts(MQTT_PORT);
        broker.start();
    }

    @AfterAll
    public static void stopBroker() {
        if (broker != null) {
            broker.stop();
        }
    }

    @BeforeEach
    public void setUp() throws Exception {
        super.setUp();
        collect = new MqttCollectImpl();
    }

    @Override
    protected CollectRep.MetricsData.Builder collectMetrics(Metrics metricsDef) {
        metrics.setMqtt((MqttProtocol) buildProtocol(metricsDef));
        return collectMetricsData(metrics, metricsDef);
    }

    @Override
    protected Protocol buildProtocol(Metrics metricsDef) {
        return MqttProtocol.builder()
                .host(broker.getHost())
                .port(String.valueOf(broker.getMappedPort(MQTT_PORT)))
                .protocol("MQTT")
                .clientId(CLIENT_ID)
                .timeout(timeout)
                .keepalive("30")
                .topic("hertzbeat/e2e")
                .testMessage("hello")
                .build();
    }

    @Test
    public void testMqttMonitor() {
        Metrics summary = summaryMetrics();

        CollectRep.MetricsData metricsData = validateMetricsCollection(summary, summary.getName());

        Assertions.assertEquals(CollectRep.Code.SUCCESS, metricsData.getCode(), metricsData.getMsg());
        List<String> columns = metricsData.getValues().get(0).getColumnsList();
        Assertions.assertEquals("Subscription successful", columns.get(summary.getAliasFields().indexOf("canSubscribe")));
        Assertions.assertEquals("Message published successfully", columns.get(summary.getAliasFields().indexOf("canPublish")));
        Assertions.assertEquals("Unsubscription successful", columns.get(summary.getAliasFields().indexOf("canUnSubscribe")));
        assertNoClientThreadsLeft();
    }

    @Test
    public void testBrokerStopsResponding() {
        timeout = "1000";
        // a paused broker still accepts connections, but never answers CONNECT
        broker.getDockerClient().pauseContainerCmd(broker.getContainerId()).exec();
        try {
            CollectRep.MetricsData.Builder metricsData = collectMetrics(summaryMetrics());

            Assertions.assertEquals(CollectRep.Code.FAIL, metricsData.getCode(), metricsData.getMsg());
            assertNoClientThreadsLeft();
        } finally {
            broker.getDockerClient().unpauseContainerCmd(broker.getContainerId()).exec();
        }
    }

    private Metrics summaryMetrics() {
        return appService.getAppDefine("mqtt").getMetrics().get(0);
    }

    /**
     * The Paho client names its threads after the client id and keeps them for as long as its connection is open
     */
    private void assertNoClientThreadsLeft() {
        Awaitility.await().atMost(Duration.ofSeconds(10)).untilAsserted(() -> Assertions.assertEquals(List.of(),
                Thread.getAllStackTraces().keySet().stream()
                        .map(Thread::getName)
                        .filter(name -> name.contains(CLIENT_ID))
                        .toList(),
                "MQTT connection was left open"));
    }
}
