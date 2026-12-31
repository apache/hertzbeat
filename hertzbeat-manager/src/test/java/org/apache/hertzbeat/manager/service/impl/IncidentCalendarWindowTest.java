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
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Instant;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

/** Historical native-read access across DST gaps, overlaps and clamped calendar months. */
class IncidentCalendarWindowTest {
    private static final String NEW_YORK = "\"America/New_York\"";

    @Test
    void historicalSpringGapHasNoObservation() {
        assertTrue(at("2026-03-09T06:30:00Z").calendar("\"-1d\"", NEW_YORK).isEmpty());
        var across = new IncidentCalendarWindow(millis("2026-03-09T05:30:00Z"), millis("2026-03-09T07:30:00Z"), 0);
        var segments = across.calendar("\"-1d\"", NEW_YORK);
        assertEquals(2, segments.size());
        assertEquals(millis("2026-03-08T06:30:00Z"), segments.getFirst().from());
        assertEquals(millis("2026-03-08T06:59:59.999Z"), segments.getFirst().to());
        assertEquals(millis("2026-03-08T07:00:00Z"), segments.getLast().from());
    }

    @Test
    void overlapSelectsTheMatchingOffsetAndMarchClampsToFebruary() {
        assertEquals(millis("2026-11-01T06:30:00Z"), at("2026-11-02T06:30:00Z").calendar("\"-1d\"", NEW_YORK).getFirst().from());
        assertEquals(millis("2026-02-28T15:00:00Z"), at("2026-03-31T14:00:00Z").calendar("\"-1mo\"", NEW_YORK).getFirst().from());
        assertEquals(millis("2026-11-01T06:30:00Z"), at("2026-11-08T06:30:00Z").calendar("\"-1w\"", NEW_YORK).getFirst().from());
    }

    @Test
    void shiftedObservationsAreRequiredOnlyForTheirAuthoredOperand() {
        var plan = new JsonMapper().readTree("""
                {"queries":[{"refId":"a"},{"refId":"b"}],"formulas":[{"expression":"diff(hour_before(a)) + b"}]}
                """);
        assertEquals(Set.of(new IncidentMetricOperands.Input("a", 0, false), new IncidentMetricOperands.Input("b", 0, false),
                        new IncidentMetricOperands.Input("b", 0, true), new IncidentMetricOperands.Input("a", 3600, false),
                        new IncidentMetricOperands.Input("a", 3600, true)),
                IncidentMetricOperands.required(plan, 10000000L, 10100000L));
    }

    @Test
    void retainsBothLocalMidnightsWhenTheClockMovesBackAcrossDates() {
        var display = new IncidentCalendarWindow(millis("2004-10-31T02:30:00Z"), millis("2004-10-31T03:45:00Z"), 0);
        assertEquals(java.util.List.of(2678400L, 2595600L, 2682000L), display.calendar("\"-1mo\"", "\"America/St_Johns\"")
                .stream().map(IncidentCalendarWindow::seconds).toList());
    }

    @Test
    void savedRegionAndAliasAcceptAlternateCasing() {
        var display = at("2026-11-02T06:30:00Z");
        var expected = display.calendar("\"-1d\"", NEW_YORK);
        assertEquals(expected, display.calendar("\"-1d\"", "\"america/new_york\""));
        assertEquals(expected, display.calendar("\"-1d\"", "\"us/eastern\""));
    }

    @Test
    void savedGraphPreservesTheDisplayZoneSpellingAlongsideCalendarFormulaZones() {
        var query = new JsonMapper().createObjectNode();
        query.put("signal", "metrics").put("query", "orders").put("timeRange", "last-1h").put("start", 1000).put("end", 2000);
        var validator = new PersesDashboardDocumentValidator();
        for (String zone : java.util.List.of("america/new_york", "us/eastern", "UTC", "PST", "GMT+05:30")) {
            query.put("timeZone", zone);
            ExploreEvidenceDocument.validateMetricQuery(query, validator);
            assertEquals(zone, query.get("timeZone").asString());
        }
        query.put("timeZone", "Unknown/Region");
        assertEquals(400, assertThrows(ResponseStatusException.class, () -> ExploreEvidenceDocument.validateMetricQuery(query, validator)).getStatusCode().value());
    }

    @Test
    void multiIntervalCalendarUsesItsOwnObservationTimeline() {
        var mapper = new JsonMapper();
        var plan = mapper.createObjectNode();
        plan.putArray("queries").addObject().put("refId", "a");
        ((tools.jackson.databind.node.ArrayNode) plan.get("queries")).addObject().put("refId", "b");
        var formula = plan.putArray("formulas").addObject();
        long from = millis("2026-03-09T05:30:00Z");
        long to = millis("2026-03-09T07:30:00Z");
        formula.put("expression", "calendar_shift(diff(a), \"-1d\", \"America/New_York\") + b");
        assertEquals(Set.of(input("a", 0, false), input("b", 0, false), input("a", 82800, false),
                input("a", 86400, false), input("a", 82800, true), input("a", 86400, true)),
                IncidentMetricOperands.required(plan, from, to));
        formula.put("expression", "calendar_shift(2, \"-1d\", \"America/New_York\")");
        assertEquals(Set.of(input("a", 0, false), input("b", 0, false), input("a", 82800, false), input("a", 86400, false)),
                IncidentMetricOperands.required(plan, from, to));
    }

    private static IncidentMetricOperands.Input input(String name, long seconds, boolean observations) {
        return new IncidentMetricOperands.Input(name, seconds, observations);
    }

    private static IncidentCalendarWindow at(String instant) {
        return new IncidentCalendarWindow(millis(instant), millis(instant), 0);
    }

    private static long millis(String instant) {
        return Instant.parse(instant).toEpochMilli();
    }
}
