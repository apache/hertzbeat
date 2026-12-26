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

package org.apache.hertzbeat.warehouse.db;

import java.net.URI;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySource;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeSqlQueryContent;
import org.apache.hertzbeat.warehouse.store.history.tsdb.vm.PromQlQueryContent;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestTemplate;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class GreptimeMetricReadsTest {
    private final GreptimeMetricReads.Recorder recorder = mock();
    private final GreptimePromqlQueryExecutor nativeProvider = mock();

    @Test
    void workerCapturesOnlyAcknowledgedNativeOperandsUnderTheActiveRoute() throws Exception {
        when(nativeProvider.getDatasource()).thenReturn("Greptime-promql");
        var otherProvider = mock(QueryExecutor.class);
        var route = new TelemetrySourceContext.Route(TelemetrySource.SELF, "local_self", "home");
        try (var guard = new GreptimeQueryGuard(1, Duration.ofSeconds(2), Duration.ofSeconds(1))) {
            assertFalse(guard.execute(GreptimeMetricReads::observing));
            int value = TelemetrySourceContext.call(route, () -> GreptimeMetricReads.observe("home", recorder, () -> guard.execute(() -> {
                assertEquals(route, TelemetrySourceContext.capture());
                GreptimeMetricReads.accepted(nativeProvider, "left");
                GreptimeMetricReads.accepted(nativeProvider, "left");
                GreptimeMetricReads.accepted(otherProvider, "unrelated");
                GreptimeMetricReads.accepted(nativeProvider, "right");
                return 9;
            })));
            assertEquals(9, value);
            verify(recorder).record("home", Set.of(new GreptimeMetricReads.Operand("Greptime-promql", "left"),
                    new GreptimeMetricReads.Operand("Greptime-promql", "right")));
            assertFalse(guard.execute(GreptimeMetricReads::observing));
            verifyNoMoreInteractions(recorder);
        }
    }

    @Test
    void missingOwnerAndFailedEvaluationsCannotProduceActivity() {
        assertFalse(GreptimeMetricReads.observe(null, recorder, GreptimeMetricReads::observing));
        assertFalse(GreptimeMetricReads.observe(" ", recorder, GreptimeMetricReads::observing));
        assertThrows(IllegalStateException.class, () -> GreptimeMetricReads.observe("home", recorder, () -> {
            GreptimeMetricReads.accepted(nativeProvider, "already visited");
            throw new IllegalStateException("later operand failed");
        }));
        verifyNoInteractions(recorder);
        assertFalse(GreptimeMetricReads.observing());
    }

    @Test
    void permissiveSqlReportsOnlyAcknowledgedReads() {
        var http = mock(RestTemplate.class);
        var properties = new GreptimeProperties(true, null, "http://example.test", "public", null, null, null);
        var empty = new GreptimeSqlQueryContent.Output(new GreptimeSqlQueryContent.Output.Records(null, List.of()));
        when(http.exchange(anyString(), eq(HttpMethod.POST), any(HttpEntity.class), eq(GreptimeSqlQueryContent.class)))
                .thenReturn(ResponseEntity.ok(new GreptimeSqlQueryContent(7, List.of(empty), 1L)))
                .thenReturn(ResponseEntity.ok(new GreptimeSqlQueryContent(null, List.of(empty), 1L)));
        try (var guard = new GreptimeQueryGuard(1, Duration.ofSeconds(2), Duration.ofSeconds(1))) {
            var sql = new GreptimeSqlQueryExecutor(properties, http, guard);
            var rows = GreptimeMetricReads.observe("home", recorder, () -> {
                assertEquals(List.of(), sql.execute("SELECT failed"));
                return sql.execute("SELECT empty");
            });
            assertEquals(List.of(), rows);
            verify(recorder).record("home", Set.of(new GreptimeMetricReads.Operand("Greptime-sql", "SELECT empty")));
        }
    }

    @Test
    void permissivePromqlDistinguishesSuccessFromPartialOrMalformed() {
        var http = mock(RestTemplate.class);
        var properties = new GreptimeProperties(true, null, "http://example.test", "public", null, null, null);
        var empty = new PromQlQueryContent.ContentData("vector", List.of());
        var bad = new PromQlQueryContent.ContentData.Content();
        bad.setMetric(Map.of("__value__", "business label"));
        when(http.exchange(any(URI.class), eq(HttpMethod.GET), any(HttpEntity.class), eq(PromQlQueryContent.class)))
                .thenReturn(ResponseEntity.ok(new PromQlQueryContent("error", empty)))
                .thenReturn(ResponseEntity.ok(new PromQlQueryContent("success", empty, List.of("partial"), null)))
                .thenReturn(ResponseEntity.ok(new PromQlQueryContent("success", new PromQlQueryContent.ContentData("vector", List.of(bad)))))
                .thenReturn(ResponseEntity.ok(new PromQlQueryContent("success", empty)));
        try (var guard = new GreptimeQueryGuard(1, Duration.ofSeconds(2), Duration.ofSeconds(1))) {
            var promql = new GreptimePromqlQueryExecutor(properties, http, guard);
            GreptimeMetricReads.observe("home", recorder, () -> {
                promql.execute("failed");
                promql.execute("partial");
                promql.execute("malformed");
                return promql.execute("empty");
            });
            verify(recorder).record("home", Set.of(new GreptimeMetricReads.Operand("Greptime-promql", "empty")));
        }
    }

    @Test
    void activityFailureLeavesTheObservedResultAvailable() {
        List<String> actual = GreptimeMetricReads.observe("home", (workspace, reads) -> {
            throw new IllegalStateException("activity unavailable");
        }, () -> {
            GreptimeMetricReads.accepted(nativeProvider, "input");
            return List.of("observed");
        });
        assertEquals(List.of("observed"), actual);
    }
}
