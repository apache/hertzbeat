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

import java.time.Duration;
import java.util.List;
import org.apache.hertzbeat.common.observability.dto.log.LogAnalysis;
import org.apache.hertzbeat.common.observability.dto.log.LogFacets;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.logs.service.LogQueryService;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionException;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class ScopedLogWindowReaderTest {
    private static final String CONDITION = """
            {"version":1,"input":{"serviceName":"checkout","serviceNamespace":"shop","environment":"test",
            "searchSyntax":"structured-v1","search":"invoice"},"windowMs":2999,"comparator":">","threshold":1}
            """;

    private final ObservabilityQueryAdmissionService admission = new ObservabilityQueryAdmissionService(1, 1, 1, 1, 0, Duration.ZERO);

    @Test
    void appliesTheLogAdmissionLimitToConditionReads() {
        var logs = mock(LogQueryService.class);
        var reader = new ScopedLogWindowReader(logs, admission, null);
        admission.execute("logs", () -> assertThrows(ObservabilityQueryAdmissionException.class, () -> reader.read("tenant", CONDITION, 9000)));
        verifyNoInteractions(logs);
    }

    @Test
    void incompleteStorageResponseIsUnavailableAndInvalidEndDoesNotReadStorage() {
        var logs = mock(LogQueryService.class);
        var reader = new ScopedLogWindowReader(logs, admission, null);
        assertThrows(IllegalArgumentException.class, () -> reader.read("tenant", CONDITION, Long.MIN_VALUE));
        verifyNoInteractions(logs);
        when(logs.analysis(any(), any())).thenReturn(new LogAnalysis.Result(new LogFacets.Window(6001, 9000),
                null, "groups", 1, "count-desc", 1, 4, false, null, List.of()));
        assertThrows(TelemetryStorageUnavailableException.class, () -> reader.read("tenant", CONDITION, 9000));
    }

    @Test
    void readsTheSamePopulationAtTheGivenEndAndMovesOnlyTheClock() {
        var logs = mock(LogQueryService.class);
        var reader = new ScopedLogWindowReader(logs, admission, null);
        when(logs.analysis(any(), any())).thenAnswer(call -> {
            LogQueryService.FacetQuery query = call.getArgument(0);
            assertEquals("tenant", query.workspaceId());
            assertEquals("checkout", query.serviceName());
            assertEquals("shop", query.serviceNamespace());
            assertEquals("test", query.environment());
            assertEquals("invoice", query.search());
            assertEquals(2999, query.end() - query.start());
            long count = query.end() == 9000 ? 2 : 0;
            var window = new LogFacets.Window(query.start(), query.end());
            return new LogAnalysis.Result(window, null, "groups", 1, "count-desc", 1, count, false, null,
                    count == 0 ? List.of() : List.of(new LogAnalysis.Group("all", null, count, List.of())));
        });
        assertEquals(2L, reader.read("tenant", CONDITION, 9000).value());
        assertEquals(true, reader.read("tenant", CONDITION, 9000).matched());
        assertEquals(false, reader.read("tenant", CONDITION, 12000).matched());
    }

    @Test
    void missingMeasureCannotFireOrRecoverAndUnknownScopeCannotBroadenTheRule() {
        var logs = mock(LogQueryService.class);
        var reader = new ScopedLogWindowReader(logs, admission, null);
        var measure = new LogAnalysis.Measure("avg", "attribute:latency");
        when(logs.analysis(any(), any())).thenReturn(new LogAnalysis.Result(new LogFacets.Window(6001, 9000),
                null, "groups", 1, "measure-desc", 1, 0, false, null, List.of(), measure));
        String measured = CONDITION.replace("\"windowMs\"", "\"measure\":{\"function\":\"avg\",\"field\":\"attribute:latency\"},\"windowMs\"");
        var reading = reader.read("tenant", measured, 9000);
        assertEquals("no_samples", reading.state());
        assertNull(reading.matched());
        assertEquals(List.of(), reading.thresholdRows());
        for (String bad : List.of("workspaceId", "source", "grouping", "start", "typo")) {
            assertThrows(IllegalArgumentException.class, () -> reader.validate("tenant", CONDITION.replace("serviceName", bad)));
        }
        assertThrows(IllegalArgumentException.class, () -> reader.validate(null, CONDITION));
    }
}
