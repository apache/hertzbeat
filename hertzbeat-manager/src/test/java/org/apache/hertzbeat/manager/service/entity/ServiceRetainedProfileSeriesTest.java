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

package org.apache.hertzbeat.manager.service.entity;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class ServiceRetainedProfileSeriesTest {
    private final JsonMapper json = new JsonMapper();

    @Test
    void preservesRecordedZeroAndDropsLookbackBucket() {
        var response = json.readTree("""
                {"series":[{"points":[{"timestamp":"1000","value":5},{"timestamp":"2000"},
                  {"timestamp":"3900","value":1.5}]}]}
                """);
        assertEquals(List.of(new ServiceRetainedProfileSeries.Point(2000, 0),
                new ServiceRetainedProfileSeries.Point(3900, 1.5)),
                ServiceRetainedProfileSeries.points(response, 1000, 4000));
        assertEquals(List.of(), ServiceRetainedProfileSeries.points(json.readTree("{}"), 1000, 4000));
    }

    @Test
    void rejectsInvalidProviderTimestamps() {
        var outside = json.readTree("""
                {"series":[{"points":[{"timestamp":"5000","value":2}]}]}
                """);
        var duplicate = json.readTree("""
                {"series":[{"points":[{"timestamp":"2000","value":2},{"timestamp":"2000","value":3}]}]}
                """);
        assertThrows(IllegalArgumentException.class, () -> ServiceRetainedProfileSeries.points(outside, 1000, 4000));
        assertThrows(IllegalArgumentException.class, () -> ServiceRetainedProfileSeries.points(duplicate, 1000, 4000));
    }

    @Test
    void clipsPaddedProviderSamplesToTheSelectedMillisecond() {
        var response = json.readTree("""
                {"series":[{"points":[{"timestamp":"2010","value":1},
                  {"timestamp":"2011","value":2},{"timestamp":"2012","value":3}]}]}
                """);
        assertEquals(new ServiceRetainedProfileSeries.Point(2011, 2),
                ServiceRetainedProfileSeries.edge(response, 1000, 3020, 2011, 2012).orElseThrow());
        assertEquals(java.util.Optional.empty(),
                ServiceRetainedProfileSeries.edge(response, 1000, 3020, 2013, 2014));
    }
}
