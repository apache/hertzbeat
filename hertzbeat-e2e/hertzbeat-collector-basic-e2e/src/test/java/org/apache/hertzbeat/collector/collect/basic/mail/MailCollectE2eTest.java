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

package org.apache.hertzbeat.collector.collect.basic.mail;

import org.apache.hertzbeat.collector.collect.AbstractCollect;
import org.apache.hertzbeat.collector.collect.AbstractCollectE2eTest;
import org.apache.hertzbeat.collector.collect.imap.ImapCollectImpl;
import org.apache.hertzbeat.collector.collect.pop3.Pop3CollectImpl;
import org.apache.hertzbeat.collector.collect.smtp.SmtpCollectImpl;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.ImapProtocol;
import org.apache.hertzbeat.common.entity.job.protocol.Pop3Protocol;
import org.apache.hertzbeat.common.entity.job.protocol.Protocol;
import org.apache.hertzbeat.common.entity.job.protocol.SmtpProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.junit.jupiter.MockitoExtension;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.utility.DockerImageName;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.util.List;
import java.util.function.Supplier;

/**
 * Integration test for the SMTP, POP3 and IMAP collectors against a GreenMail server
 */
@ExtendWith(MockitoExtension.class)
public class MailCollectE2eTest extends AbstractCollectE2eTest {

    private static final String GREENMAIL_IMAGE = "greenmail/standalone:2.1.18";
    private static final String EMAIL = "hertzbeat@localhost";
    private static final String PASSWORD = "secret";
    private static final String TRUST_STORE = "javax.net.ssl.trustStore";
    private static final String TRUST_STORE_PASSWORD = "javax.net.ssl.trustStorePassword";

    private static GenericContainer<?> mailServer;

    private MailService service;
    private String timeout = "10000";

    /**
     * Mail protocols with their GreenMail port and the monitor template and metrics that use them
     */
    enum MailService {
        SMTP(3025, false, "smtp", List.of("summary"), SmtpCollectImpl::new),
        POP3(3110, false, "pop3", List.of("available", "email_status"), Pop3CollectImpl::new),
        POP3S(3995, true, "pop3", List.of("available", "email_status"), Pop3CollectImpl::new),
        IMAP(3143, false, "netease_mailbox", List.of("available", "inboxInfo"), ImapCollectImpl::new),
        IMAPS(3993, true, "netease_mailbox", List.of("available", "inboxInfo"), ImapCollectImpl::new);

        private final int port;
        private final boolean ssl;
        private final String app;
        private final List<String> metricNames;
        private final Supplier<AbstractCollect> collector;

        MailService(int port, boolean ssl, String app, List<String> metricNames, Supplier<AbstractCollect> collector) {
            this.port = port;
            this.ssl = ssl;
            this.app = app;
            this.metricNames = metricNames;
            this.collector = collector;
        }
    }

    @BeforeAll
    public static void startMailServer(@TempDir Path tempDir) throws Exception {
        mailServer = new GenericContainer<>(DockerImageName.parse(GREENMAIL_IMAGE))
                .withEnv("GREENMAIL_OPTS", "-Dgreenmail.setup.test.all -Dgreenmail.hostname=0.0.0.0"
                        + " -Dgreenmail.users=hertzbeat:" + PASSWORD + "@localhost -Dgreenmail.users.login=email")
                .withExposedPorts(3025, 3110, 3143, 3993, 3995);
        mailServer.start();
        trustServerCertificate(tempDir.resolve("mail-server.p12"));
    }

    @AfterAll
    public static void stopMailServer() {
        System.clearProperty(TRUST_STORE);
        System.clearProperty(TRUST_STORE_PASSWORD);
        if (mailServer != null) {
            mailServer.stop();
        }
    }

    @BeforeEach
    public void setUp() throws Exception {
        super.setUp();
    }

    @Override
    protected CollectRep.MetricsData.Builder collectMetrics(Metrics metricsDef) {
        switch (buildProtocol(metricsDef)) {
            case SmtpProtocol smtp -> metrics.setSmtp(smtp);
            case Pop3Protocol pop3 -> metrics.setPop3(pop3);
            case ImapProtocol imap -> metrics.setImap(imap);
            default -> throw new IllegalStateException("Unexpected mail protocol");
        }
        return collectMetricsData(metrics, metricsDef);
    }

    @Override
    protected Protocol buildProtocol(Metrics metricsDef) {
        String host = mailServer.getHost();
        String port = String.valueOf(mailServer.getMappedPort(service.port));
        String ssl = String.valueOf(service.ssl);
        return switch (service) {
            case SMTP -> SmtpProtocol.builder().host(host).port(port).timeout(timeout).email(EMAIL).build();
            case POP3, POP3S -> Pop3Protocol.builder().host(host).port(port).timeout(timeout).ssl(ssl)
                    .email(EMAIL).authorize(PASSWORD).build();
            case IMAP, IMAPS -> ImapProtocol.builder().host(host).port(port).timeout(timeout).ssl(ssl)
                    .email(EMAIL).authorize(PASSWORD).folderName(metricsDef.getImap().getFolderName()).build();
        };
    }

    @ParameterizedTest
    @EnumSource(MailService.class)
    public void testMailMonitor(MailService mailService) {
        useService(mailService);
        for (Metrics metricsDef : metricsDefinitions()) {
            CollectRep.MetricsData metricsData = validateMetricsCollection(metricsDef, metricsDef.getName());
            Assertions.assertEquals(CollectRep.Code.SUCCESS, metricsData.getCode(), metricsData.getMsg());
        }
    }

    @ParameterizedTest
    @EnumSource(MailService.class)
    public void testServerStopsResponding(MailService mailService) {
        useService(mailService);
        timeout = "1000";
        Metrics metricsDef = metricsDefinitions().get(0);
        // a paused server still accepts connections, but never answers
        mailServer.getDockerClient().pauseContainerCmd(mailServer.getContainerId()).exec();
        try {
            CollectRep.MetricsData.Builder metricsData = Assertions.assertTimeoutPreemptively(Duration.ofSeconds(10),
                    () -> collectMetrics(metricsDef), "the collector ignored its timeout");
            Assertions.assertNotEquals(CollectRep.Code.SUCCESS, metricsData.getCode());
        } finally {
            mailServer.getDockerClient().unpauseContainerCmd(mailServer.getContainerId()).exec();
        }
    }

    private void useService(MailService mailService) {
        service = mailService;
        collect = mailService.collector.get();
    }

    private List<Metrics> metricsDefinitions() {
        return appService.getAppDefine(service.app).getMetrics().stream()
                .filter(metricsDef -> service.metricNames.contains(metricsDef.getName()))
                .toList();
    }

    /**
     * GreenMail uses a self-signed certificate, which the collectors reject unless the JVM trusts it
     */
    private static void trustServerCertificate(Path trustStoreFile) throws Exception {
        KeyStore trustStore = KeyStore.getInstance("PKCS12");
        trustStore.load(null, null);
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(null, new TrustManager[] {new X509TrustManager() {
            @Override
            public void checkClientTrusted(X509Certificate[] chain, String authType) {
            }

            @Override
            public void checkServerTrusted(X509Certificate[] chain, String authType) {
            }

            @Override
            public X509Certificate[] getAcceptedIssuers() {
                return new X509Certificate[0];
            }
        }}, null);
        try (SSLSocket socket = (SSLSocket) context.getSocketFactory()
                .createSocket(mailServer.getHost(), mailServer.getMappedPort(MailService.IMAPS.port))) {
            trustStore.setCertificateEntry("mail-server", socket.getSession().getPeerCertificates()[0]);
        }
        try (OutputStream out = Files.newOutputStream(trustStoreFile)) {
            trustStore.store(out, PASSWORD.toCharArray());
        }
        System.setProperty(TRUST_STORE, trustStoreFile.toString());
        System.setProperty(TRUST_STORE_PASSWORD, PASSWORD);
    }
}
