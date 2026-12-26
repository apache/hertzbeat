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

package org.apache.hertzbeat.observability.metrics.rollup;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.MetricSchema;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryRepository.Labels;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class MetricGaugeCadenceTest {
    private static SchemaData stream(String marker, Long... ticks) {
        Map<String, String> labels = marker == null ? Map.of() : Map.of(MetricTypeBuckets.SUBMISSION, marker);
        var data = java.util.Arrays.stream(ticks).map(tick -> new Object[]{tick, 0.0}).toList();
        return new SchemaData(new MetricSchema(List.of(), labels, Map.of()), data);
    }

    @Test
    void requiresScopedDeclarationAndRepeatedSlot() {
        var declared = MetricGaugeCadence.declaration(new Labels("ready", false, List.of("gauge/2")));
        var file = stream("gauge/2", 1000L, 3000L, 7000L);
        assertTrue(MetricGaugeCadence.confirmed(declared, List.of(file, stream("gauge/2", 0L))));
        assertFalse(MetricGaugeCadence.confirmed(declared, List.of(stream("gauge/2", 1000L))));
        assertFalse(MetricGaugeCadence.confirmed(declared, List.of(file, stream(null, 4000L))));
        assertFalse(MetricGaugeCadence.confirmed(declared, List.of(file, stream("gauge/4", 4000L))));
        assertFalse(MetricGaugeCadence.confirmed(declared, List.of(file, stream("gauge/2", 1000L, 4000L))));
        assertNull(MetricGaugeCadence.declaration(new Labels("ready", true, List.of("gauge/2"))));
        assertNull(MetricGaugeCadence.declaration(new Labels("unavailable", false, List.of())));
    }
}
