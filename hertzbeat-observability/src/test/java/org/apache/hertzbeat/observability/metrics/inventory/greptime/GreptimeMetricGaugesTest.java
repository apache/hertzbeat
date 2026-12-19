/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.metrics.inventory.greptime;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.metrics.inventory.MetricTagPolicy;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.db.GreptimeQueryGuard;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionException;
import org.junit.jupiter.api.Test;

class GreptimeMetricGaugesTest {
    private final GreptimeSqlQueryExecutor db = mock(GreptimeSqlQueryExecutor.class);

    @Test
    void reportsTimedOutAndOverloadedReadsAtTheMetricBoundary() {
        var scope = new GreptimeSemanticGauges.Scope(List.of(List.of("hertzbeat_workspace_id=\"alpha\"")), MetricTagPolicy.ALL);
        when(db.executeStrict(anyString())).thenThrow(new GreptimeQueryGuard.QueryTimeoutException("deadline", null))
                .thenThrow(new GreptimeQueryGuard.QueryRejectedException("overloaded"));
        assertThrows(TelemetryStorageUnavailableException.class, () -> GreptimeSemanticGauges.read(db, "system_load_15",
                table -> scope, "team", "sum", 1000, 3000, 1000, 10));
        var overload = assertThrows(ObservabilityQueryAdmissionException.class, () -> GreptimeSemanticGauges.read(db, "system_load_15",
                table -> scope, "team", "sum", 1000, 3000, 1000, 10));
        assertEquals(ObservabilityQueryAdmissionException.Reason.OVERLOADED, overload.getReason());
    }

    @Test
    void resolvesPercentStorageAndRestrictsTheStateSpecificQuery() {
        var names = List.of("system.cpu.utilization", "system.cpu.idle");
        assertEquals(names, MetricEquivalences.names("system_cpu_idle_percent"));
        assertEquals(names, MetricEquivalences.names("system.cpu.idle"));
        assertEquals("system_cpu_utilization_ratio", MetricEquivalences.physicalName("system.cpu.utilization", false));
        assertEquals(List.of(), MetricEquivalences.names("system_cpu_idle_bytes"));
    }

    @Test
    void checksEveryFilterBranchBeforeReadingMeasurementData() {
        var scope = new GreptimeSemanticGauges.Scope(List.of(List.of("hertzbeat_workspace_id=\"alpha\""), List.of("team=\"blue\"")), MetricTagPolicy.ALL);
        assertThrows(ObservabilityQueryRequestException.class, () -> GreptimeSemanticGauges.read(db, "system_load_15",
                table -> scope, "team", "sum", 1000, 3000, 1000, 10));
        verifyNoInteractions(db);
    }

    @Test
    void appliesThePhysicalLabelPolicyBeforeProjectingAnAlias() {
        var scope = new GreptimeSemanticGauges.Scope(List.of(List.of("hertzbeat_workspace_id=\"alpha\"")), new MetricTagPolicy("exclude", List.of("host")));
        when(db.executeStrict(anyString())).thenReturn(List.of(column("greptime_timestamp", "TIMESTAMP", "timestamp(3)"),
                column("greptime_value", "FIELD", "double"), column("hertzbeat_workspace_id", "TAG", "string"), column("host", "TAG", "string")));
        assertThrows(ObservabilityQueryRequestException.class, () -> GreptimeSemanticGauges.read(db, "system_cpu_load_average_15m",
                table -> scope, "host_name", "sum", 1000, 3000, 1000, 10));
    }

    private static Map<String, Object> column(String name, String semantic, String type) {
        return Map.of("column_name", name, "semantic_type", semantic, "data_type", type);
    }
}
