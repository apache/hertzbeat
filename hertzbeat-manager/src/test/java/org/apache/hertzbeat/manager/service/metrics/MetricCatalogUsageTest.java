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

package org.apache.hertzbeat.manager.service.metrics;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class MetricCatalogUsageTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Test
    void readsOnlyExecutablePanelLocations() {
        var doc = JSON.readTree("""
                {"spec":{"panels":{"q":{"spec":{"queries":[
                  {"spec":{"plugin":{"kind":"HertzBeatTimeSeriesQuery","spec":{"query":{"signal":"metrics","queryKind":"composition",
                    "plan":{"queries":[{"metric":"queued_total","alias":"queued"},{"metric":"queued"}]}}}}}},
                  {"spec":{"plugin":{"kind":"HertzBeatTimeSeriesQuery","spec":{"query":{"signal":"metrics","queryKind":"time-series",
                    "metric":{"name":"queued","monitor":{}}}}}}},
                  {"spec":{"plugin":{"kind":"HertzBeatLogQuery","spec":{"query":{"signal":"logs","search":"queued"}}}}}
                ]}}}}}
                """);
        assertEquals(List.of("/spec/panels/q/spec/queries/0/spec/plugin/spec/query/plan/queries/1/metric"),
                MetricCatalogUsage.dashboardLocations(doc, "queued"));
    }

    @Test
    void matchesNameAndWorkspaceWithinOneSelectorBranch() {
        var ast = JSON.readTree("""
                {"type":"binaryExpr","lhs":{"type":"matrixSelector","name":null,"matchers":[
                {"name":"__name__","type":"=~","value":"queue(d|s)"},{"name":"hertzbeat_workspace_id","type":"!=","value":"other"}]},
                "rhs":{"type":"vectorSelector","name":"control","matchers":[{"name":"job","type":"=","value":"queued"}]}}
                """);
        assertTrue(MetricAlertReferences.references(ast, "default", "queued"));
        assertFalse(MetricAlertReferences.references(ast, "other", "queued"));
        assertFalse(MetricAlertReferences.references(ast, "default", "queue"));
        var branches = JSON.readTree("""
                {"type":"vectorSelector","or_matchers":[[{"name":"__name__","type":"=","value":"queued"},
                {"name":"hertzbeat_workspace_id","type":"=","value":"other"}],[{"name":"__name__","type":"=","value":"else"}]]}
                """);
        assertFalse(MetricAlertReferences.references(branches, "default", "queued"));
    }

    @Test
    void followsTheAlertEvaluatorsNativeOperands() {
        assertEquals(List.of("sum by (job) (queued)", "fallback"),
                MetricRuleQueries.read("promql('sum by (job) (queued)') > 4 or promql('fallback') > 7"));
        assertEquals(List.of("select value from queued"), MetricRuleQueries.read("sql('select value from queued') > 2"));
    }

    @Test
    void readsPhysicalSqlRelationAndWorkspace() {
        var yes = MetricAlertReferences.Match.YES;
        var no = MetricAlertReferences.Match.NO;
        assertEquals(yes, MetricSqlReferences.match("select * from \"queued\" where hertzbeat_workspace_id='home'", "home", "queued", "public"));
        assertEquals(no, MetricSqlReferences.match("select 'queued' as queued from unrelated", "home", "queued", "public"));
        assertEquals(no, MetricSqlReferences.match("select * from queued where hertzbeat_workspace_id='other' and value>0", "home", "queued", "public"));
        assertEquals(no, MetricSqlReferences.match("with queued as (select * from other_table) select * from queued", "home", "queued", "public"));
    }

    @Test
    void resolvesQualifiedNativeRelations() {
        assertEquals(MetricAlertReferences.Match.YES, MetricSqlReferences.match(
                "select value from public.queued where hertzbeat_workspace_id='home'", "home", "queued", "public"));
        assertEquals(MetricAlertReferences.Match.NO, MetricSqlReferences.match(
                "select value from separate.queued", "home", "queued", "public"));
    }

}
