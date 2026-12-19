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

package org.apache.hertzbeat.collector.dispatch.entrance;

import com.google.common.util.concurrent.ThreadFactoryBuilder;
import com.google.protobuf.ByteString;
import io.netty.channel.Channel;
import java.nio.charset.StandardCharsets;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.apache.hertzbeat.collector.dispatch.CollectorInfoProperties;
import org.apache.hertzbeat.collector.dispatch.CollectorRuntimeConfigApplier;
import org.apache.hertzbeat.collector.dispatch.CollectorRuntimeStatusProvider;
import org.apache.hertzbeat.collector.dispatch.DispatchProperties;
import org.apache.hertzbeat.collector.dispatch.entrance.internal.CollectJobService;
import org.apache.hertzbeat.collector.dispatch.entrance.processor.CollectCyclicDataProcessor;
import org.apache.hertzbeat.collector.dispatch.entrance.processor.CollectOneTimeDataProcessor;
import org.apache.hertzbeat.collector.dispatch.entrance.processor.DeleteCyclicTaskProcessor;
import org.apache.hertzbeat.collector.dispatch.entrance.processor.GoCloseProcessor;
import org.apache.hertzbeat.collector.dispatch.entrance.processor.GoOfflineProcessor;
import org.apache.hertzbeat.collector.dispatch.entrance.processor.GoOnlineProcessor;
import org.apache.hertzbeat.collector.dispatch.entrance.processor.HeartbeatProcessor;
import org.apache.hertzbeat.collector.timer.TimerDispatch;
import org.apache.hertzbeat.common.concurrent.BackgroundTaskExecutor;
import org.apache.hertzbeat.common.config.VirtualThreadProperties;
import org.apache.hertzbeat.common.entity.dto.CollectorInfo;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus;
import org.apache.hertzbeat.common.entity.message.ClusterMsg;
import org.apache.hertzbeat.common.util.AesUtil;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.remoting.RemotingClient;
import org.apache.hertzbeat.remoting.event.NettyEventListener;
import org.apache.hertzbeat.remoting.netty.NettyClientConfig;
import org.apache.hertzbeat.remoting.netty.NettyRemotingClient;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.CommandLineRunner;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

/**
 * collect server
 */
@Component
@Order
@ConditionalOnProperty(prefix = "collector.dispatch.entrance.netty",
        name = "enabled", havingValue = "true")
@Slf4j
public class CollectServer implements CommandLineRunner {

    private static final Set<Integer> AES_KEY_LENGTHS = Set.of(16, 24, 32);

    private final CollectJobService collectJobService;

    private final TimerDispatch timerDispatch;

    private final CollectorInfoProperties infoProperties;
    
    private RemotingClient remotingClient;

    private ScheduledExecutorService scheduledExecutor;

    private final ExecutorService heartbeatExecutor;

    private final Object heartbeatLock = new Object();

    private boolean heartbeatRunning;

    private boolean heartbeatPending;

    private final Runnable closeApplicationAction;

    @Value("${common.secret:}")
    private String commonSecret;

    private final Optional<CollectorRuntimeStatusProvider> runtimeStatusProvider;

    private final Optional<CollectorRuntimeConfigApplier> runtimeConfigApplier;

    public CollectServer(final CollectJobService collectJobService,
                         final TimerDispatch timerDispatch,
                         final DispatchProperties properties,
                         final BackgroundTaskExecutor threadPool,
                         final CollectorInfoProperties infoProperties) {
        this(collectJobService, timerDispatch, properties, threadPool, infoProperties, null,
                VirtualThreadProperties.defaults(), Optional.empty(), Optional.empty());
    }

    public CollectServer(final CollectJobService collectJobService,
                         final TimerDispatch timerDispatch,
                         final DispatchProperties properties,
                         final BackgroundTaskExecutor threadPool,
                         final CollectorInfoProperties infoProperties,
                         final VirtualThreadProperties virtualThreadProperties) {
        this(collectJobService, timerDispatch, properties, threadPool, infoProperties, null,
                virtualThreadProperties, Optional.empty(), Optional.empty());
    }

    public CollectServer(final CollectJobService collectJobService,
                         final TimerDispatch timerDispatch,
                         final DispatchProperties properties,
                         final BackgroundTaskExecutor threadPool,
                         final CollectorInfoProperties infoProperties,
                         final Optional<CollectorRuntimeStatusProvider> runtimeStatusProvider,
                         final Optional<CollectorRuntimeConfigApplier> runtimeConfigApplier) {
        this(collectJobService, timerDispatch, properties, threadPool, infoProperties, null,
                VirtualThreadProperties.defaults(), runtimeStatusProvider, runtimeConfigApplier);
    }

    @Autowired
    public CollectServer(final CollectJobService collectJobService,
                         final TimerDispatch timerDispatch,
                         final DispatchProperties properties,
                         final BackgroundTaskExecutor threadPool,
                         final CollectorInfoProperties infoProperties,
                         final ConfigurableApplicationContext applicationContext,
                         final VirtualThreadProperties virtualThreadProperties,
                         final Optional<CollectorRuntimeStatusProvider> runtimeStatusProvider,
                         final Optional<CollectorRuntimeConfigApplier> runtimeConfigApplier) {
        if (properties == null || properties.getEntrance() == null || properties.getEntrance().getNetty() == null) {
            log.error("init error, please config dispatch entrance netty props in application.yml");
            throw new IllegalArgumentException("please config dispatch entrance netty props");
        }
        DispatchProperties.EntranceProperties.NettyProperties nettyProperties = properties.getEntrance().getNetty();
        if (nettyProperties.getManagerHost() == null || nettyProperties.getManagerPort() == 0) {
            throw new IllegalArgumentException("please config dispatch entrance netty master host and port");
        }
        this.collectJobService = collectJobService;
        this.timerDispatch = timerDispatch;
        this.collectJobService.setCollectServer(this);
        this.infoProperties = infoProperties;
        this.heartbeatExecutor = createHeartbeatExecutor(virtualThreadProperties);
        this.closeApplicationAction = createCloseApplicationAction(applicationContext);
        this.runtimeStatusProvider = runtimeStatusProvider;
        this.runtimeConfigApplier = runtimeConfigApplier;
        this.init(properties, threadPool);
    }

    private void init(final DispatchProperties properties, final BackgroundTaskExecutor threadPool) {
        NettyClientConfig nettyClientConfig = new NettyClientConfig();
        DispatchProperties.EntranceProperties.NettyProperties nettyProperties = properties.getEntrance().getNetty();
        nettyClientConfig.setServerHost(nettyProperties.getManagerHost());
        nettyClientConfig.setServerPort(nettyProperties.getManagerPort());
        this.remotingClient = new NettyRemotingClient(
                nettyClientConfig,
                new CollectNettyEventListener(),
                threadPool,
                nettyProperties.getAuthentication(),
                AesUtil::getDefaultSecretKey);

        this.remotingClient.registerProcessor(ClusterMsg.MessageType.HEARTBEAT,
                new HeartbeatProcessor(runtimeConfigApplier));
        this.remotingClient.registerProcessor(ClusterMsg.MessageType.ISSUE_CYCLIC_TASK, new CollectCyclicDataProcessor(this));
        this.remotingClient.registerProcessor(ClusterMsg.MessageType.DELETE_CYCLIC_TASK, new DeleteCyclicTaskProcessor(this));
        this.remotingClient.registerProcessor(ClusterMsg.MessageType.ISSUE_ONE_TIME_TASK, new CollectOneTimeDataProcessor(this));
        this.remotingClient.registerProcessor(ClusterMsg.MessageType.GO_OFFLINE, new GoOfflineProcessor(timerDispatch));
        this.remotingClient.registerProcessor(ClusterMsg.MessageType.GO_ONLINE, new GoOnlineProcessor(timerDispatch));
        this.remotingClient.registerProcessor(ClusterMsg.MessageType.GO_CLOSE,
                new GoCloseProcessor(this, timerDispatch, closeApplicationAction));
    }

    public void shutdown() {
        if (this.scheduledExecutor != null) {
            this.scheduledExecutor.shutdownNow();
        }
        if (this.heartbeatExecutor != null) {
            this.heartbeatExecutor.shutdownNow();
        }

        this.remotingClient.shutdown();
    }

    public CollectJobService getCollectJobService() {
        return collectJobService;
    }

    public void sendMsg(final ClusterMsg.Message message) {
        this.remotingClient.sendMsg(message);
    }

    void dispatchHeartbeat(String identity) {
        if (heartbeatExecutor == null) {
            sendHeartbeat(identity);
            return;
        }
        synchronized (heartbeatLock) {
            if (heartbeatRunning) {
                heartbeatPending = true;
                return;
            }
            heartbeatRunning = true;
        }
        submitHeartbeat(identity);
    }

    @Override
    public void run(String... args) throws Exception {
        initializeAesSecret();
        this.remotingClient.start();
    }

    private void initializeAesSecret() {
        if (StringUtils.isBlank(commonSecret)) {
            throw new IllegalStateException(
                    "A standalone Collector must configure the same AES key as Manager via common.secret "
                            + "or COMMON_SECRET");
        }
        int secretLength = commonSecret.getBytes(StandardCharsets.UTF_8).length;
        if (!AES_KEY_LENGTHS.contains(secretLength)) {
            throw new IllegalStateException("common.secret must be 16, 24, or 32 bytes in UTF-8");
        }
        AesUtil.setDefaultSecretKey(commonSecret);
    }

    /**
     * CollectNettyEventListener
     */
    public class CollectNettyEventListener implements NettyEventListener {

        @Override
        public void onChannelActive(Channel channel) {
            String identity = CollectServer.this.collectJobService.getCollectorIdentity();
            String mode = CollectServer.this.collectJobService.getCollectorMode();
            CollectorInfo collectorInfo = CollectorInfo.builder()
                    .name(identity)
                    .ip(infoProperties.getIp())
                    .mode(mode)
                    .version(infoProperties.getVersion())
                    // todo more info
                    .build();
            timerDispatch.goOnline();
            // send online message
            ClusterMsg.Message message = ClusterMsg.Message.newBuilder()
                    .setIdentity(identity)
                    .setType(ClusterMsg.MessageType.GO_ONLINE)
                    .setMsg(ByteString.copyFromUtf8(JsonUtil.toJson(collectorInfo)))
                    .build();
            CollectServer.this.sendMsg(message);

            if (scheduledExecutor == null) {
                ThreadFactory threadFactory = new ThreadFactoryBuilder()
                        .setUncaughtExceptionHandler((thread, throwable) -> {
                            log.error("HeartBeat Scheduler has uncaughtException.");
                            log.error(throwable.getMessage(), throwable);
                        })
                        .setDaemon(true)
                        .setNameFormat("heartbeat-worker-%d")
                        .build();
                scheduledExecutor = Executors.newSingleThreadScheduledExecutor(threadFactory);
                // schedule send heartbeat message
                scheduledExecutor.scheduleAtFixedRate(() -> CollectServer.this.dispatchHeartbeat(identity),
                        5, 5, TimeUnit.SECONDS);
            }
        }

        @Override
        public void onChannelIdle(Channel channel) {
            log.info("handle idle event triggered. collector is going offline.");
        }
    }

    private ExecutorService createHeartbeatExecutor(VirtualThreadProperties virtualThreadProperties) {
        VirtualThreadProperties properties =
                virtualThreadProperties == null ? VirtualThreadProperties.defaults() : virtualThreadProperties;
        if (!properties.enabled()) {
            return null;
        }
        return Executors.newThreadPerTaskExecutor(Thread.ofVirtual()
                .name("heartbeat-worker-vt-", 0)
                .uncaughtExceptionHandler((thread, throwable) -> {
                    log.error("HeartBeat worker has uncaughtException.");
                    log.error(throwable.getMessage(), throwable);
                })
                .factory());
    }

    private void submitHeartbeat(String identity) {
        boolean submitted = false;
        try {
            heartbeatExecutor.execute(() -> {
                try {
                    sendHeartbeat(identity);
                } finally {
                    onHeartbeatComplete(identity);
                }
            });
            submitted = true;
        } finally {
            if (!submitted) {
                synchronized (heartbeatLock) {
                    heartbeatRunning = false;
                    heartbeatPending = false;
                }
            }
        }
    }

    private void onHeartbeatComplete(String identity) {
        boolean shouldRunAgain;
        synchronized (heartbeatLock) {
            if (heartbeatPending) {
                heartbeatPending = false;
                shouldRunAgain = true;
            } else {
                heartbeatRunning = false;
                shouldRunAgain = false;
            }
        }
        if (shouldRunAgain) {
            submitHeartbeat(identity);
        }
    }

    ClusterMsg.Message createHeartbeatMessage(String identity) {
        ClusterMsg.Message.Builder heartbeat = ClusterMsg.Message.newBuilder()
                .setIdentity(identity)
                .setDirection(ClusterMsg.Direction.REQUEST)
                .setType(ClusterMsg.MessageType.HEARTBEAT);
        ManagedOtelRuntimeStatus status = runtimeStatus();
        if (status != null) {
            String encodedStatus = JsonUtil.toJson(status);
            if (encodedStatus != null) {
                heartbeat.setMsg(ByteString.copyFromUtf8(encodedStatus));
            }
        }
        return heartbeat.build();
    }

    private ManagedOtelRuntimeStatus runtimeStatus() {
        try {
            return runtimeStatusProvider.map(CollectorRuntimeStatusProvider::status).orElse(null);
        } catch (Exception e) {
            log.warn("collect runtime status failed, send heartbeat without status. {}", e.getMessage());
            return null;
        }
    }

    private void sendHeartbeat(String identity) {
        try {
            ClusterMsg.Message heartbeat = createHeartbeatMessage(identity);
            CollectServer.this.sendMsg(heartbeat);
            log.info("collector send cluster server heartbeat, time: {}.", System.currentTimeMillis());
        } catch (Exception e) {
            log.error("schedule send heartbeat to server error.{}", e.getMessage());
        }
    }

    private Runnable createCloseApplicationAction(ConfigurableApplicationContext applicationContext) {
        if (applicationContext == null) {
            return () -> {};
        }
        return () -> {
            SpringApplication.exit(applicationContext, () -> 0);
            if (applicationContext.isActive()) {
                applicationContext.close();
            }
        };
    }
}
