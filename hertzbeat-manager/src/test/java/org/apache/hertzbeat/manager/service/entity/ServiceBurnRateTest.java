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

package org.apache.hertzbeat.manager.service.entity;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.apache.hertzbeat.manager.service.entity.ServiceBurnRate.Configuration;
import org.apache.hertzbeat.manager.service.entity.ServiceBurnRate.State;
import org.apache.hertzbeat.manager.service.entity.ServiceMapContextService.Evidence;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceContext.Requests;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceMetricObjective;
import org.apache.hertzbeat.warehouse.repository.ServiceObjectiveUptime;
import org.junit.jupiter.api.Test;

class ServiceBurnRateTest {
    private final Configuration rule = new Configuration(true, 30, 60, 5, 6.0);

    @Test
    void requiresBothRatesAndTreatsEqualityAsFiring() {
        var firing = ServiceBurnRate.evaluate(rule, 9900, 10, requests(100, 6), requests(100, 25));
        assertEquals(State.FIRING, firing.state());
        assertEquals(6.0, firing.longRate().minimum());
        assertEquals(25.0, firing.shortRate().maximum());
        assertEquals(State.OK, ServiceBurnRate.evaluate(rule, 9900, 10, requests(100, 6), requests(100, 0)).state());
        assertEquals(State.OK, ServiceBurnRate.evaluate(rule, 9900, 10, requests(100, 5), requests(100, 25)).state());
    }

    @Test
    void distinguishesMissingDataFromMeasuredRecovery() {
        var full = requests(100, 25);
        assertEquals(State.NO_DATA, ServiceBurnRate.evaluate(rule, 9900, 10, full, requests(0, 0)).state());
        assertEquals(State.UNAVAILABLE, ServiceBurnRate.evaluate(rule, 9900, 10, full, null).state());
    }

    @Test
    void incompleteUptimeOnlyDecidesWhenTheUnobservedIntervalCannotChangeTheResult() {
        var full = requests(100, 25);
        assertEquals(State.FIRING, ServiceBurnRate.evaluate(rule, 9900, 10, full, uptime(90, 8)).state());
        assertEquals(State.OK, ServiceBurnRate.evaluate(rule, 9900, 10, full, uptime(96, 1)).state());
        assertEquals(State.NO_DATA, ServiceBurnRate.evaluate(rule, 9900, 10, full, uptime(80, 2)).state());
    }

    @Test
    void keepsFractionalCounterIncreases() {
        var counter = new Evidence(null, new GreptimeServiceMetricObjective.Measurement(
                0, 10, GreptimeServiceMetricObjective.Status.MEASURED, 8.75, 1.25), null);
        assertEquals(12.5, ServiceBurnRate.evaluate(rule, 9900, 10, counter, counter).longRate().minimum());
    }

    @Test
    void rejectsImpossibleThresholdsAndInvalidWindowPairs() {
        assertTrue(rule.validFor(9900));
        assertFalse(rule.validFor(5000));
        assertFalse(rule.validFor(10_000));
        assertFalse(new Configuration(true, 30, 59, 5, 6.0).validFor(9900));
        assertFalse(new Configuration(true, 30, 60, 60, 6.0).validFor(9900));
        assertFalse(new Configuration(true, 30, 60, 5, Double.POSITIVE_INFINITY).validFor(9900));
        assertTrue(new Configuration(true, 30, 2880, 10, 100.0).validFor(9900));
    }

    private Evidence requests(long total, long failed) {
        return new Evidence(new Requests(total, failed, 0, 10, List.of()), null, null);
    }

    private Evidence uptime(long up, long down) {
        return new Evidence(null, null, ServiceObjectiveUptime.measured(0, 100, up, down));
    }
}
