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
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryRepository.Result;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricActivity;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricInventoryRepository;
import org.junit.jupiter.api.Test;

class MetricGovernanceConfigurationTest {
    private final GreptimeMetricInventoryRepository inventory = mock();
    private final GreptimeMetricActivity activity = mock();
    private final MetricGovernanceStore store = mock();
    private final MetricGovernanceConfiguration config = new MetricGovernanceConfiguration(inventory, activity, store);
    private final MetricGovernanceConfiguration.Draft draft =
            new MetricGovernanceConfiguration.Draft("historical", "enable", "app_", 100, 200, null);

    @Test
    void overflowCannotApplyTheFirstPage() {
        when(inventory.findPrefix(any())).thenReturn(Result.success(IntStream.range(0, 101).mapToObj(i -> "app_" + i).toList()));
        var preview = config.preview("w", draft);
        assertFalse(preview.applicable());
        assertEquals("narrow_prefix", preview.state());
        verifyNoInteractions(store, activity);
    }

    @Test
    void unavailableDeclarationsCannotMasqueradeAsAnEmptyPrefix() {
        when(inventory.findPrefix(any())).thenReturn(Result.success(List.of("app_gauge")));
        when(inventory.findMetadata(List.of("app_gauge"))).thenReturn(Map.of());
        assertThrows(TelemetryStorageUnavailableException.class, () -> config.preview("w", draft));
        verifyNoInteractions(store, activity);
    }
}
