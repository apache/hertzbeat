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

package org.apache.hertzbeat.collector.collect.ftp;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.junit.jupiter.api.Assertions.assertTrue;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import org.apache.commons.net.ftp.FTPClient;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.FtpProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.sshd.client.keyverifier.AcceptAllServerKeyVerifier;
import org.apache.sshd.client.keyverifier.ServerKeyVerifier;
import org.apache.sshd.client.session.ClientSession;
import org.apache.sshd.common.config.keys.KeyUtils;
import org.apache.sshd.common.digest.BuiltinDigests;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.MockedConstruction;
import org.mockito.Mockito;
import org.mockito.junit.jupiter.MockitoExtension;

/**
 * Test case for {@link FtpCollectImpl}
 */
@ExtendWith(MockitoExtension.class)
class FtpCollectImplTest {

    @InjectMocks
    private FtpCollectImpl ftpCollectImpl;

    @Test
    void testPreCheck() {
        FtpProtocol ftpProtocol = FtpProtocol.builder()
                .host("127.0.0.1")
                .username("admin")
                .password("123456")
                .port("21")
                .direction("/")
                .build();

        List<String> aliasField = new ArrayList<>();
        aliasField.add("isActive");
        aliasField.add("responseTime");
        Metrics metrics = new Metrics();
        metrics.setName("server");
        metrics.setFtp(ftpProtocol);
        metrics.setAliasFields(aliasField);
        assertThrows(IllegalArgumentException.class, () -> ftpCollectImpl.preCheck(metrics));

    }

    @Test
    void testCollect() throws IOException {
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        FtpProtocol ftpProtocol = FtpProtocol.builder()
                .host("127.0.0.1")
                .username("admin")
                .password("123456")
                .port("21")
                .timeout("3000")
                .direction("/")
                .build();

        boolean isActive = false;
        MockedConstruction<FTPClient> mocked = Mockito.mockConstruction(FTPClient.class,
                (ftpClient, context) -> {
                    Mockito.doNothing().when(ftpClient).connect(ftpProtocol.getHost(),
                            Integer.parseInt(ftpProtocol.getPort()));

                    Mockito.doAnswer(invocationOnMock -> true).when(ftpClient)
                            .login(ftpProtocol.getUsername(), ftpProtocol.getPassword());
                    Mockito.when(ftpClient.changeWorkingDirectory(ftpProtocol.getDirection())).thenReturn(isActive);
                    Mockito.doNothing().when(ftpClient).disconnect();
                });


        List<String> aliasField = new ArrayList<>();
        aliasField.add("isActive");
        aliasField.add("responseTime");
        Metrics metrics = new Metrics();
        metrics.setFtp(ftpProtocol);
        metrics.setAliasFields(aliasField);
        ftpCollectImpl.preCheck(metrics);
        ftpCollectImpl.collect(builder, metrics);
        assertEquals(builder.getValuesCount(), 1);
        for (CollectRep.ValueRow valueRow : builder.getValuesList()) {
            assertEquals(Boolean.toString(isActive), valueRow.getColumns(0));
            assertNotNull(valueRow.getColumns(1));
        }
        mocked.close();

    }

    @Test
    void testAnonymousCollect() throws IOException {
        CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
        FtpProtocol ftpProtocol = FtpProtocol.builder()
                .host("127.0.0.1")
                .port("21")
                .timeout("3000")
                .direction("/")
                .build();

        boolean isActive = true;
        MockedConstruction<FTPClient> mocked = Mockito.mockConstruction(FTPClient.class,
                (ftpClient, context) -> {
                    Mockito.doNothing().when(ftpClient).connect(ftpProtocol.getHost(),
                            Integer.parseInt(ftpProtocol.getPort()));
                    Mockito.doAnswer(invocationOnMock -> true).when(ftpClient).login("anonymous", "password");
                    Mockito.when(ftpClient.changeWorkingDirectory(ftpProtocol.getDirection())).thenReturn(isActive);
                    Mockito.doNothing().when(ftpClient).disconnect();
                });

        List<String> aliasField = new ArrayList<>();
        aliasField.add("isActive");
        aliasField.add("responseTime");
        Metrics metrics = new Metrics();
        metrics.setFtp(ftpProtocol);
        metrics.setAliasFields(aliasField);

        ftpCollectImpl.collect(builder, metrics);
        assertEquals(builder.getValuesCount(), 1);
        for (CollectRep.ValueRow valueRow : builder.getValuesList()) {
            assertEquals(Boolean.toString(isActive), valueRow.getColumns(0));
            assertNotNull(valueRow.getColumns(1));
        }
        mocked.close();

    }

    /**
     * The server stops answering before the greeting (0), or after the USER (1), PASS (2) or CWD (3) command
     */
    @ParameterizedTest
    @ValueSource(ints = {0, 1, 2, 3})
    void testCollectFailsWhenServerStopsResponding(int replies) throws Exception {
        CollectRep.MetricsData.Builder builder = collectFromLocalServer(replies);

        assertEquals(CollectRep.Code.UN_CONNECTABLE, builder.getCode());
        assertEquals(0, builder.getValuesCount());
    }

    @Test
    void testCollectFromRespondingServer() throws Exception {
        CollectRep.MetricsData.Builder builder = collectFromLocalServer(4);

        assertEquals(CollectRep.Code.SUCCESS, builder.getCode(), builder.getMsg());
        assertEquals("true", builder.getValuesList().get(0).getColumns(0));
    }

    @Test
    void serverKeyVerifierSupportsHostKeyRotationWindow() throws Exception {
        var currentKey = generateEcPublicKey();
        var nextKey = generateEcPublicKey();
        var unrelatedKey = generateEcPublicKey();
        FtpProtocol ftpProtocol = FtpProtocol.builder()
                .host("sftp.example.com")
                .port("22")
                .hostKeyFingerprint(KeyUtils.getFingerPrint(BuiltinDigests.sha256, currentKey)
                        + System.lineSeparator()
                        + KeyUtils.getFingerPrint(BuiltinDigests.sha256, nextKey))
                .build();

        ServerKeyVerifier verifier = FtpCollectImpl.createServerKeyVerifier(ftpProtocol);
        ClientSession session = Mockito.mock(ClientSession.class);
        InetSocketAddress address = InetSocketAddress.createUnresolved("sftp.example.com", 22);

        assertTrue(verifier.verifyServerKey(session, address, currentKey));
        assertTrue(verifier.verifyServerKey(session, address, nextKey));
        assertFalse(verifier.verifyServerKey(session, address, unrelatedKey));
    }

    @Test
    void serverKeyVerifierRejectsNonSha256Fingerprints() {
        var serverKey = generateEcPublicKey();
        FtpProtocol ftpProtocol = FtpProtocol.builder()
                .hostKeyFingerprint(KeyUtils.getFingerPrint(BuiltinDigests.md5, serverKey))
                .build();

        assertThrows(IllegalArgumentException.class,
                () -> FtpCollectImpl.createServerKeyVerifier(ftpProtocol));
    }

    @Test
    void serverKeyVerifierAllowsExplicitVerificationOptOut() {
        FtpProtocol ftpProtocol = FtpProtocol.builder()
                .insecureSkipVerify("true")
                .build();

        assertSame(
                AcceptAllServerKeyVerifier.INSTANCE,
                FtpCollectImpl.createServerKeyVerifier(ftpProtocol));
    }

    @Test
    void preCheckRejectsMalformedVerificationOptOut() {
        FtpProtocol ftpProtocol = FtpProtocol.builder()
                .host("sftp.example.com")
                .port("22")
                .direction("/data")
                .timeout("3000")
                .ssl("true")
                .username("admin")
                .password("secret")
                .hostKeyFingerprint(KeyUtils.getFingerPrint(
                        BuiltinDigests.sha256,
                        generateEcPublicKey()))
                .insecureSkipVerify("enabled")
                .build();
        Metrics metrics = new Metrics();
        metrics.setFtp(ftpProtocol);

        assertThrows(IllegalArgumentException.class, () -> ftpCollectImpl.preCheck(metrics));
    }

    @Test
    void preCheckFailsClosedForSftpWithoutHostKeyPolicy() {
        FtpProtocol ftpProtocol = FtpProtocol.builder()
                .host("sftp.example.com")
                .port("22")
                .direction("/data")
                .timeout("3000")
                .ssl("true")
                .username("admin")
                .password("secret")
                .build();
        Metrics metrics = new Metrics();
        metrics.setFtp(ftpProtocol);

        IllegalArgumentException exception = assertThrows(
                IllegalArgumentException.class,
                () -> ftpCollectImpl.preCheck(metrics));

        assertTrue(exception.getMessage().contains("host key fingerprint is required"));
    }

    /**
     * Collect from a local FTP server that sends the given number of replies, then keeps the connection open silently
     */
    private CollectRep.MetricsData.Builder collectFromLocalServer(int replies) throws Exception {
        List<String> script = List.of("220 ready", "331 need password", "230 logged in", "250 directory changed");
        try (ServerSocket server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            Thread.ofVirtual().start(() -> {
                try (Socket socket = server.accept();
                     BufferedReader reader = new BufferedReader(
                             new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII))) {
                    for (String reply : script.subList(0, replies)) {
                        socket.getOutputStream().write((reply + "\r\n").getBytes(StandardCharsets.US_ASCII));
                        reader.readLine();
                    }
                    while (reader.readLine() != null) {
                        // ignore further commands until the client disconnects
                    }
                } catch (IOException ignored) {
                    // the client reset the connection
                }
            });
            Metrics metrics = new Metrics();
            metrics.setFtp(FtpProtocol.builder()
                    .host(server.getInetAddress().getHostAddress())
                    .port(String.valueOf(server.getLocalPort()))
                    .username("admin")
                    .password("123456")
                    .direction("/")
                    .timeout("500")
                    .build());
            metrics.setAliasFields(List.of("isActive", "responseTime"));
            CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
            assertTimeoutPreemptively(Duration.ofSeconds(5), () -> ftpCollectImpl.collect(builder, metrics));
            return builder;
        }
    }

    private static java.security.PublicKey generateEcPublicKey() {
        try {
            KeyPairGenerator keyPairGenerator = KeyPairGenerator.getInstance("EC");
            keyPairGenerator.initialize(256);
            return keyPairGenerator.generateKeyPair().getPublic();
        } catch (Exception exception) {
            throw new IllegalStateException(exception);
        }
    }
}
