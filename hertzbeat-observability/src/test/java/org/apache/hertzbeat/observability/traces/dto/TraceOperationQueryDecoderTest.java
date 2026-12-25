/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.traces.dto;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.Test;

import java.lang.reflect.InvocationTargetException;
import java.nio.charset.StandardCharsets;
import java.util.List;

class TraceOperationQueryDecoderTest {
    private static final String BASE =
            "{\"contract\":\"trace-operation-set/v1\",\"requestId\":\"query-1\",\"shape\":\"list\",\"population\":\"matched_traces\","
                + "\"window\":{\"start\":1000,\"end\":2000,\"endExclusive\":true},\"scope\":{},\"options\":{}}";

    private Object decode(String input) throws Exception {
        var c =
                Class.forName(
                        "org.apache.hertzbeat.observability.traces.dto.TraceOperationQueryDecoder");
        try {
            return c.getMethod("decode", byte[].class)
                    .invoke(null, (Object) input.getBytes(StandardCharsets.UTF_8));
        } catch (InvocationTargetException e) {
            throw (RuntimeException) e.getCause();
        }
    }

    @Test
    void validDefaultOptionsAreNormalized() throws Exception {
        var value = decode(BASE);
        Object options = value.getClass().getMethod("options").invoke(value);
        assertEquals(20, options.getClass().getMethod("pageSize").invoke(options));
    }

    @Test
    void rejectsInvalidTypesDuplicatesUnknownsAndIrrelevantOptions() {
        for (String bad :
                List.of(
                        BASE.replace("\"options\":{}", "\"options\":{\"pageSize\":\"twenty\"}"),
                        BASE.replace("\"options\":{}", "\"options\":{\"pageSize\":true}"),
                        BASE.replace("\"options\":{}", "\"options\":{\"pageSize\":0}"),
                        BASE.replace("\"options\":{}", "\"options\":{\"limit\":20}"),
                        BASE.replace("\"scope\":{}", "\"scope\":{\"workspaceId\":\"foreign\"}"),
                        BASE.replace("\"scope\":{}", "\"scope\":{\"errorOnly\":1}"),
                        BASE.replace("\"start\":1000", "\"start\":1000,\"start\":1001"),
                        BASE.replace("\"start\":1000", "\"start\":\"1000\""),
                        BASE.replace("\"scope\":{}", "\"scope\":{\"entityId\":-1}"),
                        BASE.replace(
                                "\"scope\":{}", "\"scope\":{\"entityType\":\"service/invalid\"}"),
                        BASE.replace("\"scope\":{}", "\"scope\":{\"spanScope\":\"bogus\"}"),
                        BASE.replace(
                                "\"scope\":{}",
                                "\"scope\":{\"minDurationMs\":2,\"maxDurationMs\":1}"),
                        BASE.replace("\"window\":{", "\"window\":{\"zone\":\"UTC\","),
                        BASE + "{}",
                        BASE.replace("trace-operation-set/v1", "trace-operation-set/v0"))) {
            assertThrows(IllegalArgumentException.class, () -> decode(bad), bad);
        }
    }

    @Test
    void rejectsInvalidLiteralBudgetsAndMissingSets() {
        for (String set :
                List.of(
                        "null",
                        "{\"match\":\"include\",\"values\":[]}",
                        "{\"match\":\"include\",\"values\":[\"A\",\"A\"]}",
                        "{\"match\":\"include\",\"values\":[\"\"]}",
                        "{\"match\":\"include\",\"values\":[\"\\uD800\"]}",
                        "{\"match\":\"include\",\"values\":[\"\\u0000\"]}",
                        "{\"match\":\"include\",\"values\":[\"" + "x".repeat(4097) + "\"]}")) {
            assertThrows(
                    IllegalArgumentException.class,
                    () ->
                            decode(
                                    BASE.replace(
                                            "\"options\":{}",
                                            "\"operationSet\":" + set + ",\"options\":{}")));
        }
    }

    @Test
    void rawBodyMustBeUtf8AndByteBudgetDoesNotDependOnJsonEscaping() throws Exception {
        var c =
                Class.forName(
                        "org.apache.hertzbeat.observability.traces.dto.TraceOperationQueryDecoder");
        assertThrows(
                InvocationTargetException.class,
                () ->
                        c.getMethod("decode", byte[].class)
                                .invoke(null, (Object) BASE.getBytes(StandardCharsets.UTF_16LE)));
        String values =
                java.util.stream.IntStream.range(0, 8)
                        .mapToObj(n -> "\"" + n + "x".repeat(4095) + "\"")
                        .collect(java.util.stream.Collectors.joining(","));
        String atBoundary =
                BASE.replace(
                        "\"options\":{}",
                        "\"operationSet\":{\"match\":\"include\",\"values\":["
                                + values
                                + "]},\"options\":{}");
        decode(atBoundary);
        String over = atBoundary.replace("]},\"options\"", ",\"z\"]},\"options\"");
        assertThrows(IllegalArgumentException.class, () -> decode(over));
        assertThrows(IllegalArgumentException.class, () -> decode(BASE + " ".repeat(65536)));
    }
}
