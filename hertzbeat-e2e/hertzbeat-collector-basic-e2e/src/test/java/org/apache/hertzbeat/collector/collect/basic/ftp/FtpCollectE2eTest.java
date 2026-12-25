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

package org.apache.hertzbeat.collector.collect.basic.ftp;

import org.apache.hertzbeat.collector.collect.AbstractCollectE2eTest;
import org.apache.hertzbeat.collector.collect.ftp.FtpCollectImpl;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.FtpProtocol;
import org.apache.hertzbeat.common.entity.job.protocol.Protocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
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
 * Integration test for the FTP collector against a vsftpd server
 */
@ExtendWith(MockitoExtension.class)
public class FtpCollectE2eTest extends AbstractCollectE2eTest {

    private static final String FTP_IMAGE = "garethflowers/ftp-server:0.10.0";
    private static final int FTP_PORT = 21;
    private static final String USERNAME = "hertzbeat";
    private static final String PASSWORD = "secret";

    private static GenericContainer<?> ftpServer;

    private String timeout = "10000";

    @BeforeAll
    public static void startFtpServer() {
        ftpServer = new GenericContainer<>(DockerImageName.parse(FTP_IMAGE))
                .withEnv("FTP_USER", USERNAME)
                .withEnv("FTP_PASS", PASSWORD)
                .withExposedPorts(FTP_PORT);
        ftpServer.start();
    }

    @AfterAll
    public static void stopFtpServer() {
        if (ftpServer != null) {
            ftpServer.stop();
        }
    }

    @BeforeEach
    public void setUp() throws Exception {
        super.setUp();
        collect = new FtpCollectImpl();
    }

    @Override
    protected CollectRep.MetricsData.Builder collectMetrics(Metrics metricsDef) {
        metrics.setFtp((FtpProtocol) buildProtocol(metricsDef));
        return collectMetricsData(metrics, metricsDef);
    }

    @Override
    protected Protocol buildProtocol(Metrics metricsDef) {
        return FtpProtocol.builder()
                .host(ftpServer.getHost())
                .port(String.valueOf(ftpServer.getMappedPort(FTP_PORT)))
                .username(USERNAME)
                .password(PASSWORD)
                .direction("/")
                .timeout(timeout)
                .ssl("false")
                .build();
    }

    @Test
    public void testFtpMonitor() {
        for (Metrics metricsDef : metricsDefinitions()) {
            CollectRep.MetricsData metricsData = validateMetricsCollection(metricsDef, metricsDef.getName());
            Assertions.assertEquals(CollectRep.Code.SUCCESS, metricsData.getCode(), metricsData.getMsg());
        }
    }

    @Test
    public void testServerStopsResponding() {
        timeout = "1000";
        Metrics metricsDef = metricsDefinitions().get(0);
        // a paused server still accepts connections, but never answers
        ftpServer.getDockerClient().pauseContainerCmd(ftpServer.getContainerId()).exec();
        try {
            CollectRep.MetricsData.Builder metricsData = Assertions.assertTimeoutPreemptively(Duration.ofSeconds(10),
                    () -> collectMetrics(metricsDef), "the collector ignored its timeout");
            Assertions.assertNotEquals(CollectRep.Code.SUCCESS, metricsData.getCode());
        } finally {
            ftpServer.getDockerClient().unpauseContainerCmd(ftpServer.getContainerId()).exec();
        }
    }

    private List<Metrics> metricsDefinitions() {
        return appService.getAppDefine("ftp").getMetrics();
    }
}
