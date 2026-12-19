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

package org.apache.hertzbeat.observability.metrics.inventory.greptime;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import org.apache.hertzbeat.observability.metrics.inventory.MetricTagPolicy;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.Test;

class GreptimeMetricTagPolicyLabelsTest {

    @Test
    void governedLabelReadsPreserveTheUnavailableState() {
        var sql = mock(GreptimeSqlQueryExecutor.class);
        when(sql.executeStrict(anyString())).thenThrow(new IllegalStateException("offline"));
        var scope = "hertzbeat_workspace_id=\"one\"";
        var filter = List.of(List.of(scope));
        var policy = new MetricTagPolicy("exclude", List.of("rack"));
        assertEquals("unavailable", GreptimeMetricLabels.query(sql, "load", filter, 20, 40, null, 10, policy).state());
        assertEquals("unavailable", GreptimeMetricLabels.query(null, "load", filter, 20, 40, null, 10, policy).state());
        assertThrows(ObservabilityQueryRequestException.class, () -> GreptimeMetricLabels.query(sql, "load",
                List.of(List.of(scope, "rack=\"east\"")), 20, 40, null, 10, policy));
    }
}
