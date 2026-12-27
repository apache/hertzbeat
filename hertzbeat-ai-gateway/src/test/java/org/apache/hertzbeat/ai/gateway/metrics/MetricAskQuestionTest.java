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

package org.apache.hertzbeat.ai.gateway.metrics;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class MetricAskQuestionTest {

    @Test
    void verifiesEveryRequestedClauseAgainstObservedNamesAndValues() {
        var question = MetricAskQuestion.parse("What's the highest water level for the stable lane, broken down by station?");
        var row = new MetricAskProposal.Row("water_level", "max", List.of("station"), Map.of("lane", "stable"));
        var labels = Map.of("station", List.<String>of(), "lane", List.of("stable", "canary"));
        assertTrue(question.matchesMetric("water_level", "verified water level", ""));
        assertTrue(question.accepts(row, labels));
        assertFalse(question.accepts(new MetricAskProposal.Row("water_level", "max", List.of("station"), Map.of()), labels));
        assertFalse(question.accepts(new MetricAskProposal.Row("water_level", "sum", List.of("station"), row.filters()), labels));
        assertFalse(question.accepts(new MetricAskProposal.Row("water_level", "max", List.of(), row.filters()), labels));
        assertFalse(question.accepts(row, Map.of("station", List.of(), "lane", List.of("canary"))));
    }

    @Test
    void onlyReadsValuesForNamedFiltersAndDetectsAmbiguousLabels() {
        var q = MetricAskQuestion.parse("average water level for lane stable by host");
        assertEquals(List.of("lane"), q.filterKeys(List.of("station", "host", "lane")));
        var row = new MetricAskProposal.Row("water_level", "avg", List.of("host_name"), Map.of("lane", "stable"));
        assertFalse(q.accepts(row, Map.of("lane", List.of("stable"), "host", List.of(), "host_name", List.of())));
    }

    @Test
    void rejectsOutOfRangeModelChoicesAndExtraConditions() {
        var q = MetricAskQuestion.parse("average water level by station");
        var evidence = new MetricAskCatalog.Evidence("ready", "water_level", Map.of("station", List.of()));
        for (String invalid : List.of(
                "{\"metric\":\"water_level\",\"aggregation\":\"avg\",\"groupBy\":[\"station\"],\"filterIds\":[5]}",
                "{\"metric\":\"water_level\",\"aggregation\":\"avg\",\"groupBy\":[\"station\"],\"filterIds\":[],\"step\":600}")) {
            assertEquals("unsupported", MetricAskModel.validate(invalid, q, evidence, List.of()).state());
        }
    }

    @Test
    void productionServicesMustMapToAnObservedEnvironment() {
        var question = MetricAskQuestion.parse("What's the max CPU usage for my production services, broken down by account type?");
        var row = new MetricAskProposal.Row("system_cpu_usage", "max", List.of("account_type"), Map.of("deployment_environment_name", "prod"));
        var labels = Map.of("account_type", List.<String>of(), "deployment_environment_name", List.of("prod"));
        assertTrue(question.matchesMetric("system_cpu_usage", null, ""));
        assertTrue(question.accepts(row, labels));
        assertTrue(question.ambiguousLabels(Map.of("deployment_environment_name", List.of("prod", "production"))));
        assertFalse(question.accepts(row, Map.of("account_type", List.of(), "deployment_environment_name", List.of("test"))));
    }

    @Test
    void sourceContextAndUnrepresentableConstraintsAreExplicit() {
        assertTrue(MetricAskQuestion.parse("Group it by service").matchesMetric("queue_depth", "", "queue_depth"));
        assertFalse(MetricAskQuestion.parse("Group it by service").matchesMetric("other", "", "queue_depth"));
        assertTrue(MetricAskQuestion.outsideRowGrammar("average level for blue or green"));
        assertTrue(MetricAskQuestion.outsideRowGrammar("show the top 5 hosts"));
    }

    @Test
    void matchesFilterValuesWithoutFoldingSignsPunctuationOrCase() {
        var labels = Map.of("offset", List.of("1", "-1"), "build_id", List.of("us.east", "US-east"));
        var question = MetricAskQuestion.parse("Show the maximum level where offset=-1 and build.id is US-east");
        var row = new MetricAskProposal.Row("level", "max", List.of(), Map.of("offset", "-1", "build_id", "US-east"));
        assertTrue(question.accepts(row, labels));
        assertFalse(question.ambiguousLabels(labels));
        assertFalse(MetricAskQuestion.covers("offset -1", "offset", "1"));
        assertFalse(MetricAskQuestion.covers("us.east build id", "build_id", "us-east"));
        assertFalse(MetricAskQuestion.covers("build_id=US-east", "build_id", "us-east"));
        assertTrue(MetricAskQuestion.covers("US-east build id", "build_id", "US-east"));
    }

    @Test
    void negativeOffsetCannotSelectTheOnlyPositiveSeries() {
        var q = MetricAskQuestion.parse("show maximum level where offset=-1");
        var evidence = new MetricAskCatalog.Evidence("ready", "level", Map.of("offset", List.of("1")));
        String reply = "{\"metric\":\"level\",\"aggregation\":\"max\",\"groupBy\":[],\"filterIds\":[1]}";
        var choices = List.of(new MetricAskModel.FilterChoice(1, "offset", "1"));
        assertEquals("unsupported", MetricAskModel.validate(reply, q, evidence, choices).state());
    }

    @Test
    void explicitEqualityPreservesTerminalPunctuationAndRejectsMissingValues() {
        var fqdn = MetricAskQuestion.parse("max level where domain=example.net.");
        var labels = Map.of("domain", List.of("example.net", "example.net."));
        assertTrue(fqdn.accepts(new MetricAskProposal.Row("level", "max", List.of(), Map.of("domain", "example.net.")), labels));
        assertFalse(MetricAskQuestion.covers("domain=", "domain", ""));
        assertTrue(MetricAskQuestion.covers("domain=\"\"", "domain", ""));
        assertFalse(MetricAskQuestion.covers("domain=east", "domain", "domain=east"));
        var quoted = MetricAskQuestion.parse("What is the max level where domain=\"example.net.\"?");
        assertTrue(quoted.accepts(new MetricAskProposal.Row("level", "max", List.of(), Map.of("domain", "example.net.")), labels));
    }

    @Test
    void modelCannotSubstituteStringFilterNumbersOrOmitAnOutputField() {
        var q = MetricAskQuestion.parse("level for the stable lane");
        var evidence = new MetricAskCatalog.Evidence("ready", "level", Map.of("lane", List.of("stable")));
        var options = List.of(new MetricAskModel.FilterChoice(1, "lane", "stable"));
        String valid = "{\"metric\":\"level\",\"aggregation\":null,\"groupBy\":[],\"filterIds\":[1]}";
        assertEquals("ready", MetricAskModel.validate(valid, q, evidence, options).state());
        assertEquals("unsupported", MetricAskModel.validate(valid.replace("[1]", "[\"1\"]"), q, evidence, options).state());
        assertEquals("unsupported", MetricAskModel.validate(valid.replace("\"aggregation\":null,", ""), q, evidence, options).state());
    }

    @Test
    void groupOnlyProposalPreservesTheCurrentAggregation() {
        var question = MetricAskQuestion.parse("Group it by team");
        var evidence = new MetricAskCatalog.Evidence("ready", "m24_packet_level", Map.of("team", List.of("iris", "jade")));
        String reply = """
                {"metric":"m24_packet_level","aggregation":"null","groupBy":["team"],"filterIds":[]}
                """;
        var row = new MetricAskProposal.Row("m24_packet_level", null, List.of("team"), Map.of());
        assertEquals(new MetricAskProposal("ready", row), MetricAskModel.validate(reply, question, evidence, List.of()));
        for (String invalid : List.of("\"NULL\"", "\"null \"", "\"median\"", "\"sum\"", "0", "false")) {
            assertEquals("unsupported", MetricAskModel.validate(reply.replace("\"null\"", invalid), question, evidence, List.of()).state());
        }
        var maximum = MetricAskQuestion.parse("Show the maximum level by team");
        assertEquals("unsupported", MetricAskModel.validate(reply, maximum, evidence, List.of()).state());
        assertEquals("unsupported", MetricAskModel.validate(reply.replace("\"team\"", "\"other\""), question, evidence, List.of()).state());
    }

    @Test
    void repeatedAliasesCannotDuplicateGroupingKeys() {
        var question = MetricAskQuestion.parse("average level by host and host name");
        var row = new MetricAskProposal.Row("level", "avg", List.of("host_name", "host_name"), Map.of());
        assertFalse(question.accepts(row, Map.of("host_name", List.of())));
    }
}
