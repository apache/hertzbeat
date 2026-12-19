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

package org.apache.hertzbeat.observability.traces.controller;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

import org.apache.hertzbeat.observability.investigation.service.TraceInvestigationReadModelService;
import org.apache.hertzbeat.observability.traces.service.EntityTraceQueryService;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.time.Duration;
import java.util.List;

class TraceQueryScopeEquivalenceTest {
    private Object old(String resource, String attribute) throws Exception {
        var c =
                new TraceQueryController(
                        mock(EntityTraceQueryService.class),
                        new ObservabilityQueryAdmissionService(
                                8, 8, 8, 4, 8, Duration.ofMillis(100)),
                        mock(TraceInvestigationReadModelService.class));
        Method m =
                TraceQueryController.class.getDeclaredMethod(
                        "scopeFilters",
                        Long.class,
                        String.class,
                        String.class,
                        String.class,
                        String.class,
                        String.class,
                        String.class);
        m.setAccessible(true);
        return m.invoke(
                c, null, "service", "collector-a", "instance-a", "/cart/{id}", resource, attribute);
    }

    private String field(Object value, String key) throws Exception {
        Method m = value.getClass().getDeclaredMethod(key);
        m.setAccessible(true);
        return (String) m.invoke(value);
    }

    @Test
    void legacyFixedScopeIsPresent() throws Exception {
        var s = old("deployment.environment.name=\"prod\"", "span.name IN (\"B\")");
        assertEquals(
                "deployment.environment.name=\"prod\" and hertzbeat.entity_type=\"service\" and"
                    + " hertzbeat.collector.id=\"collector-a\" and"
                    + " service.instance.id=\"instance-a\"",
                field(s, "resourceFilter"));
        assertEquals(
                "span.name IN (\"B\") and http.route=\"/cart/{id}\"", field(s, "attributeFilter"));
        assertTrue(field(s, "attributeFilter").contains("span.name IN (\"B\")"));
    }

    @Test
    void extractedResolverIsExactlyEquivalent() throws Exception {
        var c =
                Class.forName(
                        "org.apache.hertzbeat.observability.shared.query.TraceQueryScopeResolver");
        var m =
                c.getMethod(
                        "resolve",
                        Long.class,
                        String.class,
                        String.class,
                        String.class,
                        String.class,
                        String.class,
                        String.class);
        for (String r : List.of("", "deployment.environment.name=\"prod\""))
            for (String a : List.of("", "span.name IN (\"B\")")) {
                var old = old(r, a);
                var now =
                        m.invoke(
                                null,
                                null,
                                "service",
                                "collector-a",
                                "instance-a",
                                "/cart/{id}",
                                r,
                                a);
                assertEquals(field(old, "resourceFilter"), field(now, "resourceFilter"));
                assertEquals(field(old, "attributeFilter"), field(now, "attributeFilter"));
            }
    }
}
