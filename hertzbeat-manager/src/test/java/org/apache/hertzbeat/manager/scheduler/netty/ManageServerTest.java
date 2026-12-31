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

package org.apache.hertzbeat.manager.scheduler.netty;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import io.netty.channel.Channel;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.hertzbeat.alert.calculate.CollectorAlertHandler;
import org.apache.hertzbeat.common.concurrent.BackgroundTaskExecutor;
import org.apache.hertzbeat.common.config.VirtualThreadProperties;
import org.apache.hertzbeat.common.entity.message.ClusterMsg;
import org.apache.hertzbeat.common.queue.CommonDataQueue;
import org.apache.hertzbeat.manager.scheduler.CollectorJobScheduler;
import org.apache.hertzbeat.manager.scheduler.SchedulerProperties;
import org.apache.hertzbeat.manager.scheduler.runtime.CollectorRuntimeStatusRegistry;
import org.apache.hertzbeat.remoting.RemotingServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

/**
 * Test case for {@link ManageServer}.
 */
@ExtendWith(MockitoExtension.class)
class ManageServerTest {

    @Mock
    private CollectorJobScheduler collectorJobScheduler;

    @Mock
    private BackgroundTaskExecutor commonThreadPool;

    @Mock
    private CollectorAlertHandler collectorAlertHandler;

    @Mock
    private CommonDataQueue commonDataQueue;

    @Mock
    private CollectorRuntimeStatusRegistry runtimeStatusRegistry;

    private ManageServer manageServer;

    @BeforeEach
    void setUp() {
        manageServer = new ManageServer(schedulerProperties(), collectorJobScheduler, commonThreadPool,
                collectorAlertHandler, commonDataQueue, new VirtualThreadProperties(), runtimeStatusRegistry);
        ReflectionTestUtils.setField(manageServer, "remotingServer", mock(RemotingServer.class));
    }

    @Test
    void commandsBeforeStartFailSafely() {
        ManageServer inactiveServer = new ManageServer(schedulerProperties(), collectorJobScheduler, commonThreadPool,
                collectorAlertHandler, commonDataQueue, new VirtualThreadProperties(), runtimeStatusRegistry);
        ClusterMsg.Message message = ClusterMsg.Message.getDefaultInstance();
        clearInvocations(collectorJobScheduler, runtimeStatusRegistry);

        assertFalse(inactiveServer.sendMsg("collector-1", message));
        assertNull(inactiveServer.sendMsgSync("collector-1", message));
        inactiveServer.closeChannel("collector-1");

        verifyNoInteractions(collectorJobScheduler, runtimeStatusRegistry);
    }

    @Test
    void commandsAfterShutdownFailSafely() {
        Channel channel = mock(Channel.class);
        clientChannelTable().put("collector-1", channel);
        ClusterMsg.Message message = ClusterMsg.Message.getDefaultInstance();
        clearInvocations(collectorJobScheduler, runtimeStatusRegistry);
        manageServer.shutdown();

        assertFalse(manageServer.sendMsg("collector-1", message));
        assertNull(manageServer.sendMsgSync("collector-1", message));
        manageServer.closeChannel("collector-1");

        verifyNoInteractions(channel, collectorJobScheduler, runtimeStatusRegistry);
    }

    @AfterEach
    void tearDown() {
        if (manageServer != null) {
            manageServer.shutdown();
        }
    }

    @Test
    void dispatchToDisconnectedCollectorFailsWithoutLosingOfflineTransition() {
        Channel disconnected = mock(Channel.class);
        clientChannelTable().put("edge", disconnected);
        ClusterMsg.Message message = ClusterMsg.Message.getDefaultInstance();
        clearInvocations(collectorJobScheduler, runtimeStatusRegistry);

        assertFalse(manageServer.sendMsg("edge", message));
        assertNull(manageServer.sendMsgSync("edge", message));
        verifyNoInteractions(ReflectionTestUtils.getField(manageServer, "remotingServer"));

        ReflectionTestUtils.invokeMethod(manageServer, "runChannelHealthCheck");
        ReflectionTestUtils.invokeMethod(manageServer, "runChannelHealthCheck");
        verify(collectorJobScheduler).collectorGoOffline("edge");
        verify(collectorAlertHandler).offline("edge");
        verify(runtimeStatusRegistry).remove("edge");
        assertFalse(clientChannelTable().containsKey("edge"));
    }

    @Test
    void healthCheckPreservesReconnectedCollector() {
        Channel stale = mock(Channel.class);
        Channel replacement = mock(Channel.class);
        clientChannelTable().put("edge", stale);
        when(stale.isActive()).thenAnswer(ignored -> {
            clientChannelTable().put("edge", replacement);
            return false;
        });
        clearInvocations(collectorJobScheduler, runtimeStatusRegistry);

        ReflectionTestUtils.invokeMethod(manageServer, "runChannelHealthCheck");

        assertSame(replacement, clientChannelTable().get("edge"));
        verifyNoInteractions(collectorJobScheduler, collectorAlertHandler, runtimeStatusRegistry);
    }

    @Test
    void dispatchChannelHealthCheckRunsOnVirtualThread() throws Exception {
        Channel channel = mock(Channel.class);
        when(channel.isActive()).thenReturn(false);
        clientChannelTable().put("collector-1", channel);

        CountDownLatch latch = new CountDownLatch(1);
        AtomicBoolean virtualThread = new AtomicBoolean(false);
        org.mockito.Mockito.doAnswer(invocation -> {
            virtualThread.set(Thread.currentThread().isVirtual());
            latch.countDown();
            return null;
        }).when(collectorJobScheduler).collectorGoOffline(anyString());

        manageServer.dispatchChannelHealthCheck();

        assertTrue(latch.await(5, TimeUnit.SECONDS));
        assertTrue(virtualThread.get());
        verify(runtimeStatusRegistry, timeout(1000)).remove("collector-1");
    }

    @Test
    void dispatchChannelHealthCheckDoesNotRunConcurrently() throws Exception {
        Channel channel = mock(Channel.class);
        clientChannelTable().put("collector-1", channel);

        CountDownLatch firstStarted = new CountDownLatch(1);
        CountDownLatch releaseFirst = new CountDownLatch(1);
        CountDownLatch secondStarted = new CountDownLatch(1);
        AtomicInteger concurrent = new AtomicInteger();
        AtomicInteger maxConcurrent = new AtomicInteger();
        AtomicInteger invocations = new AtomicInteger();
        org.mockito.Mockito.doAnswer(invocation -> {
            int running = concurrent.incrementAndGet();
            maxConcurrent.accumulateAndGet(running, Math::max);
            int currentInvocation = invocations.incrementAndGet();
            if (currentInvocation == 1) {
                firstStarted.countDown();
                releaseFirst.await(5, TimeUnit.SECONDS);
            } else if (currentInvocation == 2) {
                secondStarted.countDown();
            }
            concurrent.decrementAndGet();
            return true;
        }).when(channel).isActive();

        manageServer.dispatchChannelHealthCheck();
        assertTrue(firstStarted.await(5, TimeUnit.SECONDS));

        manageServer.dispatchChannelHealthCheck();
        assertFalse(secondStarted.await(200, TimeUnit.MILLISECONDS));

        releaseFirst.countDown();
        assertTrue(secondStarted.await(5, TimeUnit.SECONDS));
        assertEquals(1, maxConcurrent.get());
    }

    @Test
    void shutdownWhileCheckIsRunningDropsPendingWorkAndIsIdempotent() throws Exception {
        Channel channel = mock(Channel.class);
        clientChannelTable().put("collector-1", channel);
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch interrupted = new CountDownLatch(1);
        CountDownLatch secondStarted = new CountDownLatch(1);
        AtomicInteger invocations = new AtomicInteger();
        org.mockito.Mockito.doAnswer(invocation -> {
            int current = invocations.incrementAndGet();
            if (current == 1) {
                started.countDown();
                try {
                    Thread.sleep(5000L);
                } catch (InterruptedException e) {
                    interrupted.countDown();
                    Thread.currentThread().interrupt();
                }
            } else {
                secondStarted.countDown();
            }
            return true;
        }).when(channel).isActive();

        manageServer.dispatchChannelHealthCheck();
        assertTrue(started.await(5, TimeUnit.SECONDS));
        manageServer.dispatchChannelHealthCheck();

        manageServer.shutdown();
        manageServer.shutdown();
        manageServer.dispatchChannelHealthCheck();

        assertTrue(interrupted.await(5, TimeUnit.SECONDS));
        assertFalse(secondStarted.await(500, TimeUnit.MILLISECONDS));
        assertEquals(1, invocations.get());
    }

    @SuppressWarnings("unchecked")
    private Map<String, Channel> clientChannelTable() {
        return (Map<String, Channel>) ReflectionTestUtils.getField(manageServer, "clientChannelTable");
    }

    private SchedulerProperties schedulerProperties() {
        SchedulerProperties schedulerProperties = new SchedulerProperties();
        SchedulerProperties.ServerProperties serverProperties = new SchedulerProperties.ServerProperties();
        serverProperties.setPort(1158);
        serverProperties.setIdleStateEventTriggerTime(100);
        schedulerProperties.setServer(serverProperties);
        return schedulerProperties;
    }
}
