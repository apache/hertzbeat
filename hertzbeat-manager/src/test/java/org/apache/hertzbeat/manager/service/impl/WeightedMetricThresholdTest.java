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

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.apache.hertzbeat.alert.service.MetricWindowGroup;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.doAnswer;

/** The cadence decision belongs to each scoped rolling read, including its ordinary fallback. */
class WeightedMetricThresholdTest {
    private static final String SQL = "greptime-sql";

    private static final String PROM = "Greptime-promql";

    private static final String AUTO = "rollup_auto_weighted_v1:";

    private static final String EXPLICIT = "rollup_weighted_v1:";

    private static final String FIXED = "rollup_v2:{\"mode\":\"fixed\",\"aggregation\":\"avg\",\"intervalSeconds\":10}";

    private final CollectorScopedMetricsQueryService console = mock(CollectorScopedMetricsQueryService.class);

    private final ScopedMetricWindowReader reader = new ScopedMetricWindowReader(console);

    private static String plan(String control, String alternate) {
        return plan(control, alternate, null);
    }

    private static String plan(String control, String alternate, String operation) {
        var input = new HashMap<>(Map.of("query", "load", "aggregation", "sum", "groupBy", "team", "step", "10", "temporalAggregation", control));
        if (operation != null) {
            input.put("operationName", operation);
        }
        var spec = new HashMap<String, Object>(Map.of("version", 1, "input", input, "offsetSeconds", 0, "windowSeconds", 60,
                "sourceUnit", "ms", "scale", 0.001, "reducer", "max", "threshold", 0, "comparator", ">="));
        if (alternate != null) {
            spec.put("alternateProvider", alternate);
        }
        return JsonUtil.toJson(spec);
    }

    private void response(String mode, String provider, String query, Map<String, String> labels, Object value) {
        response(mode, provider, query, labels, value, 1);
    }

    private void response(String mode, String provider, String query, Map<String, String> labels, Object value, int count) {
        var stub = doAnswer(invocation -> {
            CollectorScopedMetricsQueryService.Request request = invocation.getArgument(0);
            assertEquals("home", request.workspaceId());
            assertEquals(60000, request.end() - request.start());
            var fields = List.of(new DatasourceQueryData.MetricField("__ts__", "time", null),
                    new DatasourceQueryData.MetricField("promql".equals(mode) ? "__value__" : "load", "number", "ms"));
            var frames = IntStream.range(0, count).mapToObj(index -> {
                var group = new HashMap<>(labels);
                if (count > 1) {
                    group.put("team", "group-" + index);
                }
                return new DatasourceQueryData.SchemaData(new DatasourceQueryData.MetricSchema(fields, group, Map.of()),
                        List.<Object[]>of(new Object[]{request.end(), value}));
            }).toList();
            var context = new OtlpMetricsConsoleDto.Context();
            context.setStart(request.start());
            context.setEnd(request.end());
            context.setWorkspaceId(request.workspaceId());
            return new OtlpMetricsConsoleDto(context, query, provider, mode, new DatasourceQueryData("A", 200, null, frames),
                    new OtlpMetricsConsoleDto.Stats(count, count, request.end()), null, null);
        });
        stub.when(console).queryCompleteGroups(any());
    }

    @Test
    void weightedWritesCheckTheirFullWindowAndCanUseTheAutomaticFallback() {
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("home");
        try {
            var failure = doAnswer(invocation -> {
                CollectorScopedMetricsQueryService.Request request = invocation.getArgument(0);
                assertEquals("home", request.workspaceId());
                assertEquals(60000L, request.end() - request.start());
                throw new IllegalArgumentException("Physical sample budget exceeded");
            });
            failure.when(console).queryCompleteGroups(any());
            assertThrows(AlertExpressionException.class, () -> reader.validate(plan(EXPLICIT + "raw", null), SQL));
            assertThrows(AlertExpressionException.class, () -> reader.validate(plan(AUTO + "raw", PROM), SQL));
            response("promql", PROM, "load", Map.of("team", "blue"), "0");
            reader.validate(plan(AUTO + "raw", PROM), SQL);
        } finally {
            AuthTokenRequestContext.clear();
        }
    }

    @Test
    void pinsBothProtocolsAndKeepsOneGroupWhenCadenceChanges() {
        String control = AUTO + "raw";
        String expression = plan(control, SQL);
        response("promql", PROM, "sum by(team,__name__) (load)", Map.of("team", "blue", "__name__", "load"), "40");
        var first = assertInstanceOf(MetricWindowGroup.class, reader.readScheduled("home", expression, PROM).getFirst());
        assertEquals(Map.of("team", "blue", "__value__", 0.04), first);
        response("weighted", SQL, control, Map.of("team", "blue"), 0D);
        var second = assertInstanceOf(MetricWindowGroup.class, reader.readScheduled("home", expression, PROM).getFirst());
        assertEquals(Map.of("team", "blue", "__value__", 0D), second);
        assertEquals(first.fingerprint(9), second.fingerprint(9));
        assertThrows(AlertExpressionException.class, () -> reader.readScheduled("home", expression, SQL));
        assertEquals(second, reader.readScheduled("home", plan(control, PROM), SQL).getFirst());
    }

    @Test
    void fixedAutomaticFallbackUsesOnlyItsMatchingSqlRollup() {
        String control = AUTO + FIXED;
        String expression = plan(control, null);
        String summary = JsonUtil.toJson(Map.of("query", "load", "temporalAggregation", FIXED, "aggregation", "sum", "groupBy", "team"));
        response("rollup", SQL, summary, Map.of("team", "blue"), 16D);
        assertEquals(0.016, reader.readScheduled("home", expression, SQL).getFirst().get("__value__"));
        response("rollup", SQL, summary.replace("team", "region"), Map.of("team", "blue"), 16D);
        assertThrows(AlertExpressionException.class, () -> reader.readScheduled("home", expression, SQL));
        response("weighted", SQL, control, Map.of("team", "blue"), 5D);
        assertEquals(0.005, reader.readScheduled("home", expression, SQL).getFirst().get("__value__"));
    }

    @Test
    void operationScopeRequiresAllAliasesWhenTheCadenceSelectsTheOrdinaryReader() {
        String control = AUTO + "raw";
        String expression = plan(control, PROM, "/files");
        response("weighted", SQL, control, Map.of("team", "both"), 11D);
        assertEquals(0.011, reader.readScheduled("home", expression, SQL).getFirst().get("__value__"));
        String query = "sum by (team, __name__) (({__name__=\"load\", operation_name=\"/files\"} or "
                + "{__name__=\"load\", http_route=\"/files\"}))";
        response("promql", PROM, query, Map.of("team", "route"), "64");
        assertEquals(Map.of("team", "route", "__value__", 0.064), reader.readScheduled("home", expression, SQL).getFirst());
    }

    @Test
    void completeFallbackIncludesTheLastAllowedGroup() {
        String control = AUTO + "raw";
        String expression = plan(control, SQL);
        response("promql", PROM, "load", Map.of("__name__", "load"), "0", 31);
        assertEquals(31, reader.readScheduled("home", expression, PROM).size());
        response("promql", PROM, "load", Map.of("__name__", "load"), "0", 32);
        assertEquals(32, reader.readScheduled("home", expression, PROM).size());
        response("weighted", SQL, control, Map.of(), 0D, 32);
        assertEquals(32, reader.readScheduled("home", expression, PROM).size());
    }

    @Test
    void explicitWeightingAndAutomaticFallthroughRejectUnexpectedSources() {
        String control = EXPLICIT + "raw";
        response("weighted", SQL, control, Map.of("team", "blue"), 16D);
        assertEquals(0.016, reader.readScheduled("home", plan(control, null), SQL).getFirst().get("__value__"));
        response("promql", PROM, "load", Map.of("team", "blue", "__name__", "other_metric"), "0");
        assertThrows(AlertExpressionException.class, () -> reader.readScheduled("home", plan(control, null), SQL));
        assertThrows(AlertExpressionException.class, () -> reader.readScheduled("home", plan(AUTO + "raw", SQL), PROM));
        response("promql", "Another-promql", "load", Map.of("team", "blue", "__name__", "load"), "0");
        assertThrows(AlertExpressionException.class, () -> reader.readScheduled("home", plan(AUTO + "raw", SQL), PROM));
        assertThrows(AlertExpressionException.class, () -> reader.validate(plan(AUTO + "raw", "Another-promql"), SQL));
        assertThrows(AlertExpressionException.class, () -> reader.validate(plan(control, PROM), SQL));
        assertThrows(AlertExpressionException.class, () -> reader.validate(plan(EXPLICIT + "rollup_max_10", null), SQL));
        assertThrows(AlertExpressionException.class, () -> reader.validate(plan(control, null).replace("60", "12000"), SQL));
    }
}
