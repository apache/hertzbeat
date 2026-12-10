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

package org.apache.hertzbeat.manager.inspection;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import com.google.gson.JsonParser;
import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Field;
import org.apache.hertzbeat.common.entity.dto.MetricsData;
import org.apache.hertzbeat.common.entity.dto.Value;
import org.apache.hertzbeat.common.entity.dto.ValueRow;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.manager.service.MonitorService;
import org.apache.hertzbeat.warehouse.service.MetricsDataService;
import org.junit.jupiter.api.Test;

class InspectionReadCheckTest {
    private final MonitorService monitors = mock(MonitorService.class);
    private final MetricsDataService metrics = mock(MetricsDataService.class);
    private final InspectionReadCheck check = new InspectionReadCheck(monitors, metrics);
    private final com.google.gson.JsonObject parameters = JsonParser.parseString("""
            {"monitorId":"42","metrics":"cpu","field":"usage","operator":"le","expected":"80","maxAgeMs":60000}
            """).getAsJsonObject();

    private MetricsData sample(long time, String value) {
        return MetricsData.builder().id(42L).metrics("cpu").time(time)
                .fields(List.of(Field.builder().name("usage").build()))
                .valueRows(List.of(ValueRow.builder().values(List.of(new Value(value))).build())).build();
    }

    @Test void freshPassAndBusinessFailureKeepSamplingProvenance() {
        when(monitors.getMonitor(42L)).thenReturn(new Monitor());
        when(metrics.getMetricsData(42L, "cpu")).thenReturn(sample(999L, "42"), sample(999L, "90"));
        var pass = check.execute(parameters, 1000L);
        assertTrue(pass.get("passed").getAsBoolean());
        assertEquals(999L, pass.get("sampledAt").getAsLong());
        assertEquals("HERTZBEAT_METRICS_DATA_SERVICE", pass.get("source").getAsString());
        assertEquals("ASSERTION_FAILED", check.execute(parameters, 1000L).get("state").getAsString());
    }

    @Test void missingStaleUnavailableAndNonNumericAreNeverHealthy() {
        when(monitors.getMonitor(42L)).thenReturn(new Monitor());
        when(metrics.getMetricsData(42L, "cpu")).thenReturn(null, sample(1L, "42"), sample(99999L, "NaN"))
                .thenThrow(new IllegalStateException("private upstream diagnostic"));
        for (String state : List.of("MISSING", "STALE", "NON_NUMERIC", "UNAVAILABLE")) {
            var result = check.execute(parameters, 100000L);
            assertFalse(result.get("passed").getAsBoolean());
            assertEquals(state, result.get("state").getAsString());
            assertFalse(result.toString().contains("private upstream"));
        }
    }

    @Test void rejectsArbitraryAddressAndUnknownResourceBeforeWarehouseRead() {
        parameters.addProperty("url", "https://example.invalid");
        assertThrows(IllegalArgumentException.class, () -> check.execute(parameters, 1000L));
        parameters.remove("url");
        assertThrows(IllegalArgumentException.class, () -> check.execute(parameters, 1000L));
        verifyNoInteractions(metrics);
    }

    @Test void ambiguousRowsAndFutureSamplingTimeAreExplicit() {
        when(monitors.getMonitor(42L)).thenReturn(new Monitor());
        MetricsData ambiguous = sample(999L, "42");
        ambiguous.setValueRows(List.of(ambiguous.getValueRows().getFirst(), ambiguous.getValueRows().getFirst()));
        when(metrics.getMetricsData(42L, "cpu")).thenReturn(ambiguous, sample(2000L, "42"));
        assertEquals("AMBIGUOUS", check.execute(parameters, 1000L).get("state").getAsString());
        assertEquals("TIME_UNAVAILABLE", check.execute(parameters, 1000L).get("state").getAsString());
    }
}
