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

package org.apache.hertzbeat.manager.service.entity;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.apache.hertzbeat.manager.controller.ServiceProfilingController;
import org.apache.hertzbeat.manager.service.entity.ServiceProfileFlameGraph.Frame;
import org.apache.hertzbeat.manager.service.entity.ServiceProfileInsights.Kind;
import org.apache.hertzbeat.manager.service.entity.ServiceProfileInsights.Measurement;
import org.apache.hertzbeat.manager.service.entity.ServiceProfileInsights.State;
import org.apache.hertzbeat.manager.support.GlobalExceptionHandler;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class ServiceProfileInsightsTest {
    private static final String CPU = "process_cpu:cpu:nanoseconds:cpu:nanoseconds";
    private static final String SAMPLES = "process_cpu:samples:count:cpu:nanoseconds";
    private static final String DELAY = "mutex:delay:nanoseconds:contentions:count";
    private static final String WAITS = "mutex:contentions:count:contentions:count";
    private static final String COMPILE = "regexp.Compile";
    private static final String UNLOCK = "sync.(*Mutex).Unlock";

    @Test
    void reportsTheAbsentProviderAtTheScopedInsightsRoute() throws Exception {
        var catalog = mock(ObservedServiceCatalog.class);
        when(catalog.serviceScope(1000, 2000, "orders", null, null))
                .thenReturn(new Scope("tenant", 1000, 2000, null, null, "orders", null));
        var mvc = MockMvcBuilders.standaloneSetup(new ServiceProfilingController(new ServiceProfilingService(catalog, "")))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
        mvc.perform(get("/api/entities/services/observations/profiling/insights").param("serviceName", "orders")
                        .param("start", "1000").param("end", "2000"))
                .andExpect(status().isOk()).andExpect(jsonPath("data.coverage.cpu").value("UNCONFIGURED"))
                .andExpect(jsonPath("data.coverage.mutex").value("UNCONFIGURED")).andExpect(jsonPath("data.findings").isEmpty());
    }

    @Test
    void keepsCurrentAndPriorMeasurementsOnTheExactSymbolWithoutCountingRecursiveSamplesTwice() {
        var calls = new ArrayList<String>();
        var result = ServiceProfileInsights.read(1000, 1400, Set.of(CPU, SAMPLES), (start, end, type) -> {
            calls.add(start + ".." + end + " " + type);
            if (start == 600) {
                return type.equals(CPU) ? graph(400_000_000, COMPILE, 10_000_000) : graph(40, COMPILE, 1);
            }
            if (type.equals(SAMPLES)) {
                return graph(100, COMPILE, 50);
            }
            return new ServiceProfileFlameGraph(1_000_000_000, List.of(new Frame("runtime.main", 1, 0, 1_000_000_000, 0),
                    new Frame(COMPILE, 2, 0, 300_000_000, 0), new Frame(COMPILE, 3, 0, 250_000_000, 0),
                    new Frame(COMPILE, 2, 500_000_000, 200_000_000, 0)));
        });
        assertEquals(State.MEASURED, result.coverage().cpu());
        assertEquals(State.NO_DATA, result.coverage().mutex());
        var f = result.findings().getFirst();
        assertEquals(Kind.REGEX_COMPILATION, f.kind());
        assertEquals(CPU, f.profileType());
        assertEquals(COMPILE, f.frame());
        assertEquals(new Measurement(500_000_000, 1_000_000_000, 50, 100), f.current());
        assertEquals(new Measurement(10_000_000, 400_000_000, 1, 40), f.baseline());
        assertEquals(List.of("1000..1400 " + CPU, "1000..1400 " + SAMPLES, "600..1000 " + CPU, "600..1000 " + SAMPLES), calls);
    }

    @Test
    void recognizesCollectionAndCompilationSeparatelyFromAllocationAndRegexMatching() {
        for (String name : List.of("runtime.mallocgc", "regexp.(*Regexp).MatchString", "example.regexp.Compile")) {
            assertTrue(ServiceProfileInsights.read(0, 100, Set.of(CPU, SAMPLES), (a, b, type) ->
                    type.equals(CPU) ? graph(500_000_000, name, 400_000_000) : graph(50, name, 40)).findings().isEmpty());
        }
        var gc = ServiceProfileInsights.read(0, 100, Set.of(CPU, SAMPLES), (a, b, type) ->
                type.equals(CPU) ? graph(500_000_000, "runtime.gcDrain", 400_000_000) : graph(50, "runtime.gcDrain", 40));
        assertEquals(Kind.GARBAGE_COLLECTION, gc.findings().getFirst().kind());
        assertNull(gc.findings().getFirst().baseline());
    }

    @Test
    void requiresBothNativeMutexMeasuresOnTheSameFrameAndMaterialDelayPerContention() {
        for (var counts : List.of(graph(100, UNLOCK, 1), graph(100, "runtime.unlock", 80), graph(200, UNLOCK, 200))) {
            var result = ServiceProfileInsights.read(0, 100, Set.of(DELAY, WAITS), (a, b, type) ->
                    type.equals(DELAY) ? graph(200_000_000, UNLOCK, 100_000_000) : counts);
            assertTrue(result.findings().isEmpty());
        }
        var result = ServiceProfileInsights.read(0, 100, Set.of(DELAY, WAITS), (a, b, type) ->
                type.equals(DELAY) ? graph(200_000_000, UNLOCK, 120_000_000) : graph(100, UNLOCK, 80));
        assertEquals(Kind.LOCK_CONTENTION, result.findings().getFirst().kind());
        assertEquals(DELAY, result.findings().getFirst().profileType());
        assertEquals(new Measurement(120_000_000, 200_000_000, 80, 100), result.findings().getFirst().current());
        var partialCounts = new ServiceProfileFlameGraph(1000, List.of(new Frame(UNLOCK, 1, 0, 12, 12),
                new Frame("other", 1, 12, 988, 988)));
        var folded = ServiceProfileInsights.read(0, 100, Set.of(DELAY, WAITS), (a, b, type) ->
                type.equals(DELAY) ? graph(200_000_000, UNLOCK, 120_000_000) : partialCounts);
        assertEquals(State.PARTIAL, folded.coverage().mutex());
        assertTrue(folded.findings().isEmpty());
    }

    @Test
    void distinguishesMissingTypesLowSupportAndFoldedEvidence() {
        var empty = ServiceProfileInsights.read(0, 100, Set.of(), (a, b, t) -> { throw new AssertionError(); });
        assertEquals(State.NO_DATA, empty.coverage().cpu());
        var incomplete = ServiceProfileInsights.read(0, 100, Set.of(CPU, WAITS), (a, b, t) -> { throw new AssertionError(); });
        assertEquals(State.UNSUPPORTED, incomplete.coverage().cpu());
        assertEquals(State.UNSUPPORTED, incomplete.coverage().mutex());
        var sparse = ServiceProfileInsights.read(0, 100, Set.of(CPU, SAMPLES), (a, b, t) -> graph(11, COMPILE, 11));
        assertEquals(State.LOW_SUPPORT, sparse.coverage().cpu());
        var result = ServiceProfileInsights.read(100, 200, Set.of(CPU, SAMPLES), (a, b, t) -> {
            if (a == 0) {
                return graph(100, "other", 90);
            }
            return t.equals(CPU) ? graph(500_000_000, COMPILE, 300_000_000) : graph(50, COMPILE, 30);
        });
        assertNull(result.findings().getFirst().baseline());
        var folded = ServiceProfileInsights.read(0, 100, Set.of(CPU, SAMPLES), (a, b, t) -> graph(100, "other", 90));
        assertEquals(State.PARTIAL, folded.coverage().cpu());
        var instant = ServiceProfileInsights.read(100, 101, Set.of(CPU, SAMPLES), (a, b, t) -> new ServiceProfileFlameGraph(0, List.of()));
        assertEquals(State.UNSUPPORTED, instant.coverage().cpu());
    }

    @ParameterizedTest
    @ValueSource(ints = {200, 503})
    void reportsMalformedOrFailedProviderResponsesAsUnavailable(int providerStatus) throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            byte[] body = "{\"labelsSet\":[{}]}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(providerStatus, body.length);
            try (var response = exchange.getResponseBody()) {
                response.write(body);
            }
        });
        server.start();
        try {
            var catalog = mock(ObservedServiceCatalog.class);
            when(catalog.serviceScope(1000, 2000, "orders", null, null))
                    .thenReturn(new Scope("tenant", 1000, 2000, null, null, "orders", null));
            var mvc = MockMvcBuilders.standaloneSetup(new ServiceProfilingController(new ServiceProfilingService(catalog,
                    "http://127.0.0.1:" + server.getAddress().getPort()))).setControllerAdvice(new GlobalExceptionHandler()).build();
            mvc.perform(get("/api/entities/services/observations/profiling/insights").param("serviceName", "orders")
                            .param("start", "1000").param("end", "2000"))
                    .andExpect(status().isServiceUnavailable());
        } finally {
            server.stop(0);
        }
    }

    private static ServiceProfileFlameGraph graph(long total, String name, long weight) {
        return new ServiceProfileFlameGraph(total, List.of(new Frame("runtime.main", 1, 0, total, 0), new Frame(name, 2, 0, weight, weight)));
    }
}
