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
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class MetricTypeBucketsTest {
    @Test
    void appliesTheRateCadenceFloorToEachDisplayedGroup() {
        var window = new MetricTypeBuckets.Window(60_000, 5, true, "sum");
        var separate = MetricTypeBuckets.evaluate("events", null,
                List.of(rate("east", 10, 6), rate("west", 20, 14)), window, null, 10);
        assertEquals(0.6, separate.getFrames().getFirst().getData().getFirst()[1]);
        assertEquals(0.7, separate.getFrames().getLast().getData().getFirst()[1]);

        var together = MetricTypeBuckets.evaluate("events", null,
                List.of(rate("both", 10, 6), rate("both", 20, 14)), window, null, 10);
        assertEquals(1, together.getFrames().size());
        assertEquals(1.0, together.getFrames().getFirst().getData().getFirst()[1]);
    }

    private static SchemaData rate(String group, int seconds, int delta) {
        var labels = Map.of("group", group, MetricTypeBuckets.SUBMISSION, "rate/" + seconds);
        var schema = new MetricSchema(List.of(), labels, Map.of("metricStreamId", "stream-" + seconds));
        return new SchemaData(schema, List.<Object[]>of(new Object[]{20_000L, delta}));
    }
}
