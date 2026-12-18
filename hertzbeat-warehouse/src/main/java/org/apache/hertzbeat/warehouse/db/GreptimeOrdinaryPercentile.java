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

import java.math.BigDecimal;
import java.net.URI;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;
import org.apache.hertzbeat.warehouse.db.GreptimePercentileWindow.Grid;
import org.apache.hertzbeat.warehouse.store.history.tsdb.vm.PromQlQueryContent;
import org.apache.hertzbeat.warehouse.store.history.tsdb.vm.PromQlQueryContent.ContentData;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponentsBuilder;
import tools.jackson.core.StreamReadConstraints;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Uses the scoped PromQL operand and provider's evaluation grid, retaining the native bucket schema. */
final class GreptimeOrdinaryPercentile {
    private static final int MAX_ROWS = GreptimeFormulaValues.MAX_SAMPLES;
    private static final int MAX_BYTES = 32 * 1024 * 1024;
    private static final JsonMapper JSON = JsonMapper.builder(JsonFactory.builder().streamReadConstraints(
            StreamReadConstraints.builder().maxDocumentLength(MAX_BYTES).maxTokenCount(100L * MAX_ROWS).build()).build())
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();
    private final String endpoint;
    private final RestTemplate http;

    GreptimeOrdinaryPercentile(String endpoint, RestTemplate http) {
        this.endpoint = endpoint;
        this.http = http;
    }

    private static final class Budget {
        private int bytes = MAX_BYTES;
        private int rows = MAX_ROWS;

        void rows(int count) {
            require(count <= rows);
            rows -= count;
        }
    }

    PromQlQueryContent read(GreptimePercentileFormula.Node expression, MultiValueMap<String, String> params, HttpHeaders headers) {
        boolean range = params.containsKey("start");
        String instant = params.getFirst("time");
        if (instant == null) {
            instant = BigDecimal.valueOf(System.currentTimeMillis(), 3).toPlainString();
        }
        Grid grid = range ? Grid.requested(params.getFirst("start"), params.getFirst("end"), params.getFirst("step"))
                : Grid.requested(instant, instant, "1s");
        var budget = new Budget();
        var evaluation = new GreptimeFormulaEvaluation((source, input) -> readSource(source, input, params.getFirst("db"), headers, budget));
        var groups = evaluation.evaluate(expression, grid).groups();
        int limit = params.containsKey("limit") ? Integer.parseInt(params.getFirst("limit")) : Integer.MAX_VALUE;
        return response(groups, range, instant, limit);
    }

    private GreptimeFormulaValues readSource(GreptimePercentileFormula.Source source, Grid grid, String db, HttpHeaders headers, Budget budget) {
        var query = source.percentile();
        if (query != null) {
            var body = reply(rangeUri("/v1/promql", query.operand(), grid, db), headers, budget);
            require(body.path("output").isArray() && body.path("output").size() == 1);
            var records = body.path("output").get(0).path("records");
            var rows = records.path("rows");
            require(rows.isArray());
            budget.rows(rows.size());
            var groups = samples(query, grid, records);
            if (groups != null) {
                return GreptimeFormulaValues.vector(groups);
            }
        }
        // An ordinary scalar operand (including classic buckets) keeps its complete provider expression and labels.
        var body = reply(rangeUri("/v1/prometheus/api/v1/query_range", source.expression(), grid, db), headers, budget);
        var result = JSON.treeToValue(body, PromQlQueryContent.class);
        require(result != null && result.completeScalarMatrix());
        var groups = new LinkedHashMap<Map<String, String>, NavigableMap<Long, Double>>();
        for (var series : result.getData().getResult()) {
            require(series.getMetric() != null && series.getValues() != null && series.getMetric().values().stream().noneMatch(java.util.Objects::isNull));
            var values = new TreeMap<Long, Double>();
            require(groups.putIfAbsent(series.getMetric(), values) == null);
            budget.rows(series.getValues().size());
            for (var point : series.getValues()) {
                require(point != null && point.length == 2 && point[0] instanceof Number && point[1] instanceof String);
                long tick = new BigDecimal(point[0].toString()).movePointRight(3).longValueExact();
                double value = switch ((String) point[1]) {
                    case "+Inf", "Inf" -> Double.POSITIVE_INFINITY;
                    case "-Inf" -> Double.NEGATIVE_INFINITY;
                    default -> Double.parseDouble((String) point[1]);
                };
                require(onGrid(tick, grid) && values.put(tick, value) == null);
            }
        }
        return GreptimeFormulaValues.vector(groups);
    }

    private URI rangeUri(String path, String expression, Grid grid, String db) {
        var uri = UriComponentsBuilder.fromUriString(endpoint).path(path)
                .queryParam("query", "{operand}").queryParam("start", grid.seconds(grid.first()))
                .queryParam("end", grid.seconds(grid.last())).queryParam("step", grid.seconds(grid.step()));
        if (db != null) {
            uri.queryParam("db", db);
        }
        return uri.encode().buildAndExpand(expression).toUri();
    }

    private static boolean onGrid(long tick, Grid grid) {
        return tick >= grid.first() && tick <= grid.last() && Math.floorMod(tick - grid.first(), grid.step()) == 0;
    }

    private static Map<Map<String, String>, NavigableMap<Long, Double>> samples(GreptimePercentileQuery query, Grid grid, JsonNode records) {
        var columns = records.path("schema").path("column_schemas");
        var rows = records.path("rows");
        require(columns.isArray() && !columns.isEmpty() && rows.isArray() && records.path("total_rows").asLong(-1) == rows.size()
                && rows.size() <= MAX_ROWS);
        int histogram = -1;
        int timestamp = -1;
        boolean scalar = false;
        var labels = new LinkedHashMap<Integer, String>();
        for (int i = 0; i < columns.size(); i++) {
            String type = columns.get(i).path("data_type").asString("");
            String name = columns.get(i).path("name").asString("");
            if (type.startsWith("Struct<")) {
                require(histogram == -1);
                histogram = i;
            } else if ("greptime_timestamp".equals(name) && "TimestampMillisecond".equals(type)) {
                require(timestamp == -1);
                timestamp = i;
            } else if ("String".equals(type)) {
                require(!name.isEmpty() && !labels.containsValue(name));
                labels.put(i, name);
            } else if ("Float64".equals(type)) {
                scalar = true;
            }
        }
        if (histogram == -1) {
            // A scalar operand retains the provider's own scalar/empty semantics.
            require(scalar && timestamp != -1 && columns.size() == labels.size() + 2);
            return null;
        }
        require(timestamp != -1 && columns.size() == labels.size() + 2);
        var groups = new LinkedHashMap<Map<String, String>, NavigableMap<Long, Double>>();
        for (var row : rows) {
            require(row.isArray() && row.size() == columns.size() && row.get(timestamp).isIntegralNumber());
            var key = new HashMap<String, String>();
            key.put("__name__", query.metric());
            labels.forEach((index, label) -> {
                var value = row.get(index);
                if (!value.isNull()) {
                    require(value.isString() && (!"__name__".equals(label) || query.metric().equals(value.stringValue())));
                    key.put(label, value.stringValue());
                }
            });
            var samples = groups.computeIfAbsent(key, ignored -> new TreeMap<>());
            double value = GreptimeHistogramQuantile.evaluate(row.get(histogram), query.quantile());
            long tick = row.get(timestamp).longValue();
            require(onGrid(tick, grid) && samples.put(tick, value) == null);
        }
        return groups;
    }

    private static PromQlQueryContent response(Map<Map<String, String>, NavigableMap<Long, Double>> groups, boolean range, String instant, int limit) {
        var result = new ArrayList<ContentData.Content>();
        for (var group : groups.entrySet()) {
            var content = new ContentData.Content();
            content.setMetric(group.getKey());
            var samples = group.getValue();
            if (samples.isEmpty()) {
                continue;
            }
            if (range) {
                content.setValues(samples.entrySet().stream().map(p -> new Object[]{p.getKey(), Double.toString(p.getValue())}).toList());
            } else {
                require(samples.size() == 1);
                content.setValue(new Object[]{Double.parseDouble(instant), Double.toString(samples.firstEntry().getValue())});
            }
            result.add(content);
            if (result.size() == limit) {
                break;
            }
        }
        return new PromQlQueryContent("success", new ContentData(range ? "matrix" : "vector", result));
    }

    private JsonNode reply(URI uri, HttpHeaders headers, Budget budget) {
        // Bound all provider replies for this evaluation before allocating their rows and buckets.
        var body = http.execute(uri, HttpMethod.GET, request -> request.getHeaders().putAll(headers), response -> {
            require(response.getStatusCode().is2xxSuccessful());
            byte[] bytes = response.getBody().readNBytes(budget.bytes + 1);
            require(bytes.length <= budget.bytes);
            budget.bytes -= bytes.length;
            return JSON.readTree(bytes);
        });
        require(body != null && body.isObject() && !body.hasNonNull("error")
                && (!body.has("code") || body.get("code").isIntegralNumber() && body.get("code").longValue() == 0)
                && unannotated(body, "warnings") && unannotated(body, "infos"));
        return body;
    }

    private static boolean unannotated(JsonNode response, String key) {
        return !response.hasNonNull(key) || response.get(key).isArray() && response.get(key).isEmpty();
    }

    private static void require(boolean valid) {
        if (!valid) {
            throw new IllegalStateException("Incomplete native percentile response");
        }
    }
}
