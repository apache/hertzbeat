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

package org.apache.hertzbeat.collector.collect.basic.redis;

import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.collector.collect.AbstractCollectE2eTest;
import org.apache.hertzbeat.collector.collect.common.cache.CacheIdentifier;
import org.apache.hertzbeat.collector.collect.common.cache.GlobalConnectionCache;
import org.apache.hertzbeat.collector.collect.redis.RedisCommonCollectImpl;
import org.apache.hertzbeat.collector.timer.WheelTimerTask;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.job.Configmap;
import org.apache.hertzbeat.common.entity.job.Job;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.Protocol;
import org.apache.hertzbeat.common.entity.job.protocol.RedisProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.junit.jupiter.MockitoExtension;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.utility.DockerImageName;

import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.LongSummaryStatistics;
import java.util.stream.Stream;

/**
 * End-to-end test class for redis collector
 */
@Slf4j
@ExtendWith(MockitoExtension.class)
public class RedisCommonCollectE2eTest extends AbstractCollectE2eTest {
    private static final String REDIS_IMAGE = "redis:7.4.2";
    private static final int REDIS_PORT = 6379;
    private static final String REDIS_PATTERN = "1";
    private static final List<String> ALLOW_EMPTY_WHITE_LIST = Arrays.asList("server", "errorstats", "commandstats", "keyspace");

    private GenericContainer<?> redisContainer;

    private Integer mappedPort;

    @AfterEach
    public void tearDown() {
        if (mappedPort != null) {
            GlobalConnectionCache.getInstance().removeCache(CacheIdentifier.builder()
                    .ip(redisContainer.getHost()).port(mappedPort.toString()).customArg(REDIS_PATTERN).build());
        }
        if (redisContainer != null) {
            redisContainer.stop();
        }
    }

    @BeforeEach
    public void setUp() throws Exception {
        super.setUp();
        collect = new RedisCommonCollectImpl();

        // Set up and start container
        setupAndStartContainer();

        mappedPort = redisContainer.getMappedPort(REDIS_PORT);
        log.info("Container started successfully with mapped port: {}", mappedPort);
    }

    @Test
    public void testRedisCollect() {
        Assertions.assertTrue(redisContainer.isRunning(), "redis container should be running");

        Job redisJob = appService.getAppDefine("redis");
        redisJob.getMetrics().forEach(metricsDef -> {
            String name = metricsDef.getName();
            if ("slowlog".equals(name)) {
                CollectRep.MetricsData.Builder disabled = collectMetrics(metricsDef);
                Assertions.assertEquals(CollectRep.Code.SUCCESS, disabled.getCode());
                Assertions.assertTrue(disabled.getValuesList().isEmpty());
                return;
            }
            try (CollectRep.MetricsData data = validateMetricsCollection(metricsDef, name, ALLOW_EMPTY_WHITE_LIST.contains(name))) {
                Assertions.assertEquals(CollectRep.Code.SUCCESS, data.getCode());
            }
        });
    }

    @Test
    public void testRedisSlowlog() throws IOException, InterruptedException {
        Job redisJob = appService.getAppDefine("redis");
        Assertions.assertEquals("false", redisJob.getParams().stream()
                .filter(param -> "enableSlowlog".equals(param.getField())).findFirst().orElseThrow().getDefaultValue());
        redisJob.setConfigmap(List.of(new Configmap("enableSlowlog", "true", CommonConstants.PARAM_TYPE_STRING)));
        WheelTimerTask task = new WheelTimerTask(redisJob, timeout -> { });
        Metrics slowlog = task.getJob().getMetrics().stream()
                .filter(group -> "slowlog".equals(group.getName())).findFirst().orElseThrow();

        redisCli("CONFIG", "SET", "slowlog-log-slower-than", "-1");
        redisCli("SLOWLOG", "RESET");
        String missing = CommonConstants.NULL_VALUE;
        List<String> empty = List.of("0", missing, missing, missing, missing);
        Assertions.assertEquals(empty, slowlogRow(slowlog));

        // Freeze the log before comparing two collections with the same server-side snapshot.
        redisCli("CONFIG", "SET", "slowlog-log-slower-than", "0");
        redisCli("-r", "12", "SET", "private-key", "private-value");
        redisCli("CONFIG", "SET", "slowlog-log-slower-than", "-1");
        Assertions.assertTrue(Integer.parseInt(redisCli("SLOWLOG", "LEN")) > 10);
        Object[][] entries = JsonUtil.fromJson(redisCli("--json", "SLOWLOG", "GET", "10"), Object[][].class);
        Assertions.assertNotNull(entries);
        LongSummaryStatistics durations = Arrays.stream(entries)
                .mapToLong(entry -> ((Number) entry[2]).longValue()).summaryStatistics();
        List<String> row = slowlogRow(slowlog);
        Assertions.assertEquals(5, row.size());
        Assertions.assertEquals("10", row.get(0));
        Assertions.assertEquals(entries[0][2].toString(), row.get(1));
        Assertions.assertEquals(Long.toString(durations.getMax()), row.get(2));
        Assertions.assertEquals(durations.getAverage(), Double.parseDouble(row.get(3)), 0.0001);
        Assertions.assertEquals(((Number) entries[0][1]).longValue(), Instant.parse(row.get(4)).getEpochSecond());
        Assertions.assertEquals(row, slowlogRow(slowlog));

        redisCli("ACL", "SETUSER", "default", "-slowlog|get");
        Assertions.assertEquals(CollectRep.Code.FAIL, collectMetrics(slowlog).getCode());
        Metrics server = redisJob.getMetrics().stream()
                .filter(group -> "server".equals(group.getName())).findFirst().orElseThrow();
        try (CollectRep.MetricsData data = validateMetricsCollection(server, "server", true)) {
            Assertions.assertEquals(CollectRep.Code.SUCCESS, data.getCode());
        }
        redisCli("ACL", "SETUSER", "default", "+slowlog|get");
        Assertions.assertEquals(row, slowlogRow(slowlog));
        redisCli("SLOWLOG", "RESET");
        Assertions.assertEquals(empty, slowlogRow(slowlog));
    }

    private List<String> slowlogRow(Metrics slowlog) {
        try (CollectRep.MetricsData data = validateMetricsCollection(slowlog, "slowlog", true)) {
            Assertions.assertEquals(1, data.getValuesCount());
            return data.getValues().getFirst().getColumnsList();
        }
    }

    private String redisCli(String... args) throws IOException, InterruptedException {
        String[] command = Stream.concat(Stream.of("redis-cli", "-e"), Arrays.stream(args)).toArray(String[]::new);
        var result = redisContainer.execInContainer(command);
        Assertions.assertEquals(0, result.getExitCode(), result.getStderr());
        return result.getStdout().trim();
    }

    @Override
    protected CollectRep.MetricsData.Builder collectMetrics(Metrics metricsDef) {
        //Build redis protocol configuration
        RedisProtocol redisProtocol = (RedisProtocol) buildProtocol(metricsDef);
        metrics.setRedis(redisProtocol);
        metrics.setName(metricsDef.getName());
        metrics.setFields(metricsDef.getFields());
        return collectMetricsData(metrics, metricsDef);
    }

    @Override
    protected Protocol buildProtocol(Metrics metricsDef) {
        RedisProtocol redisProtocol = new RedisProtocol();
        redisProtocol.setHost(redisContainer.getHost());
        redisProtocol.setPort(mappedPort.toString());
        redisProtocol.setPattern(REDIS_PATTERN);
        redisProtocol.setEnableSlowlog(metricsDef.getRedis().getEnableSlowlog());
        return redisProtocol;
    }

    public void setupAndStartContainer() {
        redisContainer = new GenericContainer<>(DockerImageName.parse(REDIS_IMAGE))
                .withExposedPorts(REDIS_PORT)
                .waitingFor(Wait.forListeningPort())
                .withStartupTimeout(Duration.ofSeconds(30));
        redisContainer.start();
    }
}
