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

package org.apache.hertzbeat.warehouse.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.warehouse.db.GreptimeQueryGuard;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.beans.factory.ObjectProvider;

@ExtendWith(MockitoExtension.class)
class NativeDashboardSamplesTest {
    @Mock private ObjectProvider<GreptimeSqlQueryExecutor> provider;
    @Mock private GreptimeSqlQueryExecutor executor;
    private NativeDashboardSamples samples;

    @BeforeEach
    void setUp() {
        when(provider.getIfAvailable()).thenReturn(executor);
        samples = new NativeDashboardSamples(provider);
    }

    @Test
    void missingOwnershipColumnIsEmpty() {
        when(executor.executeStrict(anyString())).thenReturn(List.of(Map.of("column_name", "usage")));
        assertEquals(new NativeDashboardSamples.Result(List.of(), false), read());
    }

    @Test
    void distinguishesUnavailableStorageFromEmptyAndOverload() {
        when(executor.executeStrict(anyString()))
                .thenThrow(new IllegalStateException("Storage unavailable"))
                .thenThrow(new GreptimeQueryGuard.QueryRejectedException("Lane full"));
        assertThrows(TelemetryStorageUnavailableException.class, this::read);
        assertEquals(ObservabilityQueryAdmissionException.Reason.OVERLOADED,
                assertThrows(ObservabilityQueryAdmissionException.class, this::read).getReason());
    }

    private NativeDashboardSamples.Result read() {
        return samples.read("default", 42L, "linux_disk_free", "usage", "mounted", 1L, 2L);
    }
}
