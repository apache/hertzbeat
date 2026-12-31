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
import org.apache.hertzbeat.common.observability.dto.trace.TraceAnalytics.ServiceTime;
import org.apache.hertzbeat.observability.traces.service.TraceExecutionTime;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

class TraceExecutionTimeTest {
    private final TraceExecutionTime.Span root = new TraceExecutionTime.Span("a", null, "A", 0L, 12L);

    @Test
    void sharesOnlyConcurrentLeafTime() {
        var result = TraceExecutionTime.calculate(List.of(root,
                new TraceExecutionTime.Span("c", "a", "C", 6L, 4L),
                new TraceExecutionTime.Span("b", "a", "B", 2L, 6L)));
        assertEquals("complete", result.state());
        assertEquals(List.of(new ServiceTime("B", "5"), new ServiceTime("A", "4"), new ServiceTime("C", "3")), result.services());
    }

    @Test
    void refusesMissingParentsDuplicateSpansAndDisconnectedCycles() {
        assertEquals("incomplete", TraceExecutionTime.calculate(List.of(root, root)).state());
        assertEquals("incomplete", TraceExecutionTime.calculate(List.of(
                new TraceExecutionTime.Span("b", "missing", "B", 0L, 1L))).state());
        assertEquals("incomplete", TraceExecutionTime.calculate(List.of(root,
                new TraceExecutionTime.Span("b", "c", "B", 2L, 1L),
                new TraceExecutionTime.Span("c", "b", "C", 2L, 1L))).state());
    }

    @Test
    void preservesZeroAndRejectsInvalidTiming() {
        var zero = new TraceExecutionTime.Span("zero", null, "A", 0L, 0L);
        assertEquals(List.of(new ServiceTime("A", "0")), TraceExecutionTime.calculate(List.of(zero)).services());
        assertEquals("incomplete", TraceExecutionTime.calculate(List.of(
                new TraceExecutionTime.Span("zero", null, "A", 0L, null))).state());
        assertEquals("incomplete", TraceExecutionTime.calculate(List.of(root,
                new TraceExecutionTime.Span("c", "a", "C", 10L, 4L))).state());
    }
}
