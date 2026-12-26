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

package org.apache.hertzbeat.manager.script;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.collector.collect.strategy.CollectStrategyFactory;
import org.apache.hertzbeat.collector.dispatch.CommonDispatcher;
import org.apache.hertzbeat.collector.dispatch.MetricsCollect;
import org.apache.hertzbeat.collector.dispatch.MetricsCollectorQueue;
import org.apache.hertzbeat.collector.dispatch.WorkerPool;
import org.apache.hertzbeat.collector.dispatch.entrance.internal.CollectJobService;
import org.apache.hertzbeat.collector.timer.TimerDispatch;
import org.apache.hertzbeat.collector.timer.WheelTimerTask;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.job.Job;
import org.apache.hertzbeat.common.entity.manager.Param;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.hertzbeat.common.queue.CommonDataQueue;
import org.apache.hertzbeat.common.timer.Timeout;
import org.apache.hertzbeat.common.timer.Timer;
import org.apache.hertzbeat.common.timer.TimerTask;
import org.apache.hertzbeat.manager.service.helper.MonitorJobConfigmapMapper;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.yaml.snakeyaml.Yaml;

/**
 * Template-to-collector regression tests for {@code app-nginx.yml}.
 */
class NginxTemplateTest {

    private static final String STUB_STATUS_BODY = """
            Active connections: 7\s
            server accepts handled requests
             100 95 250\s
            Reading: 1 Writing: 2 Waiting: 4\s
            """;

    private static final String REQ_STATUS_BODY = """
            zone_name\tkey\tmax_active\tmax_bw\ttraffic\trequests\tactive\tbandwidth
            server_name\tlocalhost\t12\t600\t6300\t374063\t3\t2500
            """;

    @BeforeAll
    static void registerCollectStrategies() throws Exception {
        new CollectStrategyFactory().run();
    }

    @ParameterizedTest
    @ValueSource(ints = {403, 404})
    void existingMonitorWithoutSavedUrlSucceedsWhenRootDeniedAndStatusHealthy(int rootStatus) throws Exception {
        List<String> requestedPaths = new ArrayList<>();
        HttpServer server = startServer(requestedPaths, Map.of(
                "/", new RouteResponse(rootStatus, "denied"),
                "/nginx-status", new RouteResponse(200, STUB_STATUS_BODY),
                "/req-status", new RouteResponse(200, REQ_STATUS_BODY)));
        try {
            List<Param> savedParams = baseParams(server.getAddress().getPort());
            DispatchResult result = runTemplateJob(savedParams);

            assertEquals(List.of("/nginx-status", "/nginx-status", "/req-status"), requestedPaths);
            assertEquals(List.of("available", "nginx_status", "req_status"),
                    result.metrics().stream().map(CollectRep.MetricsData::getMetrics).toList());
            assertStatusAndReqMetrics(result.byName());
        } finally {
            server.stop(0);
        }
    }

    @ParameterizedTest
    @ValueSource(ints = {403, 404})
    void existingMonitorWithoutSavedUrlStopsWhenRootIs200AndDefaultStatusDenied(int statusEndpointCode)
            throws Exception {
        List<String> requestedPaths = new ArrayList<>();
        HttpServer server = startServer(requestedPaths, Map.of(
                "/", new RouteResponse(200, "ok"),
                "/nginx-status", new RouteResponse(statusEndpointCode, "unavailable"),
                "/req-status", new RouteResponse(200, REQ_STATUS_BODY)));
        try {
            List<Param> savedParams = baseParams(server.getAddress().getPort());
            DispatchResult result = runTemplateJob(savedParams);

            assertEquals(List.of("/nginx-status"), requestedPaths);
            assertEquals(1, result.metrics().size());
            CollectRep.MetricsData available = result.metrics().get(0);
            assertEquals("available", available.getMetrics());
            assertEquals(CollectRep.Code.FAIL, available.getCode());
        } finally {
            server.stop(0);
        }
    }

    @Test
    void customStatusUrlAppliesToAvailableAndNginxStatusWithoutAffectingReqStatus() throws Exception {
        List<String> requestedPaths = new ArrayList<>();
        HttpServer server = startServer(requestedPaths, Map.of(
                "/", new RouteResponse(404, "not found"),
                "/nginx-status", new RouteResponse(404, "not found"),
                "/custom-status", new RouteResponse(200, STUB_STATUS_BODY),
                "/req-status", new RouteResponse(200, REQ_STATUS_BODY)));
        try {
            List<Param> savedParams = new ArrayList<>(baseParams(server.getAddress().getPort()));
            savedParams.add(param("url", "/custom-status", CommonConstants.PARAM_TYPE_STRING));
            DispatchResult result = runTemplateJob(savedParams);

            assertEquals(List.of("/custom-status", "/custom-status", "/req-status"), requestedPaths);
            assertEquals(List.of("available", "nginx_status", "req_status"),
                    result.metrics().stream().map(CollectRep.MetricsData::getMetrics).toList());
            assertStatusAndReqMetrics(result.byName());
        } finally {
            server.stop(0);
        }
    }

    private static void assertStatusAndReqMetrics(Map<String, CollectRep.MetricsData> byName) {
        CollectRep.MetricsData available = byName.get("available");
        assertNotNull(available);
        assertEquals(CollectRep.Code.SUCCESS, available.getCode(), available.getMsg());

        CollectRep.MetricsData nginxStatus = byName.get("nginx_status");
        assertNotNull(nginxStatus);
        assertEquals(CollectRep.Code.SUCCESS, nginxStatus.getCode(), nginxStatus.getMsg());
        assertEquals(1, nginxStatus.getValuesCount());
        assertEquals(List.of("100", "95", "7", "5", "250", "1", "2", "4"),
                nginxStatus.getValues().get(0).getColumnsList());

        CollectRep.MetricsData reqStatus = byName.get("req_status");
        assertNotNull(reqStatus);
        assertEquals(CollectRep.Code.SUCCESS, reqStatus.getCode(), reqStatus.getMsg());
        assertEquals(1, reqStatus.getValuesCount());
        assertEquals(List.of("server_name", "localhost", "12", "600", "6300", "374063", "3", "2500"),
                reqStatus.getValues().get(0).getColumnsList());
    }

    private DispatchResult runTemplateJob(List<Param> savedParams) throws IOException {
        Job job = loadNginxTemplate();
        job.setId(1L);
        job.setMonitorId(1L);
        job.setCyclic(true);
        job.setMetadata(Collections.emptyMap());
        job.setLabels(Collections.emptyMap());
        job.setAnnotations(Collections.emptyMap());
        MonitorJobConfigmapMapper.apply(savedParams, job);

        Deque<MetricsCollect> pendingCollects = new ArrayDeque<>();
        MetricsCollectorQueue requestQueue = new MetricsCollectorQueue() {
            @Override
            public void addJob(MetricsCollect collect) {
                pendingCollects.add(collect);
            }
        };
        List<CollectRep.MetricsData> emitted = new ArrayList<>();
        CommonDataQueue dataQueue = mock(CommonDataQueue.class);
        org.mockito.Mockito.doAnswer(invocation -> {
            emitted.add(invocation.getArgument(0));
            return null;
        }).when(dataQueue).sendMetricsData(org.mockito.ArgumentMatchers.any());

        TimerDispatch timerDispatch = mock(TimerDispatch.class);
        CollectJobService jobService = mock(CollectJobService.class);
        when(jobService.getCollectorIdentity()).thenReturn("test-collector");

        CommonDispatcher dispatcher = new CommonDispatcher(requestQueue, timerDispatch, dataQueue,
                mock(WorkerPool.class), jobService, List.of()) {
            @Override
            public void start() {
                // Drive collection synchronously in the test loop.
            }
        };

        WheelTimerTask task = new WheelTimerTask(job, dispatcher);
        Timeout timeout = new StubTimeout(task);
        dispatcher.dispatchMetricsTask(timeout);
        while (!pendingCollects.isEmpty()) {
            pendingCollects.poll().run();
        }
        verify(timerDispatch, times(1)).cyclicJob(task);
        return new DispatchResult(emitted);
    }

    private Job loadNginxTemplate() throws IOException {
        try (InputStream stream = getClass().getResourceAsStream("/define/app-nginx.yml")) {
            assertNotNull(stream);
            return new Yaml().loadAs(stream, Job.class);
        }
    }

    private static List<Param> baseParams(int port) {
        return List.of(
                param("host", "127.0.0.1", CommonConstants.PARAM_TYPE_STRING),
                param("port", String.valueOf(port), CommonConstants.PARAM_TYPE_NUMBER),
                param("timeout", "6000", CommonConstants.PARAM_TYPE_NUMBER));
    }

    private static Param param(String field, String value, byte type) {
        return Param.builder().field(field).paramValue(value).type(type).build();
    }

    private static HttpServer startServer(List<String> requestedPaths, Map<String, RouteResponse> routes)
            throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            String path = exchange.getRequestURI().getPath();
            requestedPaths.add(path);
            RouteResponse route = routes.getOrDefault(path, new RouteResponse(404, "not found"));
            byte[] bytes = route.body().getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "text/plain; charset=utf-8");
            exchange.sendResponseHeaders(route.status(), bytes.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        });
        server.start();
        return server;
    }

    private record RouteResponse(int status, String body) {
    }

    private record DispatchResult(List<CollectRep.MetricsData> metrics) {
        Map<String, CollectRep.MetricsData> byName() {
            Map<String, CollectRep.MetricsData> map = new LinkedHashMap<>();
            for (CollectRep.MetricsData data : metrics) {
                map.put(data.getMetrics(), data);
            }
            return map;
        }
    }

    private static final class StubTimeout implements Timeout {
        private final WheelTimerTask task;

        private StubTimeout(WheelTimerTask task) {
            this.task = task;
        }

        @Override
        public Timer timer() {
            return null;
        }

        @Override
        public TimerTask task() {
            return task;
        }

        @Override
        public boolean isExpired() {
            return false;
        }

        @Override
        public boolean isCancelled() {
            return false;
        }

        @Override
        public boolean cancel() {
            return false;
        }
    }
}
