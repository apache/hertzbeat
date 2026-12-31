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

package org.apache.hertzbeat.observability.metrics.rollup;

import java.time.Instant;
import java.util.List;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

class MetricRollupPlanTest {
    @ParameterizedTest
    @ValueSource(strings = {
        "{\"mode\":\"fixed\",\"aggregation\":\"sum\",\"intervalSeconds\":60,\"extra\":1}",
        "{\"mode\":\"fixed\",\"aggregation\":\"sum\",\"intervalSeconds\":2,\"intervalSeconds\":3}",
        "{\"mode\":\"fixed\",\"aggregation\":\"sum\",\"intervalSeconds\":0}",
        "{\"mode\":\"fixed\",\"aggregation\":\"sum\",\"intervalSeconds\":60,\"layers\":[{\"kind\":\"time\",\"intervalSeconds\":60,\"aggregation\":\"avg\"}]}",
        "{\"mode\":\"calendar\",\"aggregation\":\"avg\",\"unit\":\"day\",\"alignment\":\"24:01\",\"timeZone\":\"UTC\"}",
        "{\"mode\":\"calendar\",\"aggregation\":\"avg\",\"unit\":\"day\",\"alignment\":\"00:00\",\"timeZone\":\"Unknown/Zone\"}",
        "{\"mode\":\"fixed\",\"aggregation\":\"sum\",\"intervalSeconds\":60,\"layers\":[{\"kind\":\"space\",\"aggregation\":\"p101\",\"groupBy\":\"team\"}]}",
        "{\"mode\":\"fixed\",\"aggregation\":\"sum\",\"intervalSeconds\":60,\"layers\":[{\"kind\":\"space\",\"aggregation\":\"avg\",\"groupBy\":\"team,team\"}]}"
    })
    void rejectsMalformedSavedOrSubmittedControls(String json) {
        assertThrows(ObservabilityQueryRequestException.class, () -> MetricRollupPlan.parse(MetricRollupPlan.PREFIX + json));
    }

    @Test
    void validatesGroupLineageAndMovingWorkBeforeQuerying() {
        var nested = MetricRollupPlan.parse(MetricRollupPlan.PREFIX + """
                {"mode":"fixed","aggregation":"sum","intervalSeconds":60,"layers":[
                  {"kind":"space","aggregation":"p99.99","groupBy":"team"},
                  {"kind":"time","aggregation":"stddev","intervalSeconds":180}]}
                """);
        assertDoesNotThrow(() -> nested.validate("avg", "host_name,team", "180"));
        assertThrows(ObservabilityQueryRequestException.class, () -> nested.validate("avg", "host_name,zone", "180"));
        assertThrows(ObservabilityQueryRequestException.class, () -> nested.validate("avg", "team,team", "180"));
        var moving = MetricRollupPlan.parse(MetricRollupPlan.PREFIX + """
                {"mode":"moving","aggregation":"sum","intervalSeconds":3600}
                """);
        assertDoesNotThrow(() -> moving.validate("sum", null, "60"));
        assertDoesNotThrow(() -> moving.validate("sum", null, "7200"));
        for (String step : List.of("", "0", "1", "86401")) {
            assertThrows(ObservabilityQueryRequestException.class, () -> moving.validate("sum", null, step));
        }
    }

    @Test
    void computesEachLocalCalendarEdgeIndependently() {
        var days = new MetricCalendarWindow("day", "00:00", "America/New_York");
        var spring = days.boundaries(epoch("2026-03-08T05:00:00Z"), epoch("2026-03-09T04:00:00Z"));
        var fall = days.boundaries(epoch("2026-11-01T04:00:00Z"), epoch("2026-11-02T05:00:00Z"));
        assertEquals(23 * 3_600_000L, spring.get(1) - spring.getFirst());
        assertEquals(25 * 3_600_000L, fall.get(1) - fall.getFirst());
        var months = new MetricCalendarWindow("month", "31", "America/New_York");
        assertEquals(List.of(epoch("2026-01-31T05:00:00Z"), epoch("2026-02-28T05:00:00Z"),
                epoch("2026-03-31T04:00:00Z"), epoch("2026-04-30T04:00:00Z")),
                months.boundaries(epoch("2026-02-28T04:59:59Z"), epoch("2026-03-31T04:00:00Z")));
    }

    @Test
    void includesStartingBucketAfterSkippedDay() {
        var days = new MetricCalendarWindow("day", "12:00", "Pacific/Apia");
        // Apia skipped December 30, so at 08:00 on December 31 the previous noon was December 29.
        assertEquals(List.of(epoch("2011-12-29T22:00:00Z"), epoch("2011-12-30T22:00:00Z")),
                days.boundaries(epoch("2011-12-30T18:00:00Z"), epoch("2011-12-30T19:00:00Z")));
    }

    private static long epoch(String instant) {
        return Instant.parse(instant).toEpochMilli();
    }
}
