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

package org.apache.hertzbeat.collector.collect.mqtt;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.collector.dispatch.DispatchConstants;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.MqttProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * Test case for {@link MqttCollectImpl}
 */
class MqttCollectTest {
    private MqttCollectImpl mqttCollect;
    private Metrics metrics;
    private MqttProtocol.MqttProtocolBuilder mqttBuilder;

    @BeforeEach
    void setup() {
        mqttCollect = new MqttCollectImpl();
        metrics = new Metrics();

        // Initialize base MQTT parameters for test cases
        mqttBuilder = MqttProtocol.builder()
                .host("example.com")
                .port("1883")
                .protocol("mqtt")
                .timeout("5000")
                .keepalive("60");
    }

    // Region: preCheck validation tests

    @Test
    // Verify preCheck throws exception when host is missing
    void preCheckShouldThrowWhenHostMissing() {
        metrics.setMqtt(mqttBuilder.host("").build());
        assertThrows(IllegalArgumentException.class, () -> mqttCollect.preCheck(metrics));
    }

    @Test
    // Verify preCheck throws exception when port is missing
    void preCheckShouldThrowWhenPortMissing() {
        metrics.setMqtt(mqttBuilder.port("").build());
        assertThrows(IllegalArgumentException.class, () -> mqttCollect.preCheck(metrics));
    }

    @Test
    // Verify preCheck throws exception when MQTTS mutual auth is enabled but CA cert is missing
    void preCheckShouldThrowWhenMqttsMutualAuthMissingCerts() {
        metrics.setMqtt(mqttBuilder
                .protocol("mqtts")
                .enableMutualAuth("true")
                .caCert("")
                .clientCert("client.crt")
                .clientKey("client.key")
                .build());
        assertThrows(IllegalArgumentException.class, () -> mqttCollect.preCheck(metrics));
    }

    @Test
    // Verify preCheck succeeds with valid standard MQTT parameters
    void preCheckShouldSucceedWithValidMqttParams() {
        metrics.setMqtt(mqttBuilder.build());
        assertDoesNotThrow(() -> mqttCollect.preCheck(metrics));
    }

    @Test
    // Verify preCheck succeeds with valid MQTTS parameters including mutual authentication
    void preCheckShouldSucceedWithValidMqttsMutualAuth() {
        metrics.setMqtt(mqttBuilder
                .protocol("mqtts")
                .enableMutualAuth("true")
                .caCert("ca.pem")
                .clientCert("client.crt")
                .clientKey("client.key")
                .build());
        assertDoesNotThrow(() -> mqttCollect.preCheck(metrics));
    }
    // End region

    @Test
    // Verify supportProtocol method returns correct MQTT constant
    void supportProtocolShouldReturnMqttConstant() {
        assertEquals(DispatchConstants.PROTOCOL_MQTT, mqttCollect.supportProtocol());
    }

    @Test
    // A broker that accepts the connection but never answers CONNECT must not keep the socket open
    void collectShouldCloseConnectionWhenBrokerNeverAnswers() throws Exception {
        assertConnectionClosed(new byte[0], CollectRep.Code.FAIL);
    }

    @Test
    // CONNACK return code 5: not authorized
    void collectShouldCloseConnectionWhenBrokerRejectsLogin() throws Exception {
        assertConnectionClosed(new byte[] {0x20, 0x02, 0x00, 0x05}, CollectRep.Code.FAIL);
    }

    @Test
    void collectShouldCloseConnectionAfterSuccess() throws Exception {
        assertConnectionClosed(new byte[] {0x20, 0x02, 0x00, 0x00}, CollectRep.Code.SUCCESS);
    }

    /**
     * Collect once from a local broker that sends the given reply to CONNECT, then check that
     * the client has closed its connection by the time collect returns, or shortly after.
     */
    private void assertConnectionClosed(byte[] connectReply, CollectRep.Code expectedCode) throws Exception {
        try (ServerSocket server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            CompletableFuture<Void> closedByClient = CompletableFuture.runAsync(() -> serveOnce(server, connectReply));
            metrics.setAliasFields(List.of("responseTime", "canSubscribe"));
            metrics.setMqtt(mqttBuilder
                    .host(server.getInetAddress().getHostAddress())
                    .port(String.valueOf(server.getLocalPort()))
                    .protocol("MQTT")
                    .clientId("hertzbeat-test")
                    .timeout("1000")
                    .build());
            CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();

            mqttCollect.collect(builder, metrics);

            assertEquals(expectedCode, builder.getCode(), builder.getMsg());
            assertDoesNotThrow(() -> closedByClient.get(5, TimeUnit.SECONDS), "connection was left open");
        }
    }

    private static void serveOnce(ServerSocket server, byte[] connectReply) {
        try (Socket socket = server.accept()) {
            InputStream in = socket.getInputStream();
            byte[] buffer = new byte[256];
            int read = in.read(buffer);
            socket.getOutputStream().write(connectReply);
            while (read != -1) {
                read = in.read(buffer);
            }
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
