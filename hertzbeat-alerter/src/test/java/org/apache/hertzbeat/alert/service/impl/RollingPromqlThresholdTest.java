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

package org.apache.hertzbeat.alert.service.impl;

import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.alert.service.MetricAlertSource;
import org.apache.hertzbeat.common.entity.alerter.AlertDefine;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.db.GreptimeMetricQueryParser;
import org.apache.hertzbeat.warehouse.db.QueryExecutor;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class RollingPromqlThresholdTest {
    private static final String PROVIDER = WarehouseConstants.GREPTIME_PROMQL;
    private static final String QUERY = "max_over_time((((max by (team) ({__name__=\"queue\", hertzbeat_workspace_id=\"home\"})) > -Inf) < +Inf)[2628000s:3600s])";
    private static final String TREE = """
            {"type":"call","func":{"name":"max_over_time"},"args":[{"type":"subquery","range":2628000000,"step":3600000,
             "offset":0,"timestamp":null,"startOrEnd":null,"expr":{"type":"parenExpr","expr":{
             "type":"aggregation","op":"max","without":false,"grouping":["team"],"expr":{"type":"vectorSelector","offset":0,"timestamp":null,"startOrEnd":null,
             "matchers":[{"name":"__name__","type":"=","value":"queue"},{"name":"hertzbeat_workspace_id","type":"=","value":"home"}]}}}}]}
            """;
    private final GreptimeMetricQueryParser parser = mock(GreptimeMetricQueryParser.class);
    private final RollingPromqlThreshold threshold = new RollingPromqlThreshold(parser);

    private String approve(String query) {
        return threshold.approvedQuery("promql", PROVIDER, "promql('" + query + "') >= 0");
    }

    @AfterEach
    void clearOwner() {
        AuthTokenRequestContext.clear();
        TelemetrySourceContext.clear();
    }

    @Test
    void checksTheOwnerAgainWhenTheNativeSyntaxIsCached() {
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("home");
        when(parser.parse(QUERY)).thenReturn(JsonUtil.fromJson(TREE));
        assertEquals(QUERY, approve(QUERY));
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("peer");
        assertThrows(AlertExpressionException.class, () -> approve(QUERY));
        verify(parser).parse(QUERY);
    }

    @Test
    void usesTheSavedWorkspaceDuringScheduledEvaluation() {
        var rule = new AlertDefine();
        rule.setDatasource("promql");
        rule.setAnnotations(Map.of("hertzbeat_metric_datasource", PROVIDER));
        rule.setWorkspaceId("home");
        TelemetrySourceContext.bind(MetricAlertSource.scheduledRoute(rule, null));
        when(parser.parse(QUERY)).thenReturn(JsonUtil.fromJson(TREE));
        assertEquals(QUERY, approve(QUERY));
    }

    @Test
    void checksDurationAndGraphPointBudgetBeforeParsing() {
        assertThrows(AlertExpressionException.class, () -> approve(QUERY.replace("2628000s", "2628001s")));
        assertThrows(AlertExpressionException.class, () -> approve(QUERY.replace("3600s]", "60s]")));
        assertThrows(AlertExpressionException.class, () -> approve(QUERY.replace("2628000s:3600s", "59s:1s")));
        assertNull(approve(QUERY.replace("2628000s:3600s", "60s:60s")));
        assertNull(threshold.approvedQuery("promql", "VictoriaMetrics", "promql('" + QUERY + "') >= 0"));
        assertNull(threshold.approvedQuery("sql", PROVIDER, "promql('" + QUERY + "') >= 0"));
        assertThrows(AlertExpressionException.class, () -> AlertQueryBudgetExecutor.validateInput("rate(queue[2d])"));
        verifyNoInteractions(parser);
    }

    @Test
    void rejectsNestedRangesAndTimeShiftsInExtendedWindows() {
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("home");
        when(parser.parse(anyString())).thenReturn(JsonUtil.fromJson(TREE.replace("vectorSelector", "matrixSelector")));
        assertThrows(AlertExpressionException.class, () -> approve(QUERY));
        var shifted = new RollingPromqlThreshold(parser);
        when(parser.parse(QUERY)).thenReturn(JsonUtil.fromJson(TREE.replace("\"offset\":0", "\"offset\":60")));
        assertThrows(AlertExpressionException.class, () -> shifted.approvedQuery("promql", PROVIDER, "promql('" + QUERY + "') >= 0"));
    }

    @Test
    void everyUnionBranchMustHaveTheSameMetricAndWorkspace() {
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("home");
        String leaf = JsonUtil.fromJson(TREE).path("args").get(0).path("expr").path("expr").path("expr").toString();
        String alternatives = leaf;
        for (int i = 1; i < 32; i++) {
            alternatives = union(alternatives, leaf);
        }
        when(parser.parse(anyString())).thenReturn(withSelector(alternatives));
        assertEquals(QUERY, approve(QUERY));
        for (String invalid : List.of(union(alternatives, leaf), union(leaf, leaf.replace("home", "peer")),
                union(leaf, leaf.replace("queue", "temperature")), union(leaf, leaf.replace("vectorSelector", "matrixSelector")))) {
            when(parser.parse(QUERY)).thenReturn(withSelector(invalid));
            var fresh = new RollingPromqlThreshold(parser);
            assertThrows(AlertExpressionException.class, () -> fresh.approvedQuery("promql", PROVIDER, "promql('" + QUERY + "') >= 0"));
        }
    }

    private static JsonNode withSelector(String selected) {
        var tree = JsonUtil.fromJson(TREE);
        var aggregate = (ObjectNode) tree.path("args").get(0).path("expr").path("expr");
        aggregate.set("expr", JsonUtil.fromJson(selected));
        return tree;
    }

    private static String union(String left, String right) {
        return """
                {"type":"parenExpr","expr":{"type":"binaryExpr","op":"or","bool":false,
                 "matching":{"card":"many-to-many","on":false,"labels":[],"include":[]},"lhs":%s,"rhs":%s}}
                """.formatted(left, right);
    }

    @Test
    void retainsRowAndOrdinaryRangeLimitsOnTheExecutionPath() {
        QueryExecutor nativeQuery = mock(QueryExecutor.class);
        var budget = new AlertQueryBudgetExecutor(nativeQuery, QUERY);
        when(nativeQuery.executeStrict(QUERY)).thenReturn(Collections.nCopies(1001, Map.of("__value__", 1)));
        assertThrows(AlertExpressionException.class, () -> budget.executeStrict(QUERY));
        String other = QUERY.replace("queue", "temperature");
        assertThrows(AlertExpressionException.class, () -> budget.executePreview(other));
        verify(nativeQuery, never()).executePreview(other);
    }
}
