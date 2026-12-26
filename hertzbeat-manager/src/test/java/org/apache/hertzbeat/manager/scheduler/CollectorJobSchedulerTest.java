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

package org.apache.hertzbeat.manager.scheduler;

import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.constants.MetricDataConstants;
import org.apache.hertzbeat.common.entity.dto.CollectorInfo;
import org.apache.hertzbeat.common.entity.job.Job;
import org.apache.hertzbeat.common.entity.manager.CollectorMonitorBind;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.entity.message.ClusterMsg;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.hertzbeat.common.util.ArrowUtil;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.manager.config.PrometheusProxyConfig;
import org.apache.hertzbeat.manager.dao.CollectorDao;
import org.apache.hertzbeat.manager.dao.CollectorMonitorBindDao;
import org.apache.hertzbeat.manager.dao.MonitorDao;
import org.apache.hertzbeat.manager.dao.ParamDao;
import org.apache.hertzbeat.manager.scheduler.netty.ManageServer;
import org.apache.hertzbeat.manager.service.AppService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Test case for {@link CollectorJobScheduler}
 */
@ExtendWith(MockitoExtension.class)
public class CollectorJobSchedulerTest {
    @InjectMocks
    private CollectorJobScheduler collectorJobScheduler;
    @Mock
    private ConsistentHash consistentHash;
    @Mock
    private CollectorDao collectorDao;
    @Mock
    private CollectorMonitorBindDao collectorMonitorBindDao;
    @Mock
    private MonitorDao monitorDao;
    @Mock
    private ParamDao paramDao;
    @Mock
    private AppService appService;
    @Mock
    private PrometheusProxyConfig prometheusProxyConfig;


    @BeforeEach
    void setUp() {

    }

    @Test
    void boundExecutionRefusesSerializedOrCyclicJobsBeforeAnyCollectorCall() {
        var m = org.apache.hertzbeat.common.entity.job.Metrics.builder().name("fixture").build();
        var job = Job.builder().metrics(List.of(m)).build();
        var permit = new org.apache.hertzbeat.common.entity.job.InlineCollectionPermit(List.of("bash", "-c", "printf fixture"), "/tmp",
                org.apache.hertzbeat.common.entity.job.InlineCollectionPermit.processAccount(), System.getProperty("os.name"),
                System.currentTimeMillis() + 10000, java.time.Clock.systemUTC(), () -> true);
        org.apache.hertzbeat.common.entity.job.InlineCollectionPermit.bind(m, permit);
        org.junit.jupiter.api.Assertions.assertThrows(IllegalStateException.class, () -> collectorJobScheduler.collectLocalApprovedJob(job.clone()));
        job.setCyclic(true);
        org.junit.jupiter.api.Assertions.assertThrows(IllegalStateException.class, () -> collectorJobScheduler.collectLocalApprovedJob(job));
        org.mockito.Mockito.verifyNoInteractions(consistentHash);
    }

    @Test
    public void testCollectSyncJobData() {
        assertDoesNotThrow(() -> {
            Job job = new Job();
            when(consistentHash.preDispatchJob(any(String.class))).thenReturn(null);
            List<?> list = collectorJobScheduler.collectSyncJobData(job);
            assertEquals(1, list.size());
        });
    }

    @Test
    public void testCollectSyncJobResource() {
        assertDoesNotThrow(() -> {
            collectorJobScheduler.collectSyncJobResponse(null);
            collectorJobScheduler.collectSyncJobResponse(new ArrayList<>());

            List<CollectRep.MetricsData> metricsDataList = new ArrayList<CollectRep.MetricsData>();
            metricsDataList.add(CollectRep.MetricsData.newBuilder().build());
            collectorJobScheduler.collectSyncJobResponse(metricsDataList);
        });
    }

    @Test
    void concurrentRemoteOneTimeRunsForSameMonitorReceiveTheirOwnResponses() throws Exception {
        ConsistentHash.Node remote = new ConsistentHash.Node("collector-remote", "public", "127.0.0.1",
                System.currentTimeMillis(), null);
        when(consistentHash.preDispatchJob("77")).thenReturn(remote);
        ManageServer manageServer = mock(ManageServer.class);
        collectorJobScheduler.setManageServer(manageServer);
        var sent = new LinkedBlockingQueue<Job>();
        doAnswer(invocation -> {
            Job request = JsonUtil.fromJson(invocation.getArgument(1, ClusterMsg.Message.class).getMsg().toStringUtf8(),
                    Job.class);
            sent.add(request);
            return true;
        }).when(manageServer).sendMsg(eq("collector-remote"), any(ClusterMsg.Message.class));

        // Both calls wait for a reply. The common pool may have only one worker.
        var callers = Executors.newFixedThreadPool(2);
        String key = MetricDataConstants.COLLECTION_CORRELATION_ID;
        var metadata = Map.of("instance", "db", key, "caller-value");
        Job sharedJob = Job.builder().id(9L).monitorId(77L).metadata(metadata).build();
        try {
            var first = callers.submit(() -> collectorJobScheduler.collectSyncJobData(sharedJob));
            Job firstRequest = sent.poll(5, TimeUnit.SECONDS);
            assertNotNull(firstRequest);
            var second = callers.submit(() -> collectorJobScheduler.collectSyncJobData(sharedJob));
            Job secondRequest = sent.poll(5, TimeUnit.SECONDS);
            assertNotNull(secondRequest);

            // 1.9.1 keys temporary listeners by job ID and echoes the job metadata in the result.
            assertNotEquals(firstRequest.getId(), secondRequest.getId());
            for (Job request : List.of(firstRequest, secondRequest)) {
                assertNotEquals(sharedJob.getId(), request.getId());
                assertEquals(77L, request.getMonitorId());
                assertEquals("db", request.getMetadata().get("instance"));
                assertNotNull(request.getMetadata().get(key));
                assertNotEquals("caller-value", request.getMetadata().get(key));
            }
            assertNotEquals(firstRequest.getMetadata().get(key), secondRequest.getMetadata().get(key));
            assertEquals(9L, sharedJob.getId());
            assertEquals(metadata, sharedJob.getMetadata());

            collectorJobScheduler.collectSyncJobResponse(List.of(CollectRep.MetricsData.newBuilder().setId(77L).build()));
            collectorJobScheduler.collectSyncJobResponse(List.of(oneTimeResponse(secondRequest, "second")));
            collectorJobScheduler.collectSyncJobResponse(List.of(oneTimeResponse(secondRequest, "late duplicate")));
            collectorJobScheduler.collectSyncJobResponse(List.of(oneTimeResponse(firstRequest, "first")));

            try (var firstRow = first.get(5, TimeUnit.SECONDS).get(0);
                    var secondRow = second.get(5, TimeUnit.SECONDS).get(0)) {
                assertEquals("first", firstRow.getValues().get(0).getColumns(0));
                assertEquals("second", secondRow.getValues().get(0).getColumns(0));
            }
        } finally {
            callers.shutdownNow();
        }
    }

    @Test
    void explicitCollectorCanReplyDuringSendOrDeclineTheRequest() {
        ConsistentHash.Node remote = new ConsistentHash.Node("selected", "public", "127.0.0.1",
                System.currentTimeMillis(), null);
        when(consistentHash.getNode("selected")).thenReturn(remote);
        ManageServer server = mock(ManageServer.class);
        collectorJobScheduler.setManageServer(server);
        when(server.sendMsg(eq("selected"), any(ClusterMsg.Message.class))).thenReturn(false).thenAnswer(invocation -> {
            String payload = invocation.getArgument(1, ClusterMsg.Message.class).getMsg().toStringUtf8();
            assertFalse(JsonUtil.fromJson(payload).has("correlationId"));
            Job request = JsonUtil.fromJson(payload, Job.class);
            assertNotNull(request.getMetadata().get(MetricDataConstants.COLLECTION_CORRELATION_ID));
            var responses = new ArrayList<>(List.of(oneTimeResponse(request, "accepted")));
            var received = ArrowUtil.deserializeMetricsData(ArrowUtil.serializeMetricsData(responses));
            collectorJobScheduler.collectSyncJobResponse(received);
            received.clear();
            return true;
        });
        Job job = Job.builder().monitorId(77L).build();
        assertTrue(collectorJobScheduler.collectSyncJobData(job, "selected").isEmpty());
        var results = collectorJobScheduler.collectSyncJobData(job, "selected");
        try (var data = results.get(0)) {
            assertEquals("accepted", data.getValues().get(0).getColumns(0));
        }
        org.junit.jupiter.api.Assertions.assertNull(job.getMetadata());
    }

    @Test
    void unmatchedRemoteRepliesReleaseEveryArrowTable() {
        var untagged = mock(CollectRep.MetricsData.class);
        var expired = mock(CollectRep.MetricsData.class);
        var otherGroup = mock(CollectRep.MetricsData.class);
        when(expired.getMetadataValue(anyString())).thenReturn("expired");
        collectorJobScheduler.collectSyncJobResponse(List.of(untagged));
        collectorJobScheduler.collectSyncJobResponse(List.of(expired, otherGroup));
        verify(untagged).close();
        verify(expired).close();
        verify(otherGroup).close();
    }

    @Test
    void replyReceivedWhileSendFailsHasNoCallerToReleaseIt() {
        ConsistentHash.Node remote = new ConsistentHash.Node("selected", "public", "127.0.0.1",
                System.currentTimeMillis(), null);
        when(consistentHash.getNode("selected")).thenReturn(remote);
        ManageServer server = mock(ManageServer.class);
        collectorJobScheduler.setManageServer(server);
        var abandoned = mock(CollectRep.MetricsData.class);
        when(server.sendMsg(eq("selected"), any(ClusterMsg.Message.class))).thenAnswer(invocation -> {
            Job request = JsonUtil.fromJson(invocation.getArgument(1, ClusterMsg.Message.class).getMsg().toStringUtf8(),
                    Job.class);
            String key = MetricDataConstants.COLLECTION_CORRELATION_ID;
            assertNotNull(request.getMetadata());
            when(abandoned.getMetadataValue(key)).thenReturn(request.getMetadata().get(key));
            collectorJobScheduler.collectSyncJobResponse(List.of(abandoned));
            return false;
        });
        Job job = Job.builder().monitorId(77L).build();
        assertTrue(collectorJobScheduler.collectSyncJobData(job, "selected").isEmpty());
        verify(abandoned).close();
    }

    private static CollectRep.MetricsData oneTimeResponse(Job request, String result) {
        return CollectRep.MetricsData.newBuilder().setId(request.getMonitorId())
                .addField(resultField())
                .addMetadataAll(request.getMetadata())
                .addValueRow(new CollectRep.ValueRow(List.of(result))).build();
    }

    private static CollectRep.Field resultField() {
        CollectRep.Field field = new CollectRep.Field();
        field.setName("result");
        field.setType(1);
        return field;
    }

    @Test
    public void testCollectorGoOnlineJobMetadataNotEmpty() {
        String identity = "collector-1";
        CollectorInfo collectorInfo = CollectorInfo.builder().ip("127.0.0.1").mode("public").version("1.0.0").build();
        org.apache.hertzbeat.common.entity.manager.Collector collector = org.apache.hertzbeat.common.entity.manager.Collector.builder()
                .name(identity).ip("127.0.0.1").mode("public").version("1.0.0").status(CommonConstants.COLLECTOR_STATUS_OFFLINE).build();
        when(collectorDao.findCollectorByName(identity)).thenReturn(Optional.of(collector));

        // mock bind
        CollectorMonitorBind bind = CollectorMonitorBind.builder().collector(identity).monitorId(1L).build();
        when(collectorMonitorBindDao.findCollectorMonitorBindsByCollector(identity)).thenReturn(List.of(bind));

        // mock monitor
        Monitor monitor = Monitor.builder().id(1L).name("test-monitor").instance("127.0.0.1:8080").app("test-app").intervals(60).status((byte) 1).build();
        when(monitorDao.findMonitorsByIdIn(any())).thenReturn(List.of(monitor));

        // mock Params
        when(paramDao.findParamsByMonitorId(eq(monitor.getId()))).thenReturn(List.of());

        // mock appDefine
        Job appDefine = new Job();
        appDefine.setParams(Collections.emptyList());
        when(appService.getAppDefine(anyString())).thenReturn(appDefine);

        ConsistentHash.Node node = new ConsistentHash.Node(identity, collector.getMode(),
                collector.getIp(), System.currentTimeMillis(), null);
        when(consistentHash.getNode("collector-1")).thenReturn(node);

        ManageServer manageServer = mock(ManageServer.class);
        when(manageServer.sendMsg(anyString(), any(ClusterMsg.Message.class))).thenReturn(true);
        collectorJobScheduler.setManageServer(manageServer);
        // run
        collectorJobScheduler.collectorGoOnline(identity, collectorInfo);

        // Capture the parameters of sendMsg
        ArgumentCaptor<ClusterMsg.Message> msgCaptor = ArgumentCaptor.forClass(ClusterMsg.Message.class);
        verify(manageServer, atLeastOnce()).sendMsg(eq("collector-1"), msgCaptor.capture());
        ClusterMsg.Message message = msgCaptor.getValue();

        Job job = JsonUtil.fromJson(message.getMsg().toStringUtf8(), Job.class);
        assertNotNull(job);
        assertNotNull(job.getMetadata());
        assertFalse(job.getMetadata().containsKey(MetricDataConstants.COLLECTION_CORRELATION_ID));
        assertEquals("test-monitor", job.getMetadata().get(CommonConstants.LABEL_INSTANCE_NAME));
        assertEquals("127.0.0.1:8080", job.getMetadata().get(CommonConstants.LABEL_INSTANCE));
    }

    /**
     * Regression test for issue #4157: when a collector goes online the dispatched job must carry the
     * monitor's cron schedule type and cron expression, otherwise the job falls back to interval
     * scheduling and the cron expression is ignored after restart / collector reconnect.
     */
    @Test
    public void testCollectorGoOnlinePropagatesCronSchedule() {
        String identity = "collector-1";
        CollectorInfo collectorInfo = CollectorInfo.builder().ip("127.0.0.1").mode("public").version("1.0.0").build();
        org.apache.hertzbeat.common.entity.manager.Collector collector = org.apache.hertzbeat.common.entity.manager.Collector.builder()
                .name(identity).ip("127.0.0.1").mode("public").version("1.0.0").status(CommonConstants.COLLECTOR_STATUS_OFFLINE).build();
        when(collectorDao.findCollectorByName(identity)).thenReturn(Optional.of(collector));

        CollectorMonitorBind bind = CollectorMonitorBind.builder().collector(identity).monitorId(1L).build();
        when(collectorMonitorBindDao.findCollectorMonitorBindsByCollector(identity)).thenReturn(List.of(bind));

        Monitor monitor = Monitor.builder().id(1L).name("test-monitor").instance("127.0.0.1:8080").app("test-app")
                .intervals(60).status((byte) 1).scheduleType("cron").cronExpression("0 55 7 * * ?").build();
        when(monitorDao.findMonitorsByIdIn(any())).thenReturn(List.of(monitor));

        when(paramDao.findParamsByMonitorId(eq(monitor.getId()))).thenReturn(List.of());

        Job appDefine = new Job();
        appDefine.setParams(Collections.emptyList());
        when(appService.getAppDefine(anyString())).thenReturn(appDefine);

        ConsistentHash.Node node = new ConsistentHash.Node(identity, collector.getMode(),
                collector.getIp(), System.currentTimeMillis(), null);
        when(consistentHash.getNode("collector-1")).thenReturn(node);

        ManageServer manageServer = mock(ManageServer.class);
        when(manageServer.sendMsg(anyString(), any(ClusterMsg.Message.class))).thenReturn(true);
        collectorJobScheduler.setManageServer(manageServer);

        collectorJobScheduler.collectorGoOnline(identity, collectorInfo);

        ArgumentCaptor<ClusterMsg.Message> msgCaptor = ArgumentCaptor.forClass(ClusterMsg.Message.class);
        verify(manageServer, atLeastOnce()).sendMsg(eq("collector-1"), msgCaptor.capture());
        Job job = JsonUtil.fromJson(msgCaptor.getValue().getMsg().toStringUtf8(), Job.class);
        assertNotNull(job);
        assertEquals("cron", job.getScheduleType());
        assertEquals("0 55 7 * * ?", job.getCronExpression());
    }

    @Test
    void testOnlineCollectorDoesNotSendAesSecret() {
        String identity = "collector-1";
        org.apache.hertzbeat.common.entity.manager.Collector collector =
                org.apache.hertzbeat.common.entity.manager.Collector.builder()
                        .name(identity)
                        .status(CommonConstants.COLLECTOR_STATUS_ONLINE)
                        .build();
        when(collectorDao.findCollectorByName(identity)).thenReturn(Optional.of(collector));
        ManageServer manageServer = mock(ManageServer.class);
        collectorJobScheduler.setManageServer(manageServer);
        ClusterMsg.Message successResponse = ClusterMsg.Message.newBuilder()
                .setMsg(com.google.protobuf.ByteString.copyFromUtf8(String.valueOf(CommonConstants.SUCCESS_CODE)))
                .build();
        when(manageServer.sendMsgSync(eq(identity), any(ClusterMsg.Message.class))).thenReturn(successResponse);

        assertTrue(collectorJobScheduler.onlineCollector(identity));

        ArgumentCaptor<ClusterMsg.Message> messageCaptor = ArgumentCaptor.forClass(ClusterMsg.Message.class);
        verify(manageServer).sendMsgSync(eq(identity), messageCaptor.capture());
        assertTrue(messageCaptor.getValue().getMsg().isEmpty());
    }

}
