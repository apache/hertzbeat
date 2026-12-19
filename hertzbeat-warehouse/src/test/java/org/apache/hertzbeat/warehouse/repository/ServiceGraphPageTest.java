/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.warehouse.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class ServiceGraphPageTest {
    @Test
    void nextPositionUsesTheLastVisibleRelationAndItsOwnSource() {
        var rows = IntStream.rangeClosed(0, ServiceGraphPage.BATCH).mapToObj(i -> Map.<String, Object>of("walk_key", String.valueOf(i))).toList();
        int last = ServiceGraphPage.BATCH - 1;
        var direct = ServiceGraphPage.finish(rows, ServiceGraphPage.BATCH);
        assertEquals("d" + last, direct.nextKey());
        assertEquals(rows.subList(0, ServiceGraphPage.BATCH), direct.rows());
        assertEquals("p" + last, ServiceGraphPage.finish(rows, last).nextKey());
        assertNull(ServiceGraphPage.finish(direct.rows(), last).nextKey());
        assertNull(ServiceGraphPage.finish(List.of(), 0).nextKey());
    }
}
