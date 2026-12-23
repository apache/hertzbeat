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

package org.apache.hertzbeat.collector.collect.smtp;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Duration;
import java.util.List;
import org.apache.hertzbeat.collector.collect.ScriptedServer;
import org.apache.hertzbeat.collector.dispatch.DispatchConstants;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.SmtpProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * Test case for {@link SmtpCollectImpl}
 */
public class SmtpCollectImplTest {
    private SmtpCollectImpl smtpCollect;
    private CollectRep.MetricsData.Builder builder;

    @BeforeEach
    void setup() {
        smtpCollect = new SmtpCollectImpl();
        builder = CollectRep.MetricsData.newBuilder();
    }

    @Test
    void preCheck() {
        // metrics is null
        assertThrows(IllegalArgumentException.class, () -> {
            smtpCollect.preCheck(null);
        });

        // stmp protocol is null
        assertThrows(IllegalArgumentException.class, () -> {
            smtpCollect.preCheck(new Metrics());
        });

        // everthing is ok
        assertDoesNotThrow(() -> {
            Metrics metrics = Metrics.builder()
                .smtp(new SmtpProtocol())
                .build();
            smtpCollect.preCheck(metrics);
        });
    }

    @Test
    void collect() {
        assertDoesNotThrow(() -> {
            Metrics metrics = Metrics.builder()
                .smtp(new SmtpProtocol())
                .build();
            smtpCollect.collect(builder, metrics);
            assertEquals(CollectRep.Code.FAIL, builder.getCode());
        });
    }

    @Test
    void supportProtocol() {
        assertEquals(DispatchConstants.PROTOCOL_SMTP, smtpCollect.supportProtocol());
    }

    @Test
    void collectFailsWhenServerNeverSendsGreeting() throws Exception {
        try (ScriptedServer server = new ScriptedServer(null)) {
            assertCollectTimesOut(server);
        }
    }

    @Test
    void collectFailsWhenServerStopsRespondingAfterGreeting() throws Exception {
        try (ScriptedServer server = new ScriptedServer("220 ready")) {
            assertCollectTimesOut(server);
        }
    }

    @Test
    void collectReturnsHeloResponse() throws Exception {
        try (ScriptedServer server = new ScriptedServer("220 ready", "250 hello")) {
            collectFrom(server);

            assertEquals(CollectRep.Code.SUCCESS, builder.getCode(), builder.getMsg());
            assertEquals(List.of("OK"), builder.getValues(0).getColumnsList());
            assertTrue(server.awaitClientClosed());
        }
    }

    private void assertCollectTimesOut(ScriptedServer server) throws Exception {
        collectFrom(server);

        assertEquals(CollectRep.Code.UN_CONNECTABLE, builder.getCode());
        assertTrue(builder.getMsg().contains("timed out"), builder.getMsg());
        assertTrue(server.awaitClientClosed(), "the connection should be closed");
    }

    private void collectFrom(ScriptedServer server) {
        SmtpProtocol smtp = SmtpProtocol.builder()
            .host(server.host())
            .port(server.port())
            .timeout("500")
            .email("test@example.com")
            .build();
        Metrics metrics = Metrics.builder().smtp(smtp).aliasFields(List.of("response")).build();
        assertTimeoutPreemptively(Duration.ofSeconds(5), () -> smtpCollect.collect(builder, metrics));
    }
}
