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

package org.apache.hertzbeat.common.observability.query;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.junit.jupiter.api.Test;

class MetricReferenceJoinTest {
    private static final String JSON = """
            {"table":"stations","type":"left","field":"station","column":"station_id","columns":["station_name","region"]}
            """;

    @Test
    void acceptsAnExplicitGroupedLookup() {
        var join = MetricReferenceJoin.read(JsonUtil.fromJsonQuietly(JSON));
        assertEquals(List.of("station_name", "region"), join.columns());
        assertDoesNotThrow(() -> join.requireGrouping("region_id, station"));
        assertThrows(IllegalArgumentException.class, () -> join.requireGrouping("region_id"));
    }

    @Test
    void rejectsAmbiguousOutputAndUnknownWireFields() {
        var join = MetricReferenceJoin.read(JsonUtil.fromJsonQuietly(JSON));
        assertThrows(IllegalArgumentException.class, () -> join.requireGrouping("station,region"));
        for (String invalid : List.of(JSON.replace("left", "outer"), JSON.replace("region", "station_name"),
                JSON.replace("region", "__name__"), JSON.replace("region", "hertzbeat_workspace_id"),
                JSON.replace("\"left\"", "\"left\",\"workspace\":\"other\""), JSON.replace("\"region\"", "false"))) {
            assertThrows(IllegalArgumentException.class, () -> MetricReferenceJoin.read(JsonUtil.fromJsonQuietly(invalid)));
        }
    }
}
