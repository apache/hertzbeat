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

package org.apache.hertzbeat.manager.service.impl;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.ingestion.service.impl.OtlpIngestionWorkspaceServiceImpl;
import org.apache.hertzbeat.observability.metrics.service.impl.CollectorScopedMetricsQueryServiceImpl;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.db.GreptimePromqlQueryExecutor;
import org.apache.hertzbeat.warehouse.db.GreptimeQueryGuard;
import org.apache.hertzbeat.warehouse.db.QueryExecutor;
import org.apache.hertzbeat.warehouse.db.VictoriaMetricsQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.PromqlMetricQueryRepository;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.apache.hertzbeat.warehouse.store.history.tsdb.vm.VictoriaMetricsProperties;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.web.client.RestTemplate;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class WeightedMetricProviderTest {
    private static final String SQL = "greptime-sql";
    private static final String PROM = WarehouseConstants.GREPTIME_PROMQL;
    private static final String RANGE = "/api/v1/query_range";
    private static final String GREPTIME_RANGE = "/v1/prometheus" + RANGE;
    private static final long END = 1_700_000_060_000L;

    private final List<URI> requests = new CopyOnWriteArrayList<>();
    private HttpServer server;
    private GreptimeQueryGuard guard;
    private QueryExecutor greptime;
    private QueryExecutor victoria;

    @BeforeEach
    void startRangeEndpoints() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            try (exchange) {
                URI uri = exchange.getRequestURI();
                requests.add(uri);
                int value = GREPTIME_RANGE.equals(uri.getPath()) ? 17 : 91;
                String warnings = uri.getQuery().contains("__name__=\"partial_load\"") ? "\"warnings\":[\"partial response\"]," : "";
                byte[] body = """
                        {"status":"success",%s"data":{"resultType":"matrix","result":[
                        {"metric":{"team":"blue"},"values":[[1700000060,"%d"]]}]}}
                        """.formatted(warnings, value).getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        server.start();
        String url = "http://127.0.0.1:" + server.getAddress().getPort();
        var client = new RestTemplate();
        guard = new GreptimeQueryGuard(1, Duration.ofSeconds(5), Duration.ofMillis(100));
        greptime = new GreptimePromqlQueryExecutor(new GreptimeProperties(true, null, url, "public", null, null, "1d"), client, guard);
        victoria = new VictoriaMetricsQueryExecutor(new VictoriaMetricsProperties(true, url, null, null, null), client);
    }

    @AfterEach
    void closeRangeEndpoints() {
        guard.close();
        server.stop(0);
    }

    private static String expression(String alternate) {
        var input = Map.of("query", "load", "aggregation", "sum", "groupBy", "team", "step", "10",
                "temporalAggregation", "rollup_auto_weighted_v1:raw");
        return JsonUtil.toJson(Map.of("version", 1, "input", input, "offsetSeconds", 0, "windowSeconds", 60,
                "scale", 1, "reducer", "max", "threshold", 0, "comparator", ">=", "alternateProvider", alternate));
    }

    private static CollectorScopedMetricsQueryServiceImpl console(List<QueryExecutor> executors) {
        // Without cadence evidence, an automatic window takes its ordinary range branch.
        var workspace = new OtlpIngestionWorkspaceServiceImpl(null, null, null, null, null, new PromqlMetricQueryRepository(executors),
                List.of(), List.of(), List.of(), List.of());
        return new CollectorScopedMetricsQueryServiceImpl(workspace);
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void persistedPairSelectsGreptimeInEitherExecutorOrder(boolean victoriaFirst) {
        var console = console(victoriaFirst ? List.of(victoria, greptime) : List.of(greptime, victoria));
        var reader = new ScopedMetricWindowReader(console);
        for (String selected : List.of(SQL, PROM)) {
            String spec = expression(SQL.equals(selected) ? PROM : SQL);
            assertEquals(List.of(Map.of("team", "blue", "__value__", 17D)), reader.readAt("home", spec, selected, END));
        }
        assertEquals(List.of(GREPTIME_RANGE, GREPTIME_RANGE), requests.stream().map(URI::getPath).toList());
        assertTrue(requests.stream().allMatch(uri -> List.of(uri.getQuery().split("&")).contains("limit=33")), requests::toString);
        var ordinary = console.query(MetricWindowThreshold.parse(expression(PROM), SQL).request("home", END, 60));
        assertEquals(victoriaFirst ? "VictoriaMetrics" : PROM, ordinary.getDatasource());
        assertEquals(victoriaFirst ? RANGE : GREPTIME_RANGE, requests.getLast().getPath());
        assertTrue(List.of(requests.getLast().getQuery().split("&")).contains("limit=32"), requests::toString);
        for (URI uri : requests) {
            assertTrue(uri.getQuery().contains("hertzbeat_workspace_id=\"home\""), uri::toString);
        }
    }

    @Test
    void partialMatrixCannotFireOrResolveWeightedThreshold() {
        var console = console(List.of(greptime));
        var reader = new ScopedMetricWindowReader(console);
        String spec = expression(PROM).replace("load", "partial_load");
        assertThrows(AlertExpressionException.class, () -> reader.readAt("home", spec, SQL, END));
        var request = MetricWindowThreshold.parse(spec, SQL).request("home", END, 60);
        assertEquals(1, console.query(request).getResults().getFrames().size());
    }

    @Test
    void missingBoundExecutorNeverQueriesTheOtherProvider() {
        var console = console(List.of(victoria));
        var reader = new ScopedMetricWindowReader(console);
        assertThrows(AlertExpressionException.class, () -> reader.readAt("home", expression(PROM), SQL, END));
        assertThrows(AlertExpressionException.class, () -> reader.readAt("home", expression(SQL), PROM, END));
        assertTrue(requests.isEmpty(), requests::toString);
        var ordinary = console.query(MetricWindowThreshold.parse(expression(PROM), SQL).request("home", END, 60));
        assertEquals("VictoriaMetrics", ordinary.getDatasource());
        assertEquals(List.of(RANGE), requests.stream().map(URI::getPath).toList());
    }
}
