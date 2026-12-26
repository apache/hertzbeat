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

import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class ServiceProfileFlameGraphTest {
    private final JsonMapper json = new JsonMapper();

    @Test
    void decodesSeparateFlameGraphOffsetsWithinEachDepth() {
        var parsed = ServiceProfileFlameGraph.parse(json.readTree("""
                {"flamegraph":{"total":"100","names":["total","checkout","storage","parse"],"levels":[
                {"values":["0","100","0","0"]},{"values":["0","35","12","1","5","60","20","2"]},
                {"values":["40","15","15","3"]}]}}
                """));
        assertEquals(100, parsed.total());
        assertEquals(new ServiceProfileFlameGraph.Frame("storage", 1, 40, 60, 20), parsed.frames().get(2));
        assertEquals(new ServiceProfileFlameGraph.Frame("parse", 2, 40, 15, 15), parsed.frames().get(3));
    }

    @Test
    void rejectsAnOutOfBoundsFrameAndUnknownSymbol() {
        var wrongWidth = json.readTree("""
                {"flamegraph":{"total":"15","names":["total"],"levels":[{"values":["9","8","8","0"]}]}}
                """);
        var wrongName = json.readTree("""
                {"flamegraph":{"total":"15","names":["total"],"levels":[{"values":["0","15","0","3"]}]}}
                """);
        assertThrows(IllegalArgumentException.class, () -> ServiceProfileFlameGraph.parse(wrongWidth));
        assertThrows(IllegalArgumentException.class, () -> ServiceProfileFlameGraph.parse(wrongName));
    }

    @Test
    void handlesAnEmptyProviderGraph() {
        var empty = ServiceProfileFlameGraph.parse(json.readTree("""
                {"flamegraph":{"names":["total"],"levels":[{"values":["0","0","0","0"]}]}}
                """));
        assertEquals(0, empty.total());
        assertEquals(0, empty.frames().size());
    }
}
