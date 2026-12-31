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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Duration;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsConsoleDto;
import org.apache.hertzbeat.observability.metrics.service.CollectorScopedMetricsQueryService;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** Replays the same admitted metric request and checks retained native measurements and their provenance. */
class IncidentGraphEvidenceTest {
    private static final JsonMapper JSON = new JsonMapper();
    private static final String FRAMES = """
            [{"schema":{"fields":[{"name":"t","type":"time","unit":null},{"name":"v","type":"number","unit":"ms"}],
            "labels":{"team":"harbor"},"meta":null},"data":[[1000,-1],[2000,0]]}]
            """;
    private final CollectorScopedMetricsQueryService provider = mock(CollectorScopedMetricsQueryService.class);
    private final IncidentGraphEvidence evidence = new IncidentGraphEvidence(provider,
            new ObservabilityQueryAdmissionService(1, 1, 1, 1, 1, Duration.ZERO), new PersesDashboardDocumentValidator());

    @Test
    void rechecksTheGeneratingQueryWithinTheAuthenticatedWorkspace() {
        when(provider.query(any())).thenAnswer(invocation -> {
            CollectorScopedMetricsQueryService.Request request = invocation.getArgument(0);
            assertEquals("owned", request.workspaceId());
            assertEquals("checkout", request.serviceNamespace());
            assertEquals("team", request.groupBy());
            assertEquals(2000L, request.end());
            return console();
        });
        evidence.verify("owned", signal());
    }

    @Test
    void receiptWindowUsesTheMeasuredSamplesAsItsAuthoredRow() {
        var data = receiptSignal();
        var source = console();
        source.setQueryMode("observations");
        when(provider.query(any())).thenAnswer(invocation -> {
            CollectorScopedMetricsQueryService.Request request = invocation.getArgument(0);
            assertEquals("rollup_samples:raw", request.temporalAggregation());
            assertEquals("orders-api", request.serviceName());
            return source;
        });
        evidence.verify("owned", data);
        ((tools.jackson.databind.node.ArrayNode) data.at("/reads/0/frames/0/data/0")).set(1, JSON.readTree("99"));
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", data)).getStatusCode().value());
    }

    @Test
    void observationReadCannotReplaceAnOrdinaryRowOrChangeTheReceiptScope() {
        var ordinary = receiptSignal();
        ((ObjectNode) ordinary.get("query")).remove("intakeProfileId");
        var shifted = receiptSignal();
        ((ObjectNode) shifted.at("/reads/0/params")).put("start", "999");
        var changed = receiptSignal();
        ((ObjectNode) changed.at("/reads/0/params")).put("environment", "production");
        var otherFilter = receiptSignal();
        var query = (ObjectNode) otherFilter.get("query");
        var plan = JSON.readTree(query.get("metricPlan").asString());
        ((ObjectNode) plan.at("/queries/0")).put("metricFilter", "region=west");
        query.put("metricFilter", "region=west").put("metricPlan", plan.toString());
        ((ObjectNode) otherFilter.at("/reads/0/params")).put("filter", "region=west");
        for (var invalid : new JsonNode[]{ordinary, shifted, changed, otherFilter}) {
            assertEquals(400, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", invalid)).getStatusCode().value());
        }
        verifyNoInteractions(provider);
    }

    private static JsonNode receiptSignal() {
        var data = signal();
        var query = (ObjectNode) data.get("query");
        var params = (ObjectNode) data.at("/reads/0/params");
        String filter = "hertzbeat_collector_id=~\"^$\"";
        var plan = JSON.createObjectNode().put("version", 1);
        plan.putArray("queries").addObject().put("refId", "a").put("metric", "orders").put("groupBy", "team")
                .put("autoWeight", false).put("metricFilter", filter).put("aggregation", "").put("step", "");
        plan.putArray("formulas");
        query.put("serviceName", "orders-api").put("environment", "dev").put("intakeProfileId", "server-direct")
                .put("metricFilter", filter).put("metricPlan", plan.toString());
        params.put("serviceName", "orders-api").put("environment", "dev").put("filter", filter)
                .put("temporalAggregation", "rollup_samples:raw");
        ((ObjectNode) data.at("/reads/0")).put("queryMode", "observations");
        return data;
    }

    @Test
    void substitutedValuesAndUnitsOrFailedProviderCannotBecomeEvidence() {
        var source = console();
        when(provider.query(any())).thenReturn(source);
        for (String substitute : new String[]{"other", "ms changed"}) {
            var changed = signal();
            ((ObjectNode) changed.at("/reads/0/frames/0/schema/fields/1")).put("unit", substitute);
            assertEquals(409, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", changed)).getStatusCode().value());
        }
        var changed = signal();
        ((tools.jackson.databind.node.ArrayNode) changed.at("/reads/0/frames/0/data/0")).set(1, JSON.readTree("99"));
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", changed)).getStatusCode().value());
        source.setErrorMessage("unavailable");
        assertEquals(503, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", signal())).getStatusCode().value());
    }

    @Test
    void rejectsUnrelatedMetricScopeAndIntervalBeforeReading() {
        for (String override : new String[]{"\"query\":\"other\"", "\"serviceNamespace\":\"other\"", "\"end\":\"2001\"",
                "\"workspaceId\":\"other\"", "\"filter\":\"other\"", "\"groupBy\":\"host\""}) {
            var altered = signal();
            ((ObjectNode) altered.at("/reads/0/params")).setAll((ObjectNode) JSON.readTree("{" + override + "}"));
            assertEquals(400, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", altered)).getStatusCode().value());
        }
        verifyNoInteractions(provider);
    }

    @Test
    void incompleteFormulaOperandsAndExtraneousReadsCannotBeDeclared() {
        var missing = signal();
        ((ObjectNode) missing.get("query")).put("metricPlan", """
                {"version":1,"queries":[{"refId":"a","metric":"orders","groupBy":"team"}],"formulas":[{"id":"f1","expression":"diff(a)"}]}
                """);
        assertEquals(400, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", missing)).getStatusCode().value());
        var extra = signal();
        ((ObjectNode) extra.get("query")).put("metricPlan", """
                {"version":1,"queries":[{"refId":"a","metric":"orders","groupBy":"team"}],"formulas":[{"id":"f1","expression":"a * 2"}]}
                """);
        var read = extra.at("/reads/0").deepCopy();
        ((ObjectNode) read.get("params")).put("start", "0").put("end", "1000");
        ((tools.jackson.databind.node.ArrayNode) extra.get("reads")).add(read);
        assertEquals(400, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", extra)).getStatusCode().value());
        verifyNoInteractions(provider);
    }

    @Test
    void verifiesSuccessfulEmptyReadsAlongsideActualMeasurements() {
        var data = signal();
        ((ObjectNode) data.get("query")).put("metricPlan", """
                {"version":1,"queries":[{"refId":"a","metric":"orders","groupBy":"team","step":" 60 "},
                {"refId":"b","metric":"backlog","groupBy":"team"}],"formulas":[]}
                """);
        var noPoints = (ObjectNode) data.at("/reads/0").deepCopy();
        noPoints.putArray("frames");
        ((ObjectNode) noPoints.get("params")).put("query", "backlog");
        ((ObjectNode) data.at("/reads/0/params")).put("step", "60");
        ((tools.jackson.databind.node.ArrayNode) data.get("reads")).add(noPoints);
        var empty = console();
        empty.getResults().setFrames(java.util.List.of());
        empty.setEmptyStateReason("no_matching_metrics");
        when(provider.query(any())).thenReturn(console(), empty);
        evidence.verify("owned", data);
        ((ObjectNode) data.at("/reads/0")).putArray("frames");
        when(provider.query(any())).thenReturn(empty);
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", data)).getStatusCode().value());
        empty.setErrorMessage("unavailable");
        assertEquals(503, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", data)).getStatusCode().value());
    }

    @Test
    void comparisonHistoryAloneCannotDeclareAnEmptyAuthoredWindow() {
        var signal = signal();
        var query = (ObjectNode) signal.get("query");
        query.put("start", 86401000L).put("end", 86402000L);
        query.put("metricPlan", """
                {"version":1,"queries":[{"refId":"a","metric":"orders","groupBy":"team"}],
                "formulas":[{"id":"f1","expression":"a / day_before(a)"}]}
                """);
        var current = (ObjectNode) signal.at("/reads/0");
        var history = current.deepCopy();
        current.putArray("frames");
        ((ObjectNode) current.get("params")).put("start", "86401000").put("end", "86402000");
        ((tools.jackson.databind.node.ArrayNode) signal.get("reads")).add(history);
        var empty = console();
        empty.getContext().setStart(86401000L);
        empty.getContext().setEnd(86402000L);
        empty.getResults().setFrames(java.util.List.of());
        empty.setEmptyStateReason("no_matching_metrics");
        when(provider.query(any())).thenReturn(empty, console());
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", signal)).getStatusCode().value());
    }

    @Test
    void explicitlyShiftedAuthoredRowsUseTheirMeasuredWindowAndNormalizedControls() {
        var signal = signal();
        var query = (ObjectNode) signal.get("query");
        query.put("start", 86401000L).put("end", 86402000L);
        query.put("metricPlan", """
                {"version":1,"queries":[{"refId":"a","metric":"orders","groupBy":"team","timeShiftSeconds":86400,
                "step":"\\u00a060\\u00a0","aggregation":"\\ufeffSuM\\u00a0"}],"formulas":[]}
                """);
        ((ObjectNode) signal.at("/reads/0/params")).put("step", "60").put("aggregation", "sum");
        when(provider.query(any())).thenReturn(console());
        evidence.verify("owned", signal);
    }

    @Test
    void verifiesOnlyTheAutomaticGaugeReadAuthoredByTheChart() {
        var data = signal();
        var query = (ObjectNode) data.get("query");
        query.put("metricPlan", """
                {"version":1,"queries":[{"refId":"a","metric":"orders","groupBy":"team","autoWeight":true}],"formulas":[]}
                """);
        var params = (ObjectNode) data.at("/reads/0/params");
        assertEquals(400, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", data)).getStatusCode().value());
        for (String wrong : new String[]{"raw", "rollup_weighted_v1:raw", "rollup_auto_weighted_v1:rate"}) {
            params.put("temporalAggregation", wrong);
            assertEquals(400, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", data)).getStatusCode().value());
        }
        verifyNoInteractions(provider);
        params.put("temporalAggregation", "rollup_auto_weighted_v1:raw");
        when(provider.query(any())).thenAnswer(invocation -> {
            CollectorScopedMetricsQueryService.Request request = invocation.getArgument(0);
            assertEquals("rollup_auto_weighted_v1:raw", request.temporalAggregation());
            return console();
        });
        evidence.verify("owned", data);
    }

    @Test
    void matchesAutomaticAverageRollupsWithoutDependingOnJsonKeyOrder() {
        var data = signal();
        var query = (ObjectNode) data.get("query");
        var plan = JSON.readTree("""
                {"version":1,"queries":[{"refId":"a","metric":"orders","groupBy":"team","aggregation":"SUM","autoWeight":true,
                "rollupPlan":{"mode":"fixed","aggregation":"avg","intervalSeconds":60}}],"formulas":[]}
                """);
        query.put("metricPlan", plan.toString());
        var params = (ObjectNode) data.at("/reads/0/params");
        params.put("step", "60").put("aggregation", "sum")
                .put("temporalAggregation", "rollup_auto_weighted_v1:rollup_v2:{\"intervalSeconds\":60,\"mode\":\"fixed\",\"aggregation\":\"avg\"}");
        when(provider.query(any())).thenReturn(console());
        evidence.verify("owned", data);

        var row = (ObjectNode) plan.at("/queries/0");
        row.remove("rollupPlan");
        row.set("rollup", JSON.readTree("{\"aggregation\":\"avg\",\"intervalSeconds\":60}"));
        query.put("metricPlan", plan.toString());
        params.put("temporalAggregation", "rollup_auto_weighted_v1:rollup_avg_60");
        evidence.verify("owned", data);
        params.put("temporalAggregation", "rollup_auto_weighted_v1:rollup_avg_30");
        assertEquals(400, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", data)).getStatusCode().value());
    }

    @Test
    void nonSumAndCombinedRowsCannotSubstituteAnAutomaticRead() {
        var data = signal();
        var query = (ObjectNode) data.get("query");
        var params = (ObjectNode) data.at("/reads/0/params");
        var plan = JSON.readTree("""
                {"version":1,"queries":[{"refId":"a","metric":"orders","groupBy":"team","autoWeight":true}],"formulas":[]}
                """);
        var row = (ObjectNode) plan.at("/queries/0");
        params.put("temporalAggregation", "rollup_auto_weighted_v1:raw");
        row.put("aggregation", "avg");
        params.put("aggregation", "avg");
        query.put("metricPlan", plan.toString());
        assertEquals(400, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", data)).getStatusCode().value());
        params.remove("aggregation");
        row.remove("aggregation");
        row.put("semantic_mode", "combined");
        query.put("metricPlan", plan.toString());
        assertEquals(400, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", data)).getStatusCode().value());
        row.remove("semantic_mode");
        row.put("autoWeight", false);
        query.put("metricPlan", plan.toString());
        assertEquals(400, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", data)).getStatusCode().value());
        verifyNoInteractions(provider);
    }

    @Test
    void savedRollupUsesTheSameParsedAggregationAndStepAsItsNativeRead() {
        var data = signal();
        var query = (ObjectNode) data.get("query");
        var plan = JSON.readTree("""
                {"version":1,"queries":[{"refId":"a","metric":"orders","groupBy":"team",
                "step":"\\u00a060\\u00a0","aggregation":"\\ufeffSuM\\u00a0","rollupPlan":{"mode":"fixed","aggregation":"sum","intervalSeconds":60}}],"formulas":[]}
                """);
        query.put("metricPlan", plan.toString());
        ((ObjectNode) data.at("/reads/0/params")).put("step", "60").put("aggregation", "sum")
                .put("temporalAggregation", "rollup_v2:" + plan.at("/queries/0/rollupPlan"));
        when(provider.query(any())).thenReturn(console());
        evidence.verify("owned", data);
        ((ObjectNode) plan.at("/queries/0")).put("step", " 30 ");
        query.put("metricPlan", plan.toString());
        assertEquals(400, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", data)).getStatusCode().value());
    }

    @Test
    void equivalentRollupFieldsMayBeReorderedButCannotCountAsTwoReads() {
        var data = signal();
        ((ObjectNode) data.get("query")).put("metricPlan", """
                {"version":1,"queries":[{"refId":"a","metric":"orders","groupBy":"team",
                "rollupPlan":{"intervalSeconds":60,"aggregation":"sum","mode":"fixed"}}],"formulas":[]}
                """);
        var params = (ObjectNode) data.at("/reads/0/params");
        params.put("step", "60").put("temporalAggregation", "rollup_v2:{\"mode\":\"fixed\",\"aggregation\":\"sum\",\"intervalSeconds\":60}");
        when(provider.query(any())).thenReturn(console());
        evidence.verify("owned", data);
        var duplicate = data.at("/reads/0").deepCopy();
        ((ObjectNode) duplicate.get("params")).put("temporalAggregation", "rollup_v2:{\"intervalSeconds\":60,\"aggregation\":\"sum\",\"mode\":\"fixed\"}");
        ((tools.jackson.databind.node.ArrayNode) data.get("reads")).add(duplicate);
        assertEquals(400, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", data)).getStatusCode().value());
    }

    @Test
    void selfSourceRequiresTheAuthorizedRoute() {
        var self = signal();
        ((ObjectNode) self.get("query")).put("source", "self");
        ((ObjectNode) self.at("/reads/0/params")).put("source", "self");
        assertEquals(403, assertThrows(ResponseStatusException.class, () -> evidence.verify("owned", self)).getStatusCode().value());
        verifyNoInteractions(provider);
    }

    private static JsonNode signal() {
        return JSON.readTree("""
                {"query":{"signal":"metrics","query":"orders","serviceNamespace":"checkout","timeRange":"last-1h","timeZone":"UTC",
                "start":1000,"end":2000,"groupBy":"team"},"quickTitle":null,"reads":[{"params":{"query":"orders","groupBy":"team",
                "serviceNamespace":"checkout","start":"1000","end":"2000"},"query":"sum orders","datasource":"Greptime-promql",
                "queryMode":"range","frames":%s}]}
                """.formatted(FRAMES));
    }

    private static OtlpMetricsConsoleDto console() {
        return JSON.readValue("""
                {"context":{"start":1000,"end":2000},"query":"sum orders","datasource":"Greptime-promql","queryMode":"range",
                "results":{"status":200,"frames":%s}}
                """.formatted(FRAMES), OtlpMetricsConsoleDto.class);
    }
}
