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

package org.apache.hertzbeat.warehouse.store;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import java.util.List;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.hertzbeat.warehouse.store.realtime.memory.MemoryDataStorage;
import org.apache.hertzbeat.warehouse.store.realtime.memory.MemoryProperties;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

class MemoryDataStorageTest {

    private final MemoryDataStorage storage = new MemoryDataStorage(new MemoryProperties(true, null));

    @AfterEach
    void tearDown() {
        storage.destroy();
    }

    @Test
    void testGetCurrentMetricsDataByMetric() {
        assertNull(storage.getCurrentMetricsData(1L, "cpuUsage"));
        try (var source = metric("cpuUsage", "0.5", CollectRep.Code.SUCCESS)) {
            storage.saveData(source);
            assertNotSame(source, storage.getCurrentMetricsData(1L, "cpuUsage"));
        }
        var snapshot = storage.getCurrentMetricsData(1L, "cpuUsage");
        assertEquals(1L, snapshot.getId());
        assertEquals("cpuUsage", snapshot.getMetrics());
        assertEquals("0.5", snapshot.readRow().nextRow().cellStream().findFirst().orElseThrow().getValue());
        assertNull(storage.getCurrentMetricsData(2L, "cpuUsage"));
    }

    @Test
    void testGetCurrentMetricsData() {
        try (var cpu = metric("cpuUsage", "0.5", CollectRep.Code.SUCCESS);
             var memory = metric("memoryUsage", "0.75", CollectRep.Code.SUCCESS)) {
            storage.saveData(cpu);
            storage.saveData(memory);
        }
        var snapshots = storage.getCurrentMetricsData(1L);
        assertEquals(List.of("cpuUsage", "memoryUsage"), snapshots.stream()
                .map(CollectRep.MetricsData::getMetrics).sorted().toList());
    }

    @Test
    void testSaveDataFailure() {
        try (var failed = metric("cpuUsage", "0", CollectRep.Code.FAIL)) {
            storage.saveData(failed);
            assertTrue(storage.getCurrentMetricsData(1L).isEmpty());
        }
    }

    @Test
    void testDestroy() {
        try (var source = metric("cpuUsage", "0.5", CollectRep.Code.SUCCESS)) {
            storage.saveData(source);
        }
        var first = storage.getCurrentMetricsData(1L, "cpuUsage").getTable().getVector("value").getDataBuffer();
        assertTrue(first.refCnt() > 0);
        try (var replacement = metric("cpuUsage", "0.75", CollectRep.Code.SUCCESS)) {
            storage.saveData(replacement);
        }
        assertEquals(0, first.refCnt());
        var last = storage.getCurrentMetricsData(1L, "cpuUsage").getTable().getVector("value").getDataBuffer();
        storage.destroy();
        assertTrue(storage.getCurrentMetricsData(1L).isEmpty());
        assertEquals(0, last.refCnt());
    }

    private static CollectRep.MetricsData metric(String name, String value, CollectRep.Code code) {
        return CollectRep.MetricsData.newBuilder()
                .setId(1L)
                .setApp("linux")
                .setMetrics(name)
                .setCode(code)
                .addField(CollectRep.Field.newBuilder().setName("value").setType((byte) 0).build())
                .addValueRow(CollectRep.ValueRow.newBuilder().setColumns(List.of(value)).build())
                .build();
    }
}
