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

package org.apache.hertzbeat.warehouse.db;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.net.URI;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQuery;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.apache.hertzbeat.warehouse.store.history.tsdb.vm.PromQlQueryContent;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.client.response.MockRestResponseCreators;
import org.springframework.web.client.RestTemplate;

class GreptimeOrdinaryPercentileTest {
    private static final long TICK = 1796524860000L;
    private static final String SELECTOR = "{hertzbeat_workspace_id=\"default\", __name__=\"latency_ms\", team=\"exact\"}";
    private static final String INNER = "sum by (team, __name__) (" + SELECTOR + ")";
    private static final String GRAPH = "histogram_quantile(0.95, " + INNER + ")";
    private static final String RULE = "max_over_time((((" + GRAPH + ") > -Inf) < +Inf)[300s:10s])";
    private static final String REPORT = """
            {"schema":0,"sum":null,"zero_threshold":0,"count_f64":100,"zero_count_f64":0,
             "positive_span_offsets":[7],"positive_span_lengths":[2],"positive_buckets_f64":[95,5],
             "negative_span_offsets":[],"negative_span_lengths":[],"negative_buckets_f64":[],"custom_values":[]}
            """;
    private static final String COLUMNAR = """
            {"output":[{"records":{"schema":{"column_schemas":[
              {"name":"team","data_type":"String"},{"name":"greptime_timestamp","data_type":"TimestampMillisecond"},
              {"name":"greptime_native_histogram","data_type":"Struct<histogram>"}]},
              "rows":[["exact",1796524860000,%s]],"total_rows":1}}]}
            """.formatted(REPORT);
    private static final String SCALAR = """
            {"status":"success","data":{"resultType":"%s","result":[{"metric":{"team":"exact","__name__":"latency_ms"},%s}]}}
            """;

    private GreptimeQueryGuard guard;
    private MockRestServiceServer server;
    private GreptimePromqlQueryExecutor provider;

    @BeforeEach
    void setUp() {
        var properties = mock(GreptimeProperties.class);
        when(properties.httpEndpoint()).thenReturn("http://greptime");
        when(properties.database()).thenReturn("workspace_metrics");
        var http = new RestTemplate();
        server = MockRestServiceServer.bindTo(http).build();
        guard = new GreptimeQueryGuard(1, Duration.ofSeconds(2), Duration.ofMillis(10));
        provider = new GreptimePromqlQueryExecutor(properties, http, guard);
    }

    @AfterEach
    void close() {
        guard.close();
    }

    private void storedReply(boolean range) {
        server.expect(request -> assertTrue(request.getURI().getQuery().contains("db=workspace_metrics"))).andRespond(request -> {
            URI uri = request.getURI();
            String body = uri.getPath().equals("/v1/promql") ? COLUMNAR : range
                    ? SCALAR.formatted("matrix", "\"values\":[[1796524860,\"67108864.0\"]]")
                    : SCALAR.formatted("vector", "\"value\":[1796524860,\"67108864.0\"]");
            return MockRestResponseCreators.withSuccess(body, MediaType.APPLICATION_JSON).createResponse(request);
        });
    }

    @Test
    void rangeUsesTheObservedUpperBoundWithAnOmittedSum() {
        storedReply(true);
        var query = DatasourceQuery.builder().refId("graph").expr(GRAPH).timeType("range")
                .start(TICK - 60000).end(TICK + 60000).step("10s").limit(32).build();
        var frame = provider.query(query).getFrames().getFirst();
        assertEquals(128, Double.parseDouble(frame.getData().getFirst()[1].toString()));
        assertEquals("latency_ms", frame.getSchema().getLabels().get("__name__"));
        assertEquals(TICK, frame.getData().getFirst()[0]);
        server.verify();
    }

    @Test
    void nestedGraphAndSavedMaximumUseTheCorrectInnerPercentile() {
        String nested = "max_over_time((" + GRAPH + ")[300s:60s])";
        storedReply(true);
        storedReply(false);
        var query = DatasourceQuery.builder().expr(nested).timeType("range").start(TICK).end(TICK + 300000).step("300s").build();
        var rows = provider.query(query).getFrames().getFirst().getData();
        assertEquals(128, Double.parseDouble(rows.getFirst()[1].toString()));
        assertEquals(1, rows.size());
        assertEquals(TICK, rows.getFirst()[0]);
        assertEquals(128, Double.parseDouble(provider.executeAt(RULE.replace(GRAPH, nested), TICK + 5123).getFirst().get("__value__").toString()));
        server.verify();
    }

    @Test
    void savedMaximumUsesTheSameOrdinarySamples() {
        storedReply(false);
        var rows = provider.executeAt(RULE, TICK + 5123);
        assertEquals(List.of("exact"), rows.stream().map(r -> r.get("team")).toList());
        assertEquals(128, Double.parseDouble(rows.getFirst().get("__value__").toString()));
        assertEquals("latency_ms", rows.getFirst().get("__name__"));
        server.verify();
    }

    @Test
    void convertsThePlottedPercentileBeforeTheSavedThreshold() {
        storedReply(false);
        String nested = "max_over_time((" + GRAPH + ")[300s:60s])";
        String expression = RULE.replace(GRAPH, "((" + nested + ") * 0.001)");
        var rows = provider.executeAt(expression, TICK + 5123);
        assertEquals(0.128, Double.parseDouble(rows.getFirst().get("__value__").toString()));
        assertEquals(Set.of("team", "__timestamp__", "__value__"), rows.getFirst().keySet());
        server.verify();
    }

    @ParameterizedTest
    @CsvSource({"300,,128", "0,2,256"})
    void readsShiftedAndScaledNestedPercentiles(int offsetSeconds, Integer factor, double expected) {
        String offset = offsetSeconds == 0 ? "" : " offset " + offsetSeconds + "s";
        String operand = INNER.replace(SELECTOR, "sum_over_time(" + SELECTOR + "[60s]" + offset + ")");
        String nested = "max_over_time((" + GRAPH.replace(INNER, operand) + ")[300s:60s])";
        String output = factor == null ? nested : "((((" + nested + ") > -Inf) < +Inf)) * (" + factor + ")";
        String saved = "max_over_time((((" + output + ") > -Inf) < +Inf)[900s:300s])";
        long tick = TICK + offsetSeconds * 1000L;
        server.expect(request -> {
            assertEquals("/v1/promql", request.getURI().getPath());
            assertTrue(request.getURI().getQuery().contains("query=" + operand + "&"));
        }).andRespond(MockRestResponseCreators.withSuccess(
                COLUMNAR.replace(Long.toString(TICK), Long.toString(tick)), MediaType.APPLICATION_JSON));

        var row = provider.executeAt(saved, tick + 300_000).getFirst();
        assertEquals(expected, Double.parseDouble(row.get("__value__").toString()));
        assertEquals("exact", row.get("team"));
        assertEquals(factor == null ? Set.of("team", "__name__", "__timestamp__", "__value__")
                : Set.of("team", "__timestamp__", "__value__"), row.keySet());
        server.verify();
    }

    @ParameterizedTest
    @CsvSource({"divide,64", "repeat,256", "absolute,128", "gauge,135.5"})
    void evaluatesSavedChartFormulasOnTheMeasuredGrid(String operation, double expected) {
        String sum = INNER.replace(SELECTOR, "sum_over_time(" + SELECTOR + "[60s])");
        String source = "max_over_time((" + GRAPH.replace(INNER, sum) + ")[300s:60s])";
        String gauge = "max_over_time((" + sum.replace("latency_ms", "budget_ms") + ")[300s:60s])";
        String term = "(" + finite(source) + ")";
        String formula = switch (operation) {
            case "divide" -> term + " / (2)";
            case "repeat" -> term + " + " + term;
            case "absolute" -> "abs" + term;
            case "gauge" -> term + " + (" + finite(gauge) + ")";
            default -> throw new IllegalArgumentException(operation);
        };
        server.expect(request -> {
            assertEquals("/v1/promql", request.getURI().getPath());
            assertEquals("query=" + sum + "&start=1796524260&end=1796525100&step=60&db=workspace_metrics", request.getURI().getQuery());
        }).andRespond(MockRestResponseCreators.withSuccess(COLUMNAR, MediaType.APPLICATION_JSON));
        if ("gauge".equals(operation)) {
            long instant = Math.ceilDiv(TICK, 300_000L) * 300;
            String body = SCALAR.formatted("matrix", "\"values\":[[" + instant + ",\"7.5\"]]").replace("latency_ms", "budget_ms");
            server.expect(request -> {
                assertEquals("/v1/prometheus/api/v1/query_range", request.getURI().getPath());
                assertEquals("query=((" + gauge + ") > -Inf) < +Inf&start=1796524500&end=1796525100&step=300&db=workspace_metrics",
                        request.getURI().getQuery());
            }).andRespond(MockRestResponseCreators.withSuccess(body, MediaType.APPLICATION_JSON));
        }
        String saved = "max_over_time(" + finite(formula) + "[900s:300s])";
        var rows = provider.executeAt(saved, TICK + 300_000);
        assertEquals(1, rows.size());
        var row = rows.getFirst();
        assertEquals(expected, Double.parseDouble(row.get("__value__").toString()));
        assertEquals("exact", row.get("team"));
        assertEquals("absolute".equals(operation) ? Set.of("team", "__name__", "__timestamp__", "__value__")
                : Set.of("team", "__timestamp__", "__value__"), row.keySet());
        server.verify();
    }

    @Test
    void unsupportedNativeProjectionFailsBeforeTheScalarFallback() {
        assertThrows(IllegalStateException.class, () -> provider.executeAt("sort_desc(" + GRAPH + ")", TICK));
        assertThrows(IllegalStateException.class, () -> provider.executeAt(GRAPH + " + up unless down", TICK));
        assertThrows(IllegalStateException.class, () -> provider.executeAt(GRAPH + " + up == bool 0", TICK));
        server.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"classic_bucket", "plain_gauge"})
    void providerEvaluatesOrdinaryAndClassicExpressions(String metric) {
        String expression = "abs(" + ("plain_gauge".equals(metric) ? INNER : GRAPH).replace("latency_ms", metric) + ")";
        server.expect(request -> assertEquals("/v1/prometheus/api/v1/query", request.getURI().getPath()))
                .andRespond(MockRestResponseCreators.withSuccess(SCALAR.formatted("vector", "\"value\":[1796524860,\"7.5\"]"), MediaType.APPLICATION_JSON));
        assertEquals("7.5", provider.executeAt(expression, TICK).getFirst().get("__value__"));
        server.verify();
    }

    @Test
    void delegatesPercentileTextInsideAnOrdinaryPromqlComment() {
        String expression = "sum(up) # disabled: " + GRAPH;
        server.expect(request -> assertEquals("/v1/prometheus/api/v1/query", request.getURI().getPath()))
                .andRespond(MockRestResponseCreators.withSuccess(SCALAR.formatted("vector", "\"value\":[1796524860,\"1\"]"), MediaType.APPLICATION_JSON));
        assertEquals("1", provider.executeAt(expression, TICK).getFirst().get("__value__"));
        server.verify();
    }

    @Test
    void respectsPromqlPowerPrecedenceInAnEditedRule() {
        storedReply(false);
        var row = provider.executeAt("-(" + GRAPH + ") ^ 2", TICK).getFirst();
        assertEquals(-16384, Double.parseDouble(row.get("__value__").toString()));
        server.verify();
    }

    @ParameterizedTest
    @CsvSource({"==,0", "!=,1"})
    void appliesEqualityAfterAddingThePeerVector(String operator, int expectedSize) {
        String peer = INNER.replace("latency_ms", "budget_ms");
        storedReply(false);
        server.expect(request -> assertTrue(request.getURI().getQuery().startsWith("query=" + peer + "&")))
                .andRespond(MockRestResponseCreators.withSuccess(
                        SCALAR.formatted("matrix", "\"values\":[[1796524860,\"0\"]]"), MediaType.APPLICATION_JSON));
        var result = provider.executeAt(GRAPH + " + " + peer + " " + operator + " 0", TICK);
        assertEquals(expectedSize, result.size());
        server.verify();
    }

    @Test
    void keepsExplicitComparisonInsideTheProviderOperand() {
        String peer = INNER.replace("latency_ms", "budget_ms") + " == 0";
        storedReply(false);
        server.expect(request -> assertTrue(request.getURI().getQuery().startsWith("query=" + peer + "&")))
                .andRespond(MockRestResponseCreators.withSuccess(
                        SCALAR.formatted("matrix", "\"values\":[[1796524860,\"0\"]]"), MediaType.APPLICATION_JSON));
        var result = provider.executeAt(GRAPH + " + (" + peer + ")", TICK);
        assertEquals("128.0", result.getFirst().get("__value__"));
        server.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"2", "(1 + 1)", "((3 - 1) ^ 2 / 2)", "(5 % 3)"})
    void retainsSeriesLabelsForScalarArithmetic(String divisor) {
        storedReply(false);
        var row = provider.executeAt(GRAPH + " / " + divisor, TICK).getFirst();
        assertEquals("64.0", row.get("__value__"));
        assertEquals("exact", row.get("team"));
        server.verify();
    }

    @Test
    void preservesScalarResponseConstructorsAndRejectsMixedMatrices() {
        var sample = new PromQlQueryContent.ContentData.Content(Map.of("team", "exact"), null, List.<Object[]>of(new Object[]{TICK, "1"}));
        var response = new PromQlQueryContent("success", new PromQlQueryContent.ContentData("matrix", List.of(sample)));
        assertTrue(response.completeScalarMatrix());
        sample.setHistograms(List.<Object[]>of(new Object[]{TICK, Map.of()}));
        assertFalse(response.completeScalarMatrix());
    }

    @Test
    void stopsAtTheLastFilteredSampleWithoutAdvancingPastTheGrid() {
        long end = Long.MAX_VALUE - 10;
        var grid = new GreptimePercentileWindow.Grid(end, end, 100);
        var window = new GreptimePercentileWindow("max", 5, 1, true);
        assertTrue(window.evaluate(new TreeMap<>(Map.of(end, Double.NaN)), grid, 0).isEmpty());
        var gap = new GreptimePercentileWindow.Grid(0, 50, 1);
        var samples = new TreeMap<>(Map.of(0L, Double.NaN, 35L, 4.0, 50L, Double.NaN));
        assertEquals(Set.of(35L, 36L, 37L, 38L, 39L), window.evaluate(samples, gap, 5).keySet());
    }

    private static String finite(String expression) {
        return "(((" + expression + ") > -Inf) < +Inf)";
    }

    @Test
    void rejectsMismatchedAndUnclosedNativeFormulaDelimiters() {
        String dividend = "(" + finite(GRAPH) + ")";
        for (String malformed : List.of(dividend + " / (2]", dividend + " / (2", dividend + " / (2))")) {
            assertThrows(IllegalStateException.class, () -> provider.executeAt(malformed, TICK));
        }
        String quoted = dividend.replace("exact", "group )]{") + " / (2)";
        storedReply(false);
        assertEquals("64.0", provider.executeAt(quoted, TICK).getFirst().get("__value__"));
        server.verify();
    }

    @Test
    void requiresBothInputsAtTheSameTickAndWithTheSameTags() {
        String expression = RULE.replace(GRAPH, GRAPH + " + " + INNER.replace("latency_ms", "budget_ms"));
        String peer = """
                {"status":"success","data":{"resultType":"matrix","result":[
                  {"metric":{"team":"other"},"values":[[1796524860,"7.5"]]},
                  {"metric":{"team":"exact"},"values":[[1796524870,"7.5"]]}]}}
                """;
        server.expect(req -> assertEquals("/v1/promql", req.getURI().getPath()))
                .andRespond(MockRestResponseCreators.withSuccess(COLUMNAR, MediaType.APPLICATION_JSON));
        server.expect(req -> assertEquals("/v1/prometheus/api/v1/query_range", req.getURI().getPath()))
                .andRespond(MockRestResponseCreators.withSuccess(peer, MediaType.APPLICATION_JSON));
        assertEquals(List.of(), provider.executeAt(expression, TICK + 10000));
        server.verify();
    }

    @Test
    void returnsTheUpperBoundAtFractionalCumulativeRank() {
        var histogram = JsonUtil.fromJson(REPORT.replace("100", "10").replace("lengths\":[2]", "lengths\":[3]")
                .replace("95,5", "5.6,3.9,0.5"));
        assertEquals(256, GreptimeHistogramQuantile.evaluate(histogram, 0.95));
    }

    @Test
    void rejectsBucketMassExceedingTheDeclaredCount() {
        var inconsistent = JsonUtil.fromJson(REPORT.replace("100", "0"));
        assertThrows(IllegalStateException.class, () -> GreptimeHistogramQuantile.evaluate(inconsistent, 0.95));
    }

    @Test
    void preservesQuietAndUnmeasuredRanks() {
        var zero = JsonUtil.fromJson(REPORT.replace("100", "0").replace("95,5", "0,0"));
        assertTrue(Double.isNaN(GreptimeHistogramQuantile.evaluate(zero, 0.95)));
        var missing = JsonUtil.fromJson(REPORT.replace("100", "120"));
        assertTrue(Double.isNaN(GreptimeHistogramQuantile.evaluate(missing, 0.95)));
    }

    @Test
    void usesLinearCustomAndExponentialFractionalMasses() {
        var custom = JsonUtil.fromJson(REPORT.replace("\"schema\":0", "\"schema\":-53").replace("offsets\":[7]", "offsets\":[1]")
                .replace("custom_values\":[]", "custom_values\":[64,128,256]"));
        assertEquals(96, GreptimeHistogramQuantile.evaluate(custom, 0.475));
        var fractional = JsonUtil.fromJson(REPORT.replace("100", "1").replace("95,5", "0.95,0.05"));
        assertEquals(128, GreptimeHistogramQuantile.evaluate(fractional, 0.95));
        assertEquals(64 * Math.sqrt(2), GreptimeHistogramQuantile.evaluate(fractional, 0.475), 1e-12);
        var negative = JsonUtil.fromJson(REPORT.replace("positive", "swap").replace("negative", "positive").replace("swap", "negative"));
        assertEquals(-128, GreptimeHistogramQuantile.evaluate(negative, 0.05));
        var zeroBin = JsonUtil.fromJson(REPORT.replace("95,5", "0,0").replace("threshold\":0", "threshold\":2").replace("zero_count_f64\":0", "zero_count_f64\":100"));
        assertEquals(1, GreptimeHistogramQuantile.evaluate(zeroBin, 0.75));
    }

    @Test
    void rejectsPartialAndMalformedTypedReplies() {
        for (String response : List.of(COLUMNAR.replace("total_rows\":1", "total_rows\":2"),
                COLUMNAR.replace("Struct<histogram>", "Unknown"), COLUMNAR.replace("{\"output\"", "{\"warnings\":[\"partial\"],\"output\""))) {
            server.expect(req -> assertEquals("/v1/promql", req.getURI().getPath())).andRespond(
                    MockRestResponseCreators.withSuccess(response, MediaType.APPLICATION_JSON));
        }
        for (int i = 0; i < 3; i++) {
            assertThrows(IllegalStateException.class, () -> provider.executeAt(RULE, TICK));
        }
        server.verify();
    }

    @Test
    void retainsFractionalGraphTimesAndRequestedLimit() {
        var row = "[\"exact\",1796524860000," + REPORT + "]";
        String response = COLUMNAR.replace(row, row.replace("1796524860000", "1796524860123") + ","
                + row.replace("exact", "other").replace("1796524860000", "1796524860123")).replace("total_rows\":1", "total_rows\":2");
        server.expect(req -> assertTrue(req.getURI().getQuery().contains("start=1796524860.123"))).andRespond(
                MockRestResponseCreators.withSuccess(response, MediaType.APPLICATION_JSON));
        var query = DatasourceQuery.builder().expr(GRAPH).timeType("range").start(TICK + 123).end(TICK + 11123).step("10").limit(1).build();
        var frames = provider.query(query).getFrames();
        assertEquals(1, frames.size());
        assertEquals("exact", frames.getFirst().getSchema().getLabels().get("team"));
        assertEquals(TICK + 123, frames.getFirst().getData().getFirst()[0]);
    }

    @Test
    void reducesOnlySamplesInsideEachAlignedWindow() {
        var grid = new GreptimePercentileWindow.Grid(60000, 360000, 60000);
        var samples = new TreeMap<>(Map.of(0L, 1e30, 60000L, 64D, 120000L, 128D, 240000L, 256D));
        var expected = Map.of("max", 128D, "min", 64D, "sum", 192D, "avg", 96D, "count", 2D);
        expected.forEach((reducer, value) -> {
            var window = new GreptimePercentileWindow(reducer, 120000, 60000, false);
            var result = window.evaluate(samples, grid, 10);
            assertEquals(value, result.get(120000L));
            assertTrue(!result.containsKey(360000L));
        });
        var finite = new GreptimePercentileWindow("sum", 120000, 60000, true);
        assertEquals(new TreeMap<>(), finite.evaluate(new TreeMap<>(Map.of(60000L, Double.NaN)), grid, 10));
        assertThrows(IllegalStateException.class, () -> finite.evaluate(samples, grid, 1));
    }

    @Test
    void leavesClassicAndUnrelatedQueriesWithTheirProvider() {
        assertNull(GreptimePercentileQuery.parse(GRAPH.replace("latency_ms", "latency_bucket")));
        assertNull(GreptimePercentileQuery.parse(GRAPH + " + 1"));
        String alternatives = "(" + SELECTOR + " or " + SELECTOR.replace("exact", "group (#) or {region}") + ")";
        assertNotNull(GreptimePercentileQuery.parse(GRAPH.replace(SELECTOR, alternatives)));
        assertNull(GreptimePercentileQuery.parse(GRAPH.replace(SELECTOR, "(" + SELECTOR + " or " + SELECTOR.replace("latency_ms", "other") + ")")));
    }
}
