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

package org.apache.hertzbeat.collector.collect.imap;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.junit.jupiter.api.Assertions.assertTrue;
import java.time.Duration;
import java.util.List;
import org.apache.commons.net.imap.IMAPClient;
import org.apache.commons.net.imap.IMAPSClient;
import org.apache.hertzbeat.collector.collect.ScriptedServer;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.ImapProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockedConstruction;
import org.mockito.Mockito;
import org.mockito.junit.jupiter.MockitoExtension;

/**
 * Test case for {@link ImapCollectImpl}
 */
@ExtendWith(MockitoExtension.class)
public class ImapCollectImplTest {
    private Metrics metrics;
    private CollectRep.MetricsData.Builder builder;
    @Mock
    private ImapProtocol imapProtocol;
    @InjectMocks
    private ImapCollectImpl imapCollect;

    @BeforeEach
    void setUp() {
        imapProtocol = ImapProtocol.builder()
                .host("0.0.0.0")
                .port("993")
                .ssl("true")
                .email("test@test.email.com")
                .authorize("test")
                .folderName("testFolder")
                .timeout("6000")
                .build();
        metrics = new Metrics();
        metrics.setName("testMailboxInfo");
        metrics.setImap(imapProtocol);
        metrics.setAliasFields(List.of("responseTime", "testFolderTotalMessageCount", "testFolderRecentMessageCount", "testFolderUnseenMessageCount"));
        builder = CollectRep.MetricsData.newBuilder();
    }

    @Test
    void preCheck() {
        assertDoesNotThrow(() -> imapCollect.preCheck(metrics));
        assertThrows(NullPointerException.class, () -> imapCollect.preCheck(null));
        metrics.setImap(null);
        assertThrows(NullPointerException.class, () -> imapCollect.preCheck(null));
    }

    @Test
    void enableSslCollect() {
        String response = "* STATUS \"testFolder\" (MESSAGES 3 RECENT 2 UNSEEN 1)";
        MockedConstruction<IMAPSClient> mocked = Mockito.mockConstruction(IMAPSClient.class,
                (imapsClient, context) -> {
                    Mockito.doNothing().when(imapsClient).connect(Mockito.anyString(), Mockito.anyInt());
                    Mockito.doAnswer(invocationOnMock -> true).when(imapsClient).login(Mockito.anyString(), Mockito.anyString());
                    Mockito.doAnswer(invocationOnMock -> true).when(imapsClient).isConnected();
                    Mockito.when(imapsClient.sendCommand(Mockito.anyString())).thenReturn(0);
                    Mockito.when(imapsClient.getReplyString()).thenReturn(response);
                    Mockito.doAnswer(invocationOnMock -> true).when(imapsClient).logout();
                    Mockito.doNothing().when(imapsClient).disconnect();
                });

        imapCollect.preCheck(metrics);
        imapCollect.collect(builder, metrics);
        assertEquals(1, builder.getValuesCount());
        for (CollectRep.ValueRow valueRow : builder.getValuesList()) {
            assertNotNull(valueRow.getColumns(0));
            assertEquals("3", valueRow.getColumns(1));
            assertEquals("2", valueRow.getColumns(2));
            assertEquals("1", valueRow.getColumns(3));

        }
        mocked.close();
    }

    @Test
    void disableSslCollect() {
        metrics.getImap().setSsl("false");
        String response = "* STATUS \"testFolder\" (MESSAGES 3 RECENT 2 UNSEEN 1)";
        MockedConstruction<IMAPClient> mocked = Mockito.mockConstruction(IMAPClient.class,
                (imapClient, context) -> {
                    Mockito.doNothing().when(imapClient).connect(Mockito.anyString(), Mockito.anyInt());
                    Mockito.doAnswer(invocationOnMock -> true).when(imapClient).login(Mockito.anyString(), Mockito.anyString());
                    Mockito.doAnswer(invocationOnMock -> true).when(imapClient).isConnected();
                    Mockito.when(imapClient.sendCommand(Mockito.anyString())).thenReturn(0);
                    Mockito.when(imapClient.getReplyString()).thenReturn(response);
                    Mockito.doAnswer(invocationOnMock -> true).when(imapClient).logout();
                    Mockito.doNothing().when(imapClient).disconnect();
                });

        imapCollect.preCheck(metrics);
        imapCollect.collect(builder, metrics);
        assertEquals(1, builder.getValuesCount());
        for (CollectRep.ValueRow valueRow : builder.getValuesList()) {
            assertNotNull(valueRow.getColumns(0));
            assertEquals("3", valueRow.getColumns(1));
            assertEquals("2", valueRow.getColumns(2));
            assertEquals("1", valueRow.getColumns(3));

        }
        mocked.close();
    }

    @Test
    void supportProtocol() {
        assertEquals("imap", imapCollect.supportProtocol());
    }

    @ParameterizedTest
    @ValueSource(strings = {"false", "true"})
    void collectFailsWhenServerNeverSendsGreeting(String ssl) throws Exception {
        try (ScriptedServer server = new ScriptedServer(null)) {
            assertCollectFails(server, ssl, "timed out");
        }
    }

    @Test
    void collectFailsWhenServerStopsRespondingAfterGreeting() throws Exception {
        try (ScriptedServer server = new ScriptedServer("* OK ready")) {
            assertCollectFails(server, "false", "timed out");
        }
    }

    @Test
    void collectFailsWhenServerStopsRespondingAfterLogin() throws Exception {
        try (ScriptedServer server = new ScriptedServer("* OK ready", ScriptedServer.TAG + " OK")) {
            assertCollectFails(server, "false", "timed out");
        }
    }

    @Test
    void collectClosesConnectionWhenLoginIsRejected() throws Exception {
        try (ScriptedServer server = new ScriptedServer("* OK ready", ScriptedServer.TAG + " NO invalid password")) {
            assertCollectFails(server, "false", "authentication failed");
        }
    }

    private void assertCollectFails(ScriptedServer server, String ssl, String expectedMsg) throws Exception {
        ImapProtocol imap = metrics.getImap();
        imap.setHost(server.host());
        imap.setPort(server.port());
        imap.setSsl(ssl);
        imap.setTimeout("500");

        assertTimeoutPreemptively(Duration.ofSeconds(5), () -> imapCollect.collect(builder, metrics));

        assertEquals(CollectRep.Code.FAIL, builder.getCode());
        assertTrue(builder.getMsg().contains(expectedMsg), builder.getMsg());
        assertTrue(server.awaitClientClosed(), "the connection should be closed");
    }
}
