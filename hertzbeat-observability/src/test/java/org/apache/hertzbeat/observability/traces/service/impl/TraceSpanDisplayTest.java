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

package org.apache.hertzbeat.observability.traces.service.impl;

import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.common.observability.dto.trace.TraceAnalytics;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TraceSpanDisplayTest {
    private final TraceQueryRepository repository = mock(TraceQueryRepository.class);
    private final TraceAnalytics.SpanRow row = new TraceAnalytics.SpanRow("t", "s", null, "checkout", null, null,
            "GET /checkout", "SERVER", "OK", "1", "2");
    private final TraceAnalytics.Evidence<?> evidence = new TraceAnalytics.Evidence<>("ready",
            new TraceAnalytics.Window(1, 2, false), "matched_spans", null, new TraceAnalytics.SpanPage(List.of(row), 1, 0, 20, "newest"));

    private TraceAnalytics.SpanDisplay project(String observedMethod) {
        when(repository.queryDisplaySpans("workspace-a", Set.of("t"), Set.of("s"))).thenReturn(List.of(
                Map.of("trace_id", "t", "span_id", "s", "service_name", "checkout", "start_nanos", 1,
                        "duration_nano", 2, "http_method", observedMethod, "http_status", 200)));
        var enriched = TraceSpanDisplay.enrich(repository, "workspace-a", evidence);
        return ((TraceAnalytics.SpanPage) enriched.data()).content().getFirst().display();
    }

    @Test
    void reportsObservedMethodsAndOmitsUnavailableMethodsFromJson() {
        var value = new ObjectMapper().valueToTree(project("_OTHER"));
        assertFalse(value.has("httpMethod"));
        assertEquals(200, value.get("httpStatus").asInt());
        assertEquals("PATCH", project("PATCH").httpMethod());
        assertEquals("complete", project("PROPFIND").execution().state());
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "_OTHER", "GET /checkout", "POST\n", "abcdefghijklmnopqrstuvwxyz0123456789"})
    void omitsInvalidMethodsWithoutInferringFromOperationName(String method) {
        assertNull(project(method).httpMethod());
    }
}
