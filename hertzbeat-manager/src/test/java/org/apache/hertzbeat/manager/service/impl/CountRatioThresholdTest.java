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

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class CountRatioThresholdTest {
    private static final String PROVIDER = "greptime-sql";
    private static final String PLAN = """
            {"version":1,"input":{"query":"errors","groupBy":"team","aggregation":"sum","filter":"stream=failed",
            "temporalAggregation":"rollup_type_v1:as_count:raw","step":"10","serviceNamespace":"blue"},
            "countRatioDenominator":{"query":"requests","filter":"stream=total"},"scale":1,"sourceUnit":"{request}",
            "offsetSeconds":10,"windowSeconds":300,"reducer":"sum","comparator":">=","threshold":0}
            """;
    private final CollectorScopedMetricsQueryService console = mock(CollectorScopedMetricsQueryService.class);
    private final ScopedMetricWindowReader reader = new ScopedMetricWindowReader(console);

    @Test
    void sumsEachMeasuredGroupBeforeDividing() {
        when(console.queryCompleteGroups(any())).thenAnswer(call -> response(call.getArgument(0)));
        var rows = reader.readAt("owner", PLAN, PROVIDER, 410000);
        assertEquals(List.of(Map.of("team", "api", "__value__", 0.3), Map.of("team", "zero", "__value__", 0.0),
                Map.of("team", "disjoint", "__value__", 0.1)), rows);
        var below = reader.readAt("owner", PLAN.replace("\"threshold\":0", "\"threshold\":1"), PROVIDER, 410000);
        assertEquals(rows.size(), below.size());
        assertNull(below.getFirst().get("__value__"));
    }

    @Test
    void identicalSelectorsUseTheSameMeasuredSnapshot() {
        String same = PLAN.replace("requests", "errors").replace("stream=total", "stream=failed");
        when(console.queryCompleteGroups(any())).thenAnswer(call -> response(call.getArgument(0)));
        var ratios = reader.readAt("owner", same, PROVIDER, 410000);
        assertEquals(4, ratios.size());
        ratios.forEach(group -> assertEquals(1.0, group.get("__value__")));
        verify(console).queryCompleteGroups(any());
    }

    @Test
    void acceptsOnlyTheDocumentedCountWindow() {
        for (String invalid : List.of(PLAN.replace("\"reducer\":\"sum\"", "\"reducer\":\"avg\""), PLAN.replace("as_count", "as_rate"),
                PLAN.replace("\"scale\":1", "\"scale\":100"), PLAN.replace("requests", "derived.total"),
                PLAN.replace("\"requests\"", "\"requests\",\"groupBy\":\"host\""), PLAN.replace("\"scale\"", "\"factor\":1,\"scale\""),
                PLAN.replace("\"team\"", "\"__name__\""), PLAN.replace("\"sum\",\"filter\"", "\"avg\",\"filter\""))) {
            assertThrows(AlertExpressionException.class, () -> reader.validate(invalid, PROVIDER));
        }
        assertThrows(AlertExpressionException.class, () -> reader.validate(PLAN, "Greptime-promql"));
    }

    @Test
    void rejectsAnUnprovenSecondRead() {
        for (String mismatch : List.of("workspace", "range", "provider", "population", "unit", "metric", "labels", "duplicate")) {
            doAnswer(call -> {
                CollectorScopedMetricsQueryService.Request request = call.getArgument(0);
                var result = response(request);
                if ("requests".equals(request.query())) {
                    switch (mismatch) {
                        case "workspace" -> result.getContext().setWorkspaceId("other");
                        case "range" -> result.getContext().setEnd(request.end() + 1);
                        case "provider" -> result.setDatasource("Greptime-promql");
                        case "population" -> result.getStats().setTotalSeries(200);
                        case "unit" -> result.getResults().getFrames().getFirst().getSchema().getFields().getLast().setUnit("By");
                        case "metric" -> result.getResults().getFrames().getFirst().getSchema().getFields().getLast().setName("errors");
                        case "labels" -> result.getResults().getFrames().getFirst().getSchema().setLabels(null);
                        case "duplicate" -> result.getResults().getFrames().getLast().getSchema().setLabels(Map.of("team", "api"));
                        default -> throw new AssertionError(mismatch);
                    }
                }
                return result;
            }).when(console).queryCompleteGroups(any());
            assertThrows(AlertExpressionException.class, () -> reader.readAt("owner", PLAN, PROVIDER, 410000));
        }
    }

    private static OtlpMetricsConsoleDto response(CollectorScopedMetricsQueryService.Request request) {
        assertEquals("owner", request.workspaceId());
        assertEquals(100000L, request.start());
        assertEquals(400000L, request.end());
        assertEquals("blue", request.serviceNamespace());
        boolean numerator = "errors".equals(request.query());
        assertEquals(numerator ? "stream=failed" : "stream=total", request.filter());
        List<DatasourceQueryData.SchemaData> frames = new ArrayList<>();
        var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null),
                new DatasourceQueryData.MetricField(request.query(), "number", "{request}"));
        frames.add(frame(fields, "api", 100000, numerator ? new double[]{1, 2, 3, 4, 5} : new double[]{10, 10, 10, 10, 10}));
        frames.add(frame(fields, "zero", 120000, numerator ? 0 : 10));
        frames.add(frame(fields, "undefined", 120000, numerator ? 1 : 0));
        frames.add(frame(fields, numerator ? "only-left" : "only-right", 150000, 2));
        frames.add(frame(fields, "disjoint", numerator ? 100000 : 190000, numerator ? 1 : 10));
        var context = new OtlpMetricsConsoleDto.Context();
        context.setWorkspaceId(request.workspaceId());
        context.setStart(request.start());
        context.setEnd(request.end());
        return new OtlpMetricsConsoleDto(context, request.temporalAggregation(), PROVIDER, "type-modifier",
                new DatasourceQueryData("A", 200, null, frames), new OtlpMetricsConsoleDto.Stats(frames.size(), frames.size(), 190000L), null, null);
    }

    private static DatasourceQueryData.SchemaData frame(List<DatasourceQueryData.MetricField> fields, String team, long start, double... values) {
        var points = new ArrayList<Object[]>();
        for (int i = 0; i < values.length; i++) {
            points.add(new Object[]{start + i * 10000L, values[i]});
        }
        return new DatasourceQueryData.SchemaData(new DatasourceQueryData.MetricSchema(fields, Map.of("team", team), Map.of()), points);
    }
}
