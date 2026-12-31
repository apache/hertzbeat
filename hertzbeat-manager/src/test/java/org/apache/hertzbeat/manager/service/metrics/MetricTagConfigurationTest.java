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

package org.apache.hertzbeat.manager.service.metrics;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.observability.dto.metrics.OtlpMetricsInventoryDto.Metadata;
import org.apache.hertzbeat.observability.metrics.inventory.MetricTagPolicy;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricInventoryRepository;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

class MetricTagConfigurationTest {

    @Test
    void failedMeasurementAndMissingDeclarationsKeepTheBatchReadOnly() {
        var store = mock(MetricTagPolicyStore.class);
        var executor = mock(GreptimeSqlQueryExecutor.class);
        var catalog = mock(GreptimeMetricInventoryRepository.class);
        var configuration = new MetricTagConfiguration(store, provider(executor), provider(catalog));
        when(store.read(anyString(), anyString())).thenReturn(new MetricTagPolicyStore.Entry(0, MetricTagPolicy.ALL, null));
        when(executor.executeStrict(anyString())).thenAnswer(call -> {
            String query = call.getArgument(0);
            if (query.contains("'offline'")) {
                throw new IllegalStateException("Sample provider unavailable");
            }
            if (query.contains("information_schema")) {
                return List.of(Map.of("column_name", "hertzbeat_workspace_id"), Map.of("column_name", "rack"));
            }
            return List.of(Map.of("samples", 6, "raw_series", 3, "current_series", 3, "proposed_series", 1, "v1", 3));
        });
        var gauge = new Metadata("available", "opentelemetry", "declared", null, "gauge", null, null, null, "unknown", null);
        when(catalog.findMetadata(List.of("healthy", "missing"))).thenReturn(Map.of("healthy", gauge));
        var policy = new MetricTagPolicy("exclude", List.of("rack"));
        var names = List.of("offline", "missing", "healthy");
        var preview = configuration.estimate("one", new MetricTagConfiguration.Draft(names, 20, 40, policy, false, null));
        assertFalse(preview.applicable());
        assertEquals(List.of("ready", "unavailable", "unavailable"), preview.rows().stream().map(row -> row.measured().state()).toList());
        assertEquals(1L, preview.rows().getFirst().measured().proposed());
        assertNull(preview.rows().getLast().measured().samples());
        assertThrows(IllegalArgumentException.class, () -> configuration.apply("one",
                new MetricTagConfiguration.Draft(names, 20, 40, policy, false, preview.receipt())));
        verify(store, never()).save(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.any());
    }

    @SuppressWarnings("unchecked")
    private static <T> ObjectProvider<T> provider(T value) {
        ObjectProvider<T> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(value);
        return provider;
    }
}
